const mongoose = require('mongoose');
const { v4: uuidv4 } = require('uuid');
const { Op, DataTypes } = require('./mongoOperators');

const CounterSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  seq: { type: Number, default: 0 }
}, { versionKey: false });

function getCounterModel() {
  return mongoose.models.__HydroCounter || mongoose.model('__HydroCounter', CounterSchema, '__counters');
}

const modelRegistry = new Map();

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Converts a SQL LIKE pattern (with % and _ wildcards and optional \ escapes)
 * into a RegExp.
 */
function sqlLikeToRegex(pattern, caseInsensitive = false) {
  const raw = String(pattern || '');
  let regexStr = '^';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '\\' && i + 1 < raw.length) {
      regexStr += escapeRegex(raw[i + 1]);
      i++;
    } else if (ch === '%') {
      regexStr += '.*';
    } else if (ch === '_') {
      regexStr += '.';
    } else {
      regexStr += escapeRegex(ch);
    }
  }
  regexStr += '$';
  return new RegExp(regexStr, caseInsensitive ? 'is' : 's');
}

function normalizeMongoError(err) {
  if (!err) return err;
  const isDup = (
    err.code === 11000 ||
    err.code === 11001 ||
    err.cause?.code === 11000 ||
    err.cause?.code === 11001 ||
    err.writeErrors?.[0]?.code === 11000 ||
    err.writeErrors?.[0]?.code === 11001 ||
    /E11000\s+duplicate\s+key/i.test(String(err.message || ''))
  );
  if (isDup) {
    try {
      Object.defineProperty(err, 'name', {
        value: 'SequelizeUniqueConstraintError',
        writable: true,
        configurable: true,
        enumerable: false
      });
    } catch (_) {
      err.name = 'SequelizeUniqueConstraintError';
    }
  }
  return err;
}

function resolveTypeName(typeDef) {
  if (!typeDef) return 'STRING';
  if (typeof typeDef === 'string') return typeDef.toUpperCase();
  if (typeDef.__dataType) return String(typeDef.__dataType).toUpperCase();
  if (typeDef.type) return resolveTypeName(typeDef.type);
  return 'STRING';
}

function mapToMongooseType(typeDef) {
  const t = resolveTypeName(typeDef);
  switch (t) {
    case 'INTEGER':
    case 'BIGINT':
    case 'FLOAT':
    case 'DOUBLE':
    case 'DECIMAL':
      return Number;
    case 'BOOLEAN':
      return Boolean;
    case 'DATE':
      return Date;
    case 'JSON':
    case 'JSONB':
      return mongoose.Schema.Types.Mixed;
    default:
      return String;
  }
}

function evaluateDefault(defVal) {
  if (defVal === undefined) return undefined;
  if (defVal === DataTypes.UUIDV4 || defVal === 'UUIDV4') return uuidv4();
  if (defVal === DataTypes.NOW || defVal === 'NOW') return new Date();
  if (typeof defVal === 'function') return defVal();
  if (Array.isArray(defVal)) return [...defVal];
  if (defVal && typeof defVal === 'object') return { ...defVal };
  return defVal;
}

function toPlainValue(val) {
  if (val instanceof Date) return val;
  if (Array.isArray(val)) return val.map(toPlainValue);
  if (val && typeof val === 'object' && typeof val.toJSON === 'function') {
    return val.toJSON();
  }
  return val;
}

