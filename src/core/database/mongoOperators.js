/**
 * Sequelize-compatible operator, datatype, and query expression definitions
 * backed by MongoDB / Mongoose in mongoModelAdapter.js.
 */

const Op = {
  eq: Symbol.for('hydro.op.eq'),
  ne: Symbol.for('hydro.op.ne'),
  gte: Symbol.for('hydro.op.gte'),
  gt: Symbol.for('hydro.op.gt'),
  lte: Symbol.for('hydro.op.lte'),
  lt: Symbol.for('hydro.op.lt'),
  not: Symbol.for('hydro.op.not'),
  is: Symbol.for('hydro.op.is'),
  in: Symbol.for('hydro.op.in'),
  notIn: Symbol.for('hydro.op.notIn'),
  like: Symbol.for('hydro.op.like'),
  notLike: Symbol.for('hydro.op.notLike'),
  iLike: Symbol.for('hydro.op.iLike'),
  notILike: Symbol.for('hydro.op.notILike'),
  startsWith: Symbol.for('hydro.op.startsWith'),
  endsWith: Symbol.for('hydro.op.endsWith'),
  substring: Symbol.for('hydro.op.substring'),
  regexp: Symbol.for('hydro.op.regexp'),
  notRegexp: Symbol.for('hydro.op.notRegexp'),
  iRegexp: Symbol.for('hydro.op.iRegexp'),
  notIRegexp: Symbol.for('hydro.op.notIRegexp'),
  between: Symbol.for('hydro.op.between'),
  notBetween: Symbol.for('hydro.op.notBetween'),
  contains: Symbol.for('hydro.op.contains'),
  notContains: Symbol.for('hydro.op.notContains'),
  overlap: Symbol.for('hydro.op.overlap'),
  and: Symbol.for('hydro.op.and'),
  or: Symbol.for('hydro.op.or')
};

function makeType(name) {
  const fn = (...args) => ({ __dataType: name, args });
  fn.__dataType = name;
  return fn;
}

const DataTypes = {
  STRING: makeType('STRING'),
  TEXT: makeType('TEXT'),
  INTEGER: makeType('INTEGER'),
  BIGINT: makeType('BIGINT'),
  FLOAT: makeType('FLOAT'),
  DOUBLE: makeType('DOUBLE'),
  DECIMAL: makeType('DECIMAL'),
  BOOLEAN: makeType('BOOLEAN'),
  DATE: makeType('DATE'),
  DATEONLY: makeType('DATEONLY'),
  UUID: makeType('UUID'),
  UUIDV4: 'UUIDV4',
  NOW: 'NOW',
  JSON: makeType('JSON'),
  JSONB: makeType('JSONB'),
  ENUM: (...values) => ({ __dataType: 'ENUM', values: values.flat() })
};

const QueryTypes = {
  SELECT: 'SELECT',
  INSERT: 'INSERT',
  UPDATE: 'UPDATE',
  DELETE: 'DELETE',
  RAW: 'RAW'
};

const Transaction = {
  ISOLATION_LEVELS: {
    READ_UNCOMMITTED: 'READ UNCOMMITTED',
    READ_COMMITTED: 'READ COMMITTED',
    REPEATABLE_READ: 'REPEATABLE READ',
    SERIALIZABLE: 'SERIALIZABLE'
  },
  TYPES: {
    DEFERRED: 'DEFERRED',
    IMMEDIATE: 'IMMEDIATE',
    EXCLUSIVE: 'EXCLUSIVE'
  },
  LOCK: {
    UPDATE: 'UPDATE',
    SHARE: 'SHARE'
  }
};

function fn(name, ...args) {
  return { __fn: String(name || '').toLowerCase(), args };
}

function col(name) {
  return { __col: String(name || '') };
}

function where(lhs, rhs) {
  return { __where: true, lhs, rhs };
}

function literal(expr) {
  return { __literal: String(expr || '') };
}

const Sequelize = {
  Op,
  DataTypes,
  QueryTypes,
  Transaction,
  fn,
  col,
  where,
  literal
};

module.exports = {
  Op,
  DataTypes,
  QueryTypes,
  Transaction,
  Sequelize,
  fn,
  col,
  where,
  literal
};
