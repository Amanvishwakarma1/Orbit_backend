import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const coreDb = require('../../../core/config/database');
const mongoOperators = require('../../../core/database/mongoOperators');
const { defineModel } = require('../../../core/database/mongoModelAdapter');

export const {
  Op,
  DataTypes,
  QueryTypes,
  Transaction,
  Sequelize,
  fn,
  col,
  where,
  literal,
} = mongoOperators;

export class UniqueConstraintError extends Error {
  constructor(message = 'Unique constraint error') {
    super(message);
    this.name = 'SequelizeUniqueConstraintError';
  }
  static [Symbol.hasInstance](err) {
    return Boolean(
      err &&
      (err.name === 'SequelizeUniqueConstraintError' ||
        err.code === 11000 ||
        err.code === 11001)
    );
  }
}

export const workflowSequelize = {
  ...coreDb,
  options: { ...(coreDb.options || {}), dialect: 'mongodb', schema: 'workflow' },
  getDialect() {
    return 'mongodb';
  },
  define(modelName, attributes, options = {}) {
    return defineModel(workflowSequelize, modelName, attributes, {
      ...options,
      schema: options.schema || 'workflow',
    });
  },
  escape(val) {
    if (val === null || val === undefined) return 'NULL';
    return `'${String(val).replace(/'/g, "''")}'`;
  },
  async query() {
    return [[], { rowCount: 0 }];
  },
  async authenticate() {
    return coreDb.authenticate();
  },
  async transaction(optionsOrCallback, maybeCallback) {
    return coreDb.transaction(optionsOrCallback, maybeCallback);
  },
};

export default workflowSequelize;