function parseUtcDateRange(dateStr) {
  const clean = String(dateStr || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return null;
  const start = new Date(`${clean}T00:00:00.000Z`);
  if (isNaN(start.getTime())) return null;
  const end = new Date(start.getTime() + 86400000);
  return { $gte: start, $lt: end };
}

function defineModel(db, modelName, rawAttributes, options = {}) {
  const schemaPrefix = options.schema ? `${options.schema}_` : '';
  const collectionName = options.tableName
    ? `${schemaPrefix}${options.tableName}`
    : `${schemaPrefix}${modelName.toLowerCase()}s`;
  const mongooseModelName = options.mongooseModelName || (options.schema ? `${options.schema}_${modelName}` : modelName);
  const timestamps = options.timestamps !== false;
  const hasCreatedAt = timestamps && options.createdAt !== false;
  const hasUpdatedAt = timestamps && options.updatedAt !== false;
  const underscored = Boolean(options.underscored);
  const isParanoid = Boolean(options.paranoid);
  const deletedAtField = typeof options.deletedAt === 'string'
    ? options.deletedAt
    : (underscored ? 'deleted_at' : 'deletedAt');

  const attributes = {};
  const fieldAliasMap = new Map();
  let primaryKeyField = null;

  for (const [attrName, rawSpec] of Object.entries(rawAttributes)) {
    const spec = (rawSpec && typeof rawSpec === 'object' && !rawSpec.__dataType)
      ? { ...rawSpec }
      : { type: rawSpec };

    if (!spec.primaryKey && attrName === 'id') {
      // keep explicit primaryKey detection
    }
    if (spec.primaryKey && !primaryKeyField) {
      primaryKeyField = attrName;
    }

    attributes[attrName] = spec;
    fieldAliasMap.set(attrName, attrName);
    if (spec.field) {
      fieldAliasMap.set(spec.field, attrName);
    }
    const snake = attrName.replace(/([A-Z])/g, '_$1').toLowerCase();
    if (!fieldAliasMap.has(snake)) {
      fieldAliasMap.set(snake, attrName);
    }
  }

  if (!primaryKeyField) {
    primaryKeyField = attributes.id ? 'id' : Object.keys(attributes)[0];
  }
  if (timestamps) {
    fieldAliasMap.set('createdAt', 'createdAt');
    fieldAliasMap.set('created_at', 'createdAt');
    fieldAliasMap.set('updatedAt', 'updatedAt');
    fieldAliasMap.set('updated_at', 'updatedAt');
  }

  function resolveFieldName(name) {
    if (!name) return name;
    const str = String(name);
    return fieldAliasMap.get(str) || str;
  }

  // Build Mongoose Schema
  const schemaDef = {};
  for (const [attrName, spec] of Object.entries(attributes)) {
    const typeName = resolveTypeName(spec.type);
    const mongooseType = mapToMongooseType(spec.type);
    const colDef = { type: mongooseType };
    if (spec.primaryKey || spec.unique) {
      // Unique index created below
    }
    if (typeName === 'ENUM' && spec.type?.values) {
      colDef.enum = spec.type.values;
    }
    schemaDef[attrName] = colDef;
  }

  const schema = new mongoose.Schema(schemaDef, {
    timestamps,
    minimize: false,
    strict: false,
    versionKey: false,
    collection: collectionName
  });

  if (primaryKeyField) {
    schema.index({ [primaryKeyField]: 1 }, { unique: true });
  }
  for (const [attrName, spec] of Object.entries(attributes)) {
    if (spec.unique && attrName !== primaryKeyField) {
      schema.index({ [attrName]: 1 }, { unique: true, sparse: spec.allowNull !== false });
    }
  }
  if (Array.isArray(options.indexes)) {
    for (const idx of options.indexes) {
      if (!idx || !Array.isArray(idx.fields) || idx.fields.length === 0) continue;
      const idxObj = {};
      for (const f of idx.fields) {
        idxObj[resolveFieldName(f)] = 1;
      }
      schema.index(idxObj, { unique: Boolean(idx.unique) });
    }
  }

  const MongooseModel = mongoose.models[mongooseModelName] || mongoose.model(mongooseModelName, schema, collectionName);

  const hooks = {
    beforeCreate: [],
    beforeUpdate: [],
    afterDestroy: []
  };
  if (options.hooks) {
    for (const hookName of Object.keys(hooks)) {
      if (typeof options.hooks[hookName] === 'function') {
        hooks[hookName].push(options.hooks[hookName]);
      }
    }
  }

  const associations = new Map();

  async function allocateNextAutoId(session) {
    const counterModel = getCounterModel();
    const doc = await counterModel.findOneAndUpdate(
      { _id: collectionName },
      { $inc: { seq: 1 } },
      { upsert: true, new: true, session: session || undefined }
    );
    return doc.seq;
  }

  async function syncAutoIdFloor(val, session) {
    const num = Number(val);
    if (!Number.isFinite(num)) return;
    const counterModel = getCounterModel();
    await counterModel.findOneAndUpdate(
      { _id: collectionName },
      { $max: { seq: num } },
      { upsert: true, session: session || undefined }
    );
  }

  function buildSeqWhereClause(whereNode) {
    const lhs = whereNode.lhs;
    const rhs = whereNode.rhs;
    if (!lhs || !lhs.__fn) return {};

    const colArg = lhs.args && lhs.args[0];
    const colName = resolveFieldName(colArg && colArg.__col ? colArg.__col : colArg);

    if (lhs.__fn === 'lower') {
      if (rhs && typeof rhs === 'object' && !Array.isArray(rhs)) {
        const syms = Object.getOwnPropertySymbols(rhs);
        if (syms.includes(Op.in)) {
          const vals = Array.isArray(rhs[Op.in]) ? rhs[Op.in] : [];
          return { [colName]: { $in: vals.map(v => new RegExp(`^${escapeRegex(String(v))}$`, 'i')) } };
        }
        if (syms.includes(Op.like) || syms.includes(Op.iLike)) {
          const pat = rhs[Op.like] ?? rhs[Op.iLike];
          return { [colName]: sqlLikeToRegex(pat, true) };
        }
        if (syms.includes(Op.ne)) {
          return { [colName]: { $not: new RegExp(`^${escapeRegex(String(rhs[Op.ne]))}$`, 'i') } };
        }
      }
      if (rhs === null) return { [colName]: null };
      return { [colName]: new RegExp(`^${escapeRegex(String(rhs))}$`, 'i') };
    }

    if (lhs.__fn === 'date') {
      const range = parseUtcDateRange(rhs);
      if (range) return { [colName]: range };
      return {};
    }

    return {};
  }

  function flattenContainsCondition(prefix, targetVal, outParts) {
    if (Array.isArray(targetVal)) {
      if (targetVal.length > 0) {
        outParts.push({ [prefix]: { $all: targetVal } });
      }
      return;
    }
    if (targetVal && typeof targetVal === 'object' && !(targetVal instanceof Date)) {
      const keys = Object.keys(targetVal);
      if (keys.length === 0) return;
      for (const k of keys) {
        flattenContainsCondition(`${prefix}.${k}`, targetVal[k], outParts);
      }
      return;
    }
    outParts.push({ [prefix]: targetVal });
  }

  function buildFieldOpCondition(field, opObj) {
    const syms = Object.getOwnPropertySymbols(opObj);
    const plainKeys = Object.keys(opObj);

    if (syms.length === 0) {
      if (plainKeys.length === 0) return { [field]: opObj };
      return { [field]: opObj };
    }

    const parts = [];
    for (const sym of syms) {
      const val = opObj[sym];
      if (sym === Op.or) {
        const items = Array.isArray(val) ? val : [val];
        const orClauses = items.map(item => {
          if (item === null) return { [field]: null };
          if (item && typeof item === 'object' && !Array.isArray(item) && !(item instanceof Date)) {
            return buildFieldOpCondition(field, item);
          }
          return { [field]: item };
        });
        parts.push({ $or: orClauses });
      } else if (sym === Op.and) {
        const items = Array.isArray(val) ? val : [val];
        const andClauses = items.map(item => {
          if (item && typeof item === 'object' && !Array.isArray(item) && !(item instanceof Date)) {
            return buildFieldOpCondition(field, item);
          }
          return { [field]: item };
        });
        parts.push({ $and: andClauses });
      } else if (sym === Op.eq) {
        parts.push({ [field]: val });
      } else if (sym === Op.ne) {
        parts.push({ [field]: { $ne: val } });
      } else if (sym === Op.gt) {
        parts.push({ [field]: { $gt: val } });
      } else if (sym === Op.gte) {
        parts.push({ [field]: { $gte: val } });
      } else if (sym === Op.lt) {
        parts.push({ [field]: { $lt: val } });
      } else if (sym === Op.lte) {
        parts.push({ [field]: { $lte: val } });
      } else if (sym === Op.in) {
        const arr = Array.isArray(val) ? val : [val];
        parts.push({ [field]: { $in: arr } });
      } else if (sym === Op.notIn) {
        const arr = Array.isArray(val) ? val : [val];
        parts.push({ [field]: { $nin: arr } });
      } else if (sym === Op.between && Array.isArray(val) && val.length >= 2) {
        parts.push({ [field]: { $gte: val[0], $lte: val[1] } });
      } else if (sym === Op.notBetween && Array.isArray(val) && val.length >= 2) {
        parts.push({ $or: [{ [field]: { $lt: val[0] } }, { [field]: { $gt: val[1] } }] });
      } else if (sym === Op.like) {
        parts.push({ [field]: sqlLikeToRegex(val, false) });
      } else if (sym === Op.iLike) {
        parts.push({ [field]: sqlLikeToRegex(val, true) });
      } else if (sym === Op.notLike) {
        parts.push({ [field]: { $not: sqlLikeToRegex(val, false) } });
      } else if (sym === Op.notILike) {
        parts.push({ [field]: { $not: sqlLikeToRegex(val, true) } });
      } else if (sym === Op.startsWith) {
        parts.push({ [field]: new RegExp(`^${escapeRegex(val)}`, 's') });
      } else if (sym === Op.endsWith) {
        parts.push({ [field]: new RegExp(`${escapeRegex(val)}$`, 's') });
      } else if (sym === Op.substring) {
        parts.push({ [field]: new RegExp(escapeRegex(val), 's') });
      } else if (sym === Op.regexp) {
        parts.push({ [field]: val instanceof RegExp ? val : new RegExp(String(val)) });
      } else if (sym === Op.iRegexp) {
        parts.push({ [field]: val instanceof RegExp ? new RegExp(val.source, 'i') : new RegExp(String(val), 'i') });
      } else if (sym === Op.contains) {
        if (Array.isArray(val)) {
          if (val.length > 0) parts.push({ [field]: { $all: val } });
        } else if (val && typeof val === 'object' && !(val instanceof Date)) {
          flattenContainsCondition(field, val, parts);
        } else {
          parts.push({ [field]: val });
        }
      } else if (sym === Op.notContains) {
        if (Array.isArray(val)) {
          if (val.length > 0) parts.push({ [field]: { $nin: val } });
        } else {
          parts.push({ [field]: { $ne: val } });
        }
      } else if (sym === Op.overlap) {
        const arr = Array.isArray(val) ? val : [val];
        parts.push({ [field]: { $in: arr } });
      } else if (sym === Op.is) {
        parts.push({ [field]: val });
      } else if (sym === Op.not) {
        if (val === null) {
          parts.push({ [field]: { $ne: null } });
        } else {
          parts.push({ [field]: { $ne: val } });
        }
      }
    }

    if (parts.length === 0) return {};
    if (parts.length === 1) return parts[0];
    return { $and: parts };
  }

  function applyParanoidFilter(filter, opts = {}) {
    if (!isParanoid || opts.paranoid === false) return filter || {};
    const notDeleted = { $or: [{ [deletedAtField]: null }, { [deletedAtField]: { $exists: false } }] };
    if (!filter || (Object.keys(filter).length === 0 && Reflect.ownKeys(filter).length === 0)) {
      return notDeleted;
    }
    return { $and: [filter, notDeleted] };
  }

  function hasRequiredIncludeFilter(includeOpt) {
    if (!includeOpt) return false;
    const list = Array.isArray(includeOpt) ? includeOpt : [includeOpt];
    return list.some(inc => {
      if (!inc || typeof inc !== 'object' || inc._isHydroModel) return false;
      if (inc.required || inc.where) return true;
      return hasRequiredIncludeFilter(inc.include);
    });
  }

  function buildMongoFilter(whereObj) {
    if (!whereObj) return {};
    if (whereObj.__where) return buildSeqWhereClause(whereObj);
    if (whereObj.__notContains) {
      const f = resolveFieldName(whereObj.__notContains.field);
      return { [f]: { $ne: whereObj.__notContains.value } };
    }
    if (whereObj.__literal) return {};
    if (Array.isArray(whereObj)) {
      const mapped = whereObj.map(buildMongoFilter).filter(c => Object.keys(c).length > 0 || Reflect.ownKeys(c).length > 0);
      if (mapped.length === 0) return {};
      if (mapped.length === 1) return mapped[0];
      return { $and: mapped };
    }
    if (typeof whereObj !== 'object') return {};

    const clauses = [];
    for (const key of Reflect.ownKeys(whereObj)) {
      const val = whereObj[key];
      if (key === Op.and) {
        const list = Array.isArray(val) ? val : [val];
        for (const item of list) {
          const sub = buildMongoFilter(item);
          if (Object.keys(sub).length > 0 || Reflect.ownKeys(sub).length > 0) {
            clauses.push(sub);
          }
        }
      } else if (key === Op.or) {
        let items;
        if (Array.isArray(val)) {
          items = val;
        } else if (val && typeof val === 'object') {
          items = Reflect.ownKeys(val).map(k => ({ [k]: val[k] }));
        } else {
          items = [];
        }
        const orList = items.map(buildMongoFilter);
        if (orList.length > 0) {
          clauses.push({ $or: orList });
        }
      } else if (key === Op.not) {
        clauses.push({ $nor: [buildMongoFilter(val)] });
      } else if (typeof key === 'string') {
        const field = resolveFieldName(key);
        if (val === undefined) continue;
        if (val === null) {
          clauses.push({ [field]: null });
        } else if (Array.isArray(val)) {
          clauses.push({ [field]: { $in: val } });
        } else if (val instanceof Date || val instanceof RegExp) {
          clauses.push({ [field]: val });
        } else if (typeof val === 'object') {
          clauses.push(buildFieldOpCondition(field, val));
        } else {
          clauses.push({ [field]: val });
        }
      }
    }

    if (clauses.length === 0) return {};
    if (clauses.length === 1) return clauses[0];
    return { $and: clauses };
  }

  // ModelInstance Class
  class ModelInstance {
    constructor(initialData = {}, { isNewRecord = false, selectedAttributes = null } = {}) {
      Object.defineProperty(this, '_data', { value: {}, writable: true, enumerable: false });
      Object.defineProperty(this, '_prevData', { value: {}, writable: true, enumerable: false });
      Object.defineProperty(this, '_changed', { value: new Set(), writable: true, enumerable: false });
      Object.defineProperty(this, '_associations', { value: {}, writable: true, enumerable: false });
      Object.defineProperty(this, '_selectedAttributes', { value: selectedAttributes, writable: true, enumerable: false });
      Object.defineProperty(this, 'isNewRecord', { value: isNewRecord, writable: true, enumerable: false });

      for (const [attrName, spec] of Object.entries(attributes)) {
        const rawVal = initialData[attrName];
        if (rawVal !== undefined) {
          if (isNewRecord && typeof spec.set === 'function') {
            spec.set.call(this, rawVal);
          } else {
            this._data[attrName] = rawVal;
          }
        } else if (isNewRecord && spec.defaultValue !== undefined) {
          this._data[attrName] = evaluateDefault(spec.defaultValue);
        } else if (spec.defaultValue === undefined && spec.allowNull !== false && !spec.autoIncrement && attrName !== primaryKeyField) {
          this._data[attrName] = null;
        } else if (!isNewRecord && spec.defaultValue !== undefined && rawVal === undefined) {
          this._data[attrName] = undefined;
        }
      }

      if (timestamps) {
        if (hasCreatedAt) {
          const cVal = initialData.createdAt !== undefined ? initialData.createdAt : initialData.created_at;
          if (cVal !== undefined) this._data.createdAt = cVal;
        }
        if (hasUpdatedAt) {
          const uVal = initialData.updatedAt !== undefined ? initialData.updatedAt : initialData.updated_at;
          if (uVal !== undefined) this._data.updatedAt = uVal;
        }
      }

      // Copy any extra dynamic attributes attached to raw doc (e.g. aggregates)
      for (const [k, v] of Object.entries(initialData)) {
        if (k === '_id' || k === '__v') continue;
        if (!(k in attributes) && k !== 'createdAt' && k !== 'updatedAt' && k !== 'created_at' && k !== 'updated_at') {
          this._data[k] = v;
        }
      }

      this._prevData = { ...this._data };
      if (!isNewRecord) {
        this._changed.clear();
      }
    }

    getDataValue(key) {
      const canon = resolveFieldName(key);
      return this._data[canon];
    }

    setDataValue(key, val) {
      const canon = resolveFieldName(key);
      if (this._data[canon] !== val) {
        this._changed.add(canon);
      }
      this._data[canon] = val;
    }

    changed(key) {
      if (key !== undefined) {
        return this._changed.has(resolveFieldName(key));
      }
      return this._changed.size > 0 ? Array.from(this._changed) : false;
    }

    previous(key) {
      if (key !== undefined) {
        return this._prevData[resolveFieldName(key)];
      }
      return { ...this._prevData };
    }

    get(opts = {}) {
      if (typeof opts === 'string') {
        return this[resolveFieldName(opts)];
      }
      return this.toJSON();
    }

    toJSON() {
      const out = {};
      const allowed = Array.isArray(this._selectedAttributes)
        ? new Set(this._selectedAttributes.map(a => resolveFieldName(Array.isArray(a) ? a[1] || a[0] : a)))
        : null;
      const excluded = (this._selectedAttributes && this._selectedAttributes.exclude)
        ? new Set(this._selectedAttributes.exclude.map(resolveFieldName))
        : null;

      for (const attrName of Object.keys(attributes)) {
        if (allowed && !allowed.has(attrName)) continue;
        if (excluded && excluded.has(attrName)) continue;
        const val = this[attrName];
        if (val !== undefined) {
          out[attrName] = val;
        }
      }

      if (timestamps) {
        if (hasCreatedAt && this._data.createdAt !== undefined) {
          if ((!allowed || allowed.has('createdAt')) && (!excluded || !excluded.has('createdAt'))) {
            out.createdAt = this._data.createdAt;
            if (underscored) out.created_at = this._data.createdAt;
          }
        }
        if (hasUpdatedAt && this._data.updatedAt !== undefined) {
          if ((!allowed || allowed.has('updatedAt')) && (!excluded || !excluded.has('updatedAt'))) {
            out.updatedAt = this._data.updatedAt;
            if (underscored) out.updated_at = this._data.updatedAt;
          }
        }
      }

      for (const [k, v] of Object.entries(this._data)) {
        if (k in attributes || k === 'createdAt' || k === 'updatedAt') continue;
        if (allowed && !allowed.has(k)) continue;
        if (excluded && excluded.has(k)) continue;
        out[k] = v;
      }

      for (const [asKey, assocVal] of Object.entries(this._associations)) {
        out[asKey] = toPlainValue(assocVal);
      }

      return out;
    }

    async save(opts = {}) {
      const session = opts.transaction?.session || undefined;
      const now = new Date();

      if (this.isNewRecord) {
        // Assign primary key if missing
        const pkSpec = attributes[primaryKeyField];
        if (this._data[primaryKeyField] === undefined || this._data[primaryKeyField] === null) {
          if (pkSpec && pkSpec.autoIncrement) {
            this._data[primaryKeyField] = await allocateNextAutoId(session);
          } else {
            this._data[primaryKeyField] = uuidv4();
          }
        } else if (pkSpec && pkSpec.autoIncrement) {
          this._data[primaryKeyField] = Number(this._data[primaryKeyField]);
          await syncAutoIdFloor(this._data[primaryKeyField], session);
        }

        // Fill defaults for any unset fields
        for (const [attrName, spec] of Object.entries(attributes)) {
          if (this._data[attrName] === undefined && spec.defaultValue !== undefined) {
            this._data[attrName] = evaluateDefault(spec.defaultValue);
          }
        }

        for (const fnHook of hooks.beforeCreate) {
          await fnHook(this, opts);
        }

        if (timestamps) {
          if (hasCreatedAt && !this._data.createdAt) this._data.createdAt = now;
          if (hasUpdatedAt) this._data.updatedAt = now;
        }

        const insertDoc = {};
        for (const attrName of Object.keys(attributes)) {
          if (this._data[attrName] !== undefined) {
            insertDoc[attrName] = this._data[attrName];
          }
        }
        if (timestamps) {
          if (hasCreatedAt) insertDoc.createdAt = this._data.createdAt;
          if (hasUpdatedAt) insertDoc.updatedAt = this._data.updatedAt;
        }

        try {
          const created = await MongooseModel.create([insertDoc], session ? { session } : {});
          const savedPlain = created[0].toObject();
          this._data = { ...this._data, ...savedPlain };
          delete this._data._id;
          delete this._data.__v;
          this.isNewRecord = false;
          this._prevData = { ...this._data };
          this._changed.clear();
          return this;
        } catch (err) {
          throw normalizeMongoError(err);
        }
      } else {
        for (const fnHook of hooks.beforeUpdate) {
          await fnHook(this, opts);
        }

        if (timestamps && hasUpdatedAt) {
          this._data.updatedAt = now;
          this._changed.add('updatedAt');
        }

        const updatePayload = {};
        for (const attrName of Object.keys(attributes)) {
          if (this._changed.has(attrName) || this._data[attrName] !== this._prevData[attrName]) {
            updatePayload[attrName] = this._data[attrName] === undefined ? null : this._data[attrName];
          }
        }
        if (timestamps && hasUpdatedAt) {
          updatePayload.updatedAt = this._data.updatedAt;
        }

        if (Object.keys(updatePayload).length > 0) {
          const pkVal = this._data[primaryKeyField];
          try {
            await MongooseModel.updateOne(
              { [primaryKeyField]: pkVal },
              { $set: updatePayload },
              session ? { session } : {}
            );
          } catch (err) {
            throw normalizeMongoError(err);
          }
        }

        this._prevData = { ...this._data };
        this._changed.clear();
        return this;
      }
    }

    async update(values = {}, opts = {}) {
      for (const [k, v] of Object.entries(values)) {
        const canon = resolveFieldName(k);
        if (canon in attributes) {
          this[canon] = v;
        } else {
          this.setDataValue(canon, v);
        }
      }
      return this.save(opts);
    }

    async destroy(opts = {}) {
      const session = opts.transaction?.session || undefined;
      const pkVal = this._data[primaryKeyField];
      if (isParanoid && !opts.force) {
        const deletedAt = new Date();
        this._data[deletedAtField] = deletedAt;
        const setPayload = { [deletedAtField]: deletedAt };
        if (hasUpdatedAt) {
          this._data.updatedAt = deletedAt;
          setPayload.updatedAt = deletedAt;
        }
        await MongooseModel.updateOne({ [primaryKeyField]: pkVal }, { $set: setPayload }, session ? { session } : {});
      } else {
        await MongooseModel.deleteOne({ [primaryKeyField]: pkVal }, session ? { session } : {});
      }
      for (const fnHook of hooks.afterDestroy) {
        await fnHook(this, opts);
      }
      return 1;
    }

    async reload(opts = {}) {
      const fresh = await Model.findByPk(this._data[primaryKeyField], opts);
      if (fresh) {
        this._data = { ...fresh._data };
        this._prevData = { ...fresh._data };
        this._associations = { ...fresh._associations };
        this._changed.clear();
      }
      return this;
    }
  }

  // Define getters/setters on ModelInstance prototype for every schema attribute
  for (const [attrName, spec] of Object.entries(attributes)) {
    Object.defineProperty(ModelInstance.prototype, attrName, {
      enumerable: true,
      configurable: true,
      get() {
        if (typeof spec.get === 'function') {
          return spec.get.call(this);
        }
        return this._data[attrName];
      },
      set(val) {
        if (typeof spec.set === 'function') {
          spec.set.call(this, val);
          this._changed.add(attrName);
        } else {
          if (this._data[attrName] !== val) {
            this._changed.add(attrName);
          }
          this._data[attrName] = val;
        }
      }
    });

    if (spec.field && spec.field !== attrName && !(spec.field in ModelInstance.prototype)) {
      Object.defineProperty(ModelInstance.prototype, spec.field, {
        enumerable: false,
        configurable: true,
        get() { return this[attrName]; },
        set(val) { this[attrName] = val; }
      });
    }
  }

  if (timestamps) {
    if (hasCreatedAt && !('createdAt' in ModelInstance.prototype)) {
      Object.defineProperty(ModelInstance.prototype, 'createdAt', {
        enumerable: true,
        configurable: true,
        get() { return this._data.createdAt; },
        set(val) { this._data.createdAt = val; }
      });
    }
    if (hasCreatedAt && !('created_at' in ModelInstance.prototype)) {
      Object.defineProperty(ModelInstance.prototype, 'created_at', {
        enumerable: false,
        configurable: true,
        get() { return this._data.createdAt; },
        set(val) { this._data.createdAt = val; }
      });
    }
    if (hasUpdatedAt && !('updatedAt' in ModelInstance.prototype)) {
      Object.defineProperty(ModelInstance.prototype, 'updatedAt', {
        enumerable: true,
        configurable: true,
        get() { return this._data.updatedAt; },
        set(val) { this._data.updatedAt = val; }
      });
    }
    if (hasUpdatedAt && !('updated_at' in ModelInstance.prototype)) {
      Object.defineProperty(ModelInstance.prototype, 'updated_at', {
        enumerable: false,
        configurable: true,
        get() { return this._data.updatedAt; },
        set(val) { this._data.updatedAt = val; }
      });
    }
  }

  function registerAssociation(asName, meta) {
    associations.set(asName, meta);
    if (!(asName in ModelInstance.prototype)) {
      Object.defineProperty(ModelInstance.prototype, asName, {
        enumerable: false,
        configurable: true,
        get() { return this._associations[asName]; },
        set(val) { this._associations[asName] = val; }
      });
    }
  }

  function parseOrderList(orderSpec) {
    if (!orderSpec) return [];
    if (typeof orderSpec === 'string') return [[orderSpec, 'ASC']];
    if (Array.isArray(orderSpec) && orderSpec.length > 0 && typeof orderSpec[0] === 'string') {
      return [orderSpec];
    }
    return Array.isArray(orderSpec) ? orderSpec : [];
  }

  function hasAssociationOrder(orderList) {
    return orderList.some(item => Array.isArray(item) && typeof item[0] === 'object' && item[0] !== null && !item[0].__fn && !item[0].__col);
  }

  function buildMongoSort(orderList) {
    const sort = {};
    for (const item of orderList) {
      if (!Array.isArray(item) || item.length === 0) continue;
      const colSpec = item[0];
      const dir = String(item[1] || 'ASC').toUpperCase() === 'DESC' ? -1 : 1;
      if (typeof colSpec === 'string') {
        sort[resolveFieldName(colSpec)] = dir;
      } else if (colSpec && colSpec.__col) {
        sort[resolveFieldName(colSpec.__col)] = dir;
      }
    }
    return Object.keys(sort).length > 0 ? sort : null;
  }

  function sortInstancesInMemory(instances, orderList) {
    if (!orderList || orderList.length === 0) return instances;
    return [...instances].sort((a, b) => {
      for (const item of orderList) {
        if (!Array.isArray(item) || item.length === 0) continue;
        const dir = String(item[1] || 'ASC').toUpperCase() === 'DESC' ? -1 : 1;
        let va, vb;
        if (item.length >= 3 && typeof item[0] === 'object' && item[0] !== null) {
          const assocAlias = item[0].as || item[0].model?._modelName;
          const field = item[1];
          const actualDir = String(item[2] || 'ASC').toUpperCase() === 'DESC' ? -1 : 1;
          const childA = a._associations?.[assocAlias];
          const childB = b._associations?.[assocAlias];
          va = childA ? childA[field] : null;
          vb = childB ? childB[field] : null;
          if (va === vb) continue;
          if (va == null) return 1;
          if (vb == null) return -1;
          return (va > vb ? 1 : -1) * actualDir;
        } else if (typeof item[0] === 'string') {
          const field = resolveFieldName(item[0]);
          va = a[field];
          vb = b[field];
        } else {
          continue;
        }
        if (va === vb) continue;
        if (va == null) return 1;
        if (vb == null) return -1;
        return (va > vb ? 1 : -1) * dir;
      }
      return 0;
    });
  }

  async function resolveIncludes(instances, includeOpt, transaction) {
    if (!includeOpt || instances.length === 0) return instances;
    const includeList = Array.isArray(includeOpt) ? includeOpt : [includeOpt];
    let filteredParents = instances;

    for (const rawInc of includeList) {
      let incCfg;
      if (typeof rawInc === 'string') {
        const meta = associations.get(rawInc);
        if (!meta) continue;
        incCfg = { model: meta.target, as: rawInc };
      } else if (rawInc && rawInc._isHydroModel) {
        const match = Array.from(associations.entries()).find(([, m]) => m.target === rawInc);
        if (!match) continue;
        incCfg = { model: rawInc, as: match[0] };
      } else if (rawInc && rawInc.model) {
        const asName = rawInc.as || Array.from(associations.entries()).find(([, m]) => m.target === rawInc.model)?.[0];
        incCfg = { ...rawInc, as: asName };
      } else {
        continue;
      }

      const meta = associations.get(incCfg.as);
      if (!meta) continue;

      const TargetModel = incCfg.model || meta.target;
      const targetPk = TargetModel._primaryKeyField;
      const fk = resolveFieldName(meta.foreignKey);

      if (meta.type === 'belongsTo') {
        const fkVals = Array.from(new Set(filteredParents.map(p => p[fk]).filter(v => v !== null && v !== undefined)));
        const where = incCfg.where
          ? { [Op.and]: [{ [targetPk]: { [Op.in]: fkVals } }, incCfg.where] }
          : { [targetPk]: { [Op.in]: fkVals } };
        const children = fkVals.length > 0
          ? await TargetModel.findAll({
              where,
              attributes: incCfg.attributes,
              include: incCfg.include,
              order: incCfg.order,
              transaction
            })
          : [];
        const childMap = new Map(children.map(c => [String(c[targetPk]), c]));
        for (const p of filteredParents) {
          const val = p[fk];
          p._associations[incCfg.as] = val != null ? (childMap.get(String(val)) || null) : null;
        }
        if (incCfg.required) {
          filteredParents = filteredParents.filter(p => p._associations[incCfg.as] !== null);
        }
      } else if (meta.type === 'hasMany' || meta.type === 'hasOne') {
        const parentPkVals = Array.from(new Set(filteredParents.map(p => p[primaryKeyField]).filter(v => v !== null && v !== undefined)));
        const targetFk = TargetModel._resolveFieldName(meta.foreignKey);
        const where = incCfg.where
          ? { [Op.and]: [{ [targetFk]: { [Op.in]: parentPkVals } }, incCfg.where] }
          : { [targetFk]: { [Op.in]: parentPkVals } };
        const children = parentPkVals.length > 0
          ? await TargetModel.findAll({
              where,
              attributes: incCfg.attributes,
              include: incCfg.include,
              order: incCfg.order,
              transaction
            })
          : [];

        const grouped = new Map();
        for (const ch of children) {
          const key = String(ch[targetFk]);
          if (!grouped.has(key)) grouped.set(key, []);
          grouped.get(key).push(ch);
        }
        for (const p of filteredParents) {
          const list = grouped.get(String(p[primaryKeyField])) || [];
          p._associations[incCfg.as] = meta.type === 'hasOne' ? (list[0] || null) : list;
        }
        if (incCfg.required) {
          filteredParents = filteredParents.filter(p => {
            const val = p._associations[incCfg.as];
            return meta.type === 'hasOne' ? val !== null : (Array.isArray(val) && val.length > 0);
          });
        }
      } else if (meta.type === 'belongsToMany') {
        const ThroughModel = meta.through;
        const parentPkVals = Array.from(new Set(filteredParents.map(p => p[primaryKeyField]).filter(v => v !== null && v !== undefined)));
        const sourceFk = ThroughModel._resolveFieldName(meta.foreignKey || `${modelName.toLowerCase()}_id`);
        const targetFk = ThroughModel._resolveFieldName(meta.otherKey || `${TargetModel._modelName.toLowerCase()}_id`);
        const linkRows = parentPkVals.length > 0
          ? await ThroughModel.findAll({
              where: { [sourceFk]: { [Op.in]: parentPkVals } },
              raw: true,
              transaction
            })
          : [];
        const targetIds = Array.from(new Set(linkRows.map(r => r[targetFk]).filter(v => v !== null && v !== undefined)));
        const targetWhere = incCfg.where
          ? { [Op.and]: [{ [targetPk]: { [Op.in]: targetIds } }, incCfg.where] }
          : { [targetPk]: { [Op.in]: targetIds } };
        const children = targetIds.length > 0
          ? await TargetModel.findAll({
              where: targetWhere,
              attributes: incCfg.attributes,
              include: incCfg.include,
              order: incCfg.order,
              transaction
            })
          : [];
        const childMap = new Map(children.map(c => [String(c[targetPk]), c]));
        const grouped = new Map();
        for (const lr of linkRows) {
          const pkKey = String(lr[sourceFk]);
          const tgtObj = childMap.get(String(lr[targetFk]));
          if (!tgtObj) continue;
          if (!grouped.has(pkKey)) grouped.set(pkKey, []);
          grouped.get(pkKey).push(tgtObj);
        }
        for (const p of filteredParents) {
          p._associations[incCfg.as] = grouped.get(String(p[primaryKeyField])) || [];
        }
        if (incCfg.required) {
          filteredParents = filteredParents.filter(p => {
            const val = p._associations[incCfg.as];
            return Array.isArray(val) && val.length > 0;
          });
        }
      }
    }

    return filteredParents;
  }

  function formatRawRow(doc, attributesOpt) {
    const inst = new ModelInstance(doc, { isNewRecord: false, selectedAttributes: attributesOpt });
    return inst.toJSON();
  }

  const Model = {
    _isHydroModel: true,
    _modelName: modelName,
    _collectionName: collectionName,
    _primaryKeyField: primaryKeyField,
    _resolveFieldName: resolveFieldName,
    _mongooseModel: MongooseModel,
    _attributes: attributes,
    sequelize: db,
    Sequelize: db.Sequelize,

    getTableName() {
      return collectionName;
    },

    hasMany(target, opts = {}) {
      const asName = opts.as || `${target._modelName.toLowerCase()}s`;
      registerAssociation(asName, { type: 'hasMany', target, foreignKey: opts.foreignKey || `${modelName.toLowerCase()}Id`, as: asName });
    },

    hasOne(target, opts = {}) {
      const asName = opts.as || target._modelName.toLowerCase();
      registerAssociation(asName, { type: 'hasOne', target, foreignKey: opts.foreignKey || `${modelName.toLowerCase()}Id`, as: asName });
    },

    belongsTo(target, opts = {}) {
      const asName = opts.as || target._modelName.toLowerCase();
      registerAssociation(asName, { type: 'belongsTo', target, foreignKey: opts.foreignKey || `${asName}Id`, as: asName });
    },

    belongsToMany(target, opts = {}) {
      const asName = opts.as || `${target._modelName.toLowerCase()}s`;
      registerAssociation(asName, {
        type: 'belongsToMany',
        target,
        through: opts.through,
        foreignKey: opts.foreignKey || `${modelName.toLowerCase()}_id`,
        otherKey: opts.otherKey || `${target._modelName.toLowerCase()}_id`,
        as: asName
      });
    },

    beforeCreate(fnHook) { hooks.beforeCreate.push(fnHook); },
    beforeUpdate(fnHook) { hooks.beforeUpdate.push(fnHook); },
    afterDestroy(fnHook) { hooks.afterDestroy.push(fnHook); },

    async sync({ force = false } = {}) {
      await db.connect();
      if (force) {
        await MongooseModel.collection.drop().catch(() => {});
        await getCounterModel().deleteOne({ _id: collectionName }).catch(() => {});
      }
      await MongooseModel.createCollection().catch(() => {});
      await MongooseModel.createIndexes().catch(() => {});
      return Model;
    },

    async findAll(opts = {}) {
      await db.ensureConnected();
      const session = opts.transaction?.session || undefined;
      const filter = applyParanoidFilter(buildMongoFilter(opts.where), opts);
      const orderList = parseOrderList(opts.order);

      // Handle GROUP BY queries (e.g. distinct department list)
      if (Array.isArray(opts.group) && opts.group.length > 0) {
        const groupCols = opts.group.map(g => resolveFieldName(g));
        const idExpr = groupCols.length === 1
          ? `$${groupCols[0]}`
          : Object.fromEntries(groupCols.map(c => [c, `$${c}`]));
        const pipeline = [{ $match: filter }, { $group: { _id: idExpr } }];
        const aggRows = await MongooseModel.aggregate(pipeline).session(session || null);
        const mapped = aggRows.map(r => {
          if (groupCols.length === 1) return { [groupCols[0]]: r._id };
          return r._id || {};
        });
        return mapped;
      }

      const assocOrder = hasAssociationOrder(orderList);
      const postSliceNeeded = assocOrder || hasRequiredIncludeFilter(opts.include);
      let query = MongooseModel.find(filter).lean();
      if (session) query = query.session(session);

      if (!postSliceNeeded) {
        const mongoSort = buildMongoSort(orderList);
        if (mongoSort) query = query.sort(mongoSort);
        if (opts.offset !== undefined && opts.offset !== null) query = query.skip(Number(opts.offset));
        if (opts.limit !== undefined && opts.limit !== null) query = query.limit(Number(opts.limit));
      } else if (!assocOrder) {
        const mongoSort = buildMongoSort(orderList);
        if (mongoSort) query = query.sort(mongoSort);
      }

      const docs = await query.exec();

      if (opts.raw && !opts.include) {
        return docs.map(d => formatRawRow(d, opts.attributes));
      }

      let instances = docs.map(d => new ModelInstance(d, { isNewRecord: false, selectedAttributes: opts.attributes }));

      if (opts.include) {
        instances = await resolveIncludes(instances, opts.include, opts.transaction);
      }

      if (postSliceNeeded) {
        if (assocOrder) {
          instances = sortInstancesInMemory(instances, orderList);
        }
        const start = opts.offset ? Number(opts.offset) : 0;
        const end = opts.limit ? start + Number(opts.limit) : undefined;
        instances = instances.slice(start, end);
      }

      if (opts.raw) {
        return instances.map(i => i.toJSON());
      }

      return instances;
    },

    async findOne(opts = {}) {
      const results = await Model.findAll({ ...opts, limit: 1 });
      return results[0] || null;
    },

    async findByPk(id, opts = {}) {
      if (id === undefined || id === null || id === '') return null;
      const pkSpec = attributes[primaryKeyField];
      const queryVal = (pkSpec && resolveTypeName(pkSpec.type) === 'INTEGER' && !isNaN(Number(id)))
        ? Number(id)
        : id;
      return Model.findOne({ ...opts, where: { [primaryKeyField]: queryVal } });
    },

    async findAndCountAll(opts = {}) {
      if (hasRequiredIncludeFilter(opts.include)) {
        const unpaged = await Model.findAll({
          ...opts,
          limit: undefined,
          offset: undefined
        });
        const start = opts.offset ? Number(opts.offset) : 0;
        const end = opts.limit ? start + Number(opts.limit) : undefined;
        return { count: unpaged.length, rows: unpaged.slice(start, end) };
      }
      const [count, rows] = await Promise.all([
        Model.count({ where: opts.where, paranoid: opts.paranoid, transaction: opts.transaction }),
        Model.findAll(opts)
      ]);
      return { count, rows };
    },

    async count(opts = {}) {
      await db.ensureConnected();
      const session = opts.transaction?.session || undefined;
      const filter = applyParanoidFilter(buildMongoFilter(opts.where), opts);
      let q = MongooseModel.countDocuments(filter);
      if (session) q = q.session(session);
      return q.exec();
    },

    async sum(field, opts = {}) {
      await db.ensureConnected();
      const session = opts.transaction?.session || undefined;
      const canon = resolveFieldName(field);
      const filter = buildMongoFilter(opts.where);
      const agg = await MongooseModel.aggregate([
        { $match: filter },
        { $group: { _id: null, total: { $sum: { $ifNull: [`$${canon}`, 0] } } } }
      ]).session(session || null);
      return agg[0] ? Number(agg[0].total || 0) : 0;
    },

    async min(field, opts = {}) {
      await db.ensureConnected();
      const session = opts.transaction?.session || undefined;
      const canon = resolveFieldName(field);
      const filter = buildMongoFilter(opts.where);
      const agg = await MongooseModel.aggregate([
        { $match: filter },
        { $group: { _id: null, minVal: { $min: `$${canon}` } } }
      ]).session(session || null);
      return agg[0] ? agg[0].minVal : null;
    },

    async max(field, opts = {}) {
      await db.ensureConnected();
      const session = opts.transaction?.session || undefined;
      const canon = resolveFieldName(field);
      const filter = buildMongoFilter(opts.where);
      const agg = await MongooseModel.aggregate([
        { $match: filter },
        { $group: { _id: null, maxVal: { $max: `$${canon}` } } }
      ]).session(session || null);
      return agg[0] ? agg[0].maxVal : null;
    },

    async create(data = {}, opts = {}) {
      await db.ensureConnected();
      const inst = new ModelInstance(data, { isNewRecord: true });
      await inst.save(opts);
      return inst;
    },

    async findOrCreate({ where = {}, defaults = {}, transaction } = {}) {
      const existing = await Model.findOne({ where, transaction });
      if (existing) return [existing, false];

      const merged = { ...defaults };
      for (const [k, v] of Object.entries(where)) {
        if (v !== null && typeof v !== 'object') {
          const canon = resolveFieldName(k);
          if (merged[canon] === undefined) merged[canon] = v;
        }
      }
      try {
        const created = await Model.create(merged, { transaction });
        return [created, true];
      } catch (err) {
        if (err.name === 'SequelizeUniqueConstraintError') {
          const raceWinner = await Model.findOne({ where, transaction });
          if (raceWinner) return [raceWinner, false];
        }
        throw err;
      }
    },

    async bulkCreate(records = [], opts = {}) {
      await db.ensureConnected();
      if (!Array.isArray(records) || records.length === 0) return [];
      const session = opts.transaction?.session || undefined;
      const now = new Date();
      const instances = [];
      const docsToInsert = [];

      for (const raw of records) {
        const inst = new ModelInstance(raw, { isNewRecord: true });
        const pkSpec = attributes[primaryKeyField];
        if (inst._data[primaryKeyField] === undefined || inst._data[primaryKeyField] === null) {
          if (pkSpec && pkSpec.autoIncrement) {
            inst._data[primaryKeyField] = await allocateNextAutoId(session);
          } else {
            inst._data[primaryKeyField] = uuidv4();
          }
        } else if (pkSpec && pkSpec.autoIncrement) {
          inst._data[primaryKeyField] = Number(inst._data[primaryKeyField]);
          await syncAutoIdFloor(inst._data[primaryKeyField], session);
        }

        for (const [attrName, spec] of Object.entries(attributes)) {
          if (inst._data[attrName] === undefined && spec.defaultValue !== undefined) {
            inst._data[attrName] = evaluateDefault(spec.defaultValue);
          }
        }

        for (const fnHook of hooks.beforeCreate) {
          await fnHook(inst, opts);
        }

        if (timestamps) {
          if (hasCreatedAt && !inst._data.createdAt) inst._data.createdAt = now;
          if (hasUpdatedAt) inst._data.updatedAt = now;
        }

        const doc = {};
        for (const attrName of Object.keys(attributes)) {
          if (inst._data[attrName] !== undefined) doc[attrName] = inst._data[attrName];
        }
        if (timestamps) {
          if (hasCreatedAt) doc.createdAt = inst._data.createdAt;
          if (hasUpdatedAt) doc.updatedAt = inst._data.updatedAt;
        }
        inst.isNewRecord = false;
        inst._prevData = { ...inst._data };
        inst._changed.clear();
        instances.push(inst);
        docsToInsert.push(doc);
      }

      try {
        await MongooseModel.insertMany(docsToInsert, {
          ordered: !opts.ignoreDuplicates,
          ...(session ? { session } : {})
        });
      } catch (err) {
        if (!opts.ignoreDuplicates) {
          throw normalizeMongoError(err);
        }
      }
      return instances;
    },

    async update(values = {}, opts = {}) {
      await db.ensureConnected();
      const session = opts.transaction?.session || undefined;
      const filter = buildMongoFilter(opts.where);

      // Run setters via a temporary instance if model defines setters
      const setterTemp = new ModelInstance({}, { isNewRecord: false });
      const updateSet = {};
      for (const [k, v] of Object.entries(values)) {
        const canon = resolveFieldName(k);
        if (canon in attributes && typeof attributes[canon].set === 'function') {
          attributes[canon].set.call(setterTemp, v);
          updateSet[canon] = setterTemp._data[canon];
        } else {
          updateSet[canon] = v;
        }
      }
      if (timestamps && hasUpdatedAt) {
        updateSet.updatedAt = new Date();
      }

      try {
        const res = await MongooseModel.updateMany(filter, { $set: updateSet }, session ? { session } : {});
        return [res.modifiedCount ?? res.matchedCount ?? 0];
      } catch (err) {
        throw normalizeMongoError(err);
      }
    },

    async increment(fields, opts = {}) {
      await db.ensureConnected();
      const session = opts.transaction?.session || undefined;
      const filter = buildMongoFilter(opts.where);
      const by = opts.by !== undefined ? Number(opts.by) : 1;
      const incObj = {};
      if (typeof fields === 'string') {
        incObj[resolveFieldName(fields)] = by;
      } else if (Array.isArray(fields)) {
        for (const f of fields) incObj[resolveFieldName(f)] = by;
      } else if (fields && typeof fields === 'object') {
        for (const [k, v] of Object.entries(fields)) {
          incObj[resolveFieldName(k)] = Number(v);
        }
      }
      const res = await MongooseModel.updateMany(filter, { $inc: incObj }, session ? { session } : {});
      return [res.modifiedCount ?? 0];
    },

    async decrement(fields, opts = {}) {
      const by = opts.by !== undefined ? Number(opts.by) : 1;
      return Model.increment(fields, { ...opts, by: -by });
    },

    async upsert(values = {}, opts = {}) {
      await db.ensureConnected();
      const session = opts.transaction?.session || undefined;
      const pkVal = values[primaryKeyField];
      const existing = pkVal !== undefined && pkVal !== null
        ? await Model.findByPk(pkVal, { transaction: opts.transaction })
        : null;

      if (existing) {
        await existing.update(values, opts);
        return [existing, false];
      }
      const created = await Model.create(values, opts);
      return [created, true];
    },

    async destroy(opts = {}) {
      await db.ensureConnected();
      const session = opts.transaction?.session || undefined;
      if (opts.truncate) {
        const count = await MongooseModel.countDocuments({}, session ? { session } : {});
        await MongooseModel.deleteMany({}, session ? { session } : {});
        return count;
      }
      const filter = buildMongoFilter(opts.where);
      if (isParanoid && !opts.force && !opts.truncate) {
        const deletedAt = new Date();
        const setPayload = { [deletedAtField]: deletedAt };
        if (hasUpdatedAt) setPayload.updatedAt = deletedAt;
        const res = await MongooseModel.updateMany(filter, { $set: setPayload }, session ? { session } : {});
        return res.modifiedCount ?? res.matchedCount ?? 0;
      }
      if (hooks.afterDestroy.length > 0) {
        const docs = await Model.findAll({ where: opts.where, paranoid: false, transaction: opts.transaction });
        for (const doc of docs) {
          await doc.destroy({ force: opts.force, transaction: opts.transaction });
        }
        return docs.length;
      }
      const res = await MongooseModel.deleteMany(filter, session ? { session } : {});
      return res.deletedCount || 0;
    },

    build(data = {}) {
      return new ModelInstance(data, { isNewRecord: true });
    }
  };

  modelRegistry.set(modelName, Model);
  return Model;
}

module.exports = {
  defineModel,
  modelRegistry,
  getCounterModel,
  normalizeMongoError
};
