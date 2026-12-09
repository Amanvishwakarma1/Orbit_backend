const mongoose = require('mongoose');
const {
  Op,
  DataTypes,
  QueryTypes,
  Transaction,
  Sequelize,
  fn,
  col,
  where,
  literal
} = require('../database/mongoOperators');
const {
  defineModel,
  modelRegistry,
  getCounterModel,
  normalizeMongoError
} = require('../database/mongoModelAdapter');

let connectPromise = null;
let memoryServer = null;
let indexesInitialized = false;

function isTestRuntime() {
  return (
    process.env.NODE_ENV === 'test' ||
    process.env.DB_DIALECT === 'sqlite' ||
    Boolean(process.env.NODE_TEST_CONTEXT)
  );
}

async function resolveMongoUri() {
  if (process.env.MONGODB_URI && process.env.MONGODB_URI.trim()) {
    return process.env.MONGODB_URI.trim();
  }

  if (isTestRuntime()) {
    if (!memoryServer) {
      const { MongoMemoryReplSet } = require('mongodb-memory-server');
      memoryServer = await MongoMemoryReplSet.create({
        replSet: { count: 1, storageEngine: 'wiredTiger' }
      });
    }
    return memoryServer.getUri();
  }

  if (process.env.NODE_ENV === 'production' || process.env.RENDER) {
    throw new Error('MONGODB_URI environment variable is required in production');
  }

  return 'mongodb://127.0.0.1:27017/hydro_hrms';
}

async function ensureAllCollectionsAndIndexes() {
  if (indexesInitialized) return;

  const counterModel = getCounterModel();
  await counterModel.createCollection().catch(() => {});

  const registeredModels = Array.from(modelRegistry.values());
  await Promise.all(
    registeredModels.map(async (model) => {
      if (model && model._mongooseModel) {
        await model._mongooseModel.createCollection().catch(() => {});
        await model._mongooseModel.createIndexes().catch(() => {});
      }
    })
  );

  indexesInitialized = true;
}

const modelsProxy = new Proxy({}, {
  get(_, prop) {
    if (typeof prop === 'string') {
      return modelRegistry.get(prop);
    }
    return undefined;
  },
  ownKeys() {
    return Array.from(modelRegistry.keys());
  },
  getOwnPropertyDescriptor(_, prop) {
    if (typeof prop === 'string' && modelRegistry.has(prop)) {
      return {
        enumerable: true,
        configurable: true,
        value: modelRegistry.get(prop)
      };
    }
    return undefined;
  },
  has(_, prop) {
    return typeof prop === 'string' && modelRegistry.has(prop);
  }
});

const db = {
  options: {
    dialect: 'mongodb',
    logging: false
  },
  Sequelize,
  Op,
  DataTypes,
  QueryTypes,
  Transaction,
  fn,
  col,
  where,
  literal,
  mongoose,
  models: modelsProxy,

  getDialect() {
    return 'mongodb';
  },

  isConnected() {
    return mongoose.connection.readyState === 1;
  },

  model(name) {
    return modelRegistry.get(name);
  },

  define(modelName, attributes, options = {}) {
    return defineModel(db, modelName, attributes, options);
  },

  async connect() {
    if (mongoose.connection.readyState === 1) {
      return mongoose.connection;
    }
    if (connectPromise) {
      return connectPromise;
    }

    connectPromise = (async () => {
      try {
        const uri = await resolveMongoUri();
        await mongoose.connect(uri, {
          maxPoolSize: isTestRuntime() ? 10 : 25,
          serverSelectionTimeoutMS: Number(process.env.MONGO_SERVER_SELECTION_TIMEOUT_MS || 15000),
          socketTimeoutMS: 45000
        });
        return mongoose.connection;
      } catch (err) {
        connectPromise = null;
        throw err;
      }
    })();

    return connectPromise;
  },

  async ensureConnected() {
    if (mongoose.connection.readyState !== 1) {
      await db.connect();
    }
  },

  async authenticate() {
    await db.connect();
    if (mongoose.connection.db) {
      await mongoose.connection.db.admin().ping();
    }
    return true;
  },

  async sync({ force = false } = {}) {
    await db.connect();

    if (force) {
      indexesInitialized = false;
      if (mongoose.connection.db) {
        const collections = await mongoose.connection.db.collections();
        for (const collection of collections) {
          if (!collection.collectionName.startsWith('system.')) {
            await collection.deleteMany({}).catch(() => {});
          }
        }
      }
    }

    await ensureAllCollectionsAndIndexes();
    return db;
  },

  async transaction(optionsOrCallback, maybeCallback) {
    await db.ensureConnected();

    let callback = null;
    if (typeof optionsOrCallback === 'function') {
      callback = optionsOrCallback;
    } else if (typeof maybeCallback === 'function') {
      callback = maybeCallback;
    }

    const startTx = async () => {
      const session = await mongoose.startSession();
      session.startTransaction();

      let finished = false;
      return {
        session,
        LOCK: Transaction.LOCK,
        async commit() {
          if (finished) return;
          finished = true;
          try {
            await session.commitTransaction();
          } finally {
            await session.endSession().catch(() => {});
          }
        },
        async rollback() {
          if (finished) return;
          finished = true;
          try {
            await session.abortTransaction();
          } catch (_) {
            // Ignore abort errors if transaction already ended
          } finally {
            await session.endSession().catch(() => {});
          }
        }
      };
    };

    if (!callback) {
      return startTx();
    }

    const isTransientWriteConflict = (err) => Boolean(
      err && (
        err.code === 112 ||
        err.cause?.code === 112 ||
        (typeof err.hasErrorLabel === 'function' && err.hasErrorLabel('TransientTransactionError')) ||
        (Array.isArray(err.errorLabels) && err.errorLabels.includes('TransientTransactionError')) ||
        /WriteConflict|TransientTransactionError/i.test(String(err.message || ''))
      )
    );

    const maxAttempts = 8;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const txWrapper = await startTx();
      try {
        const result = await callback(txWrapper);
        await txWrapper.commit();
        return result;
      } catch (err) {
        await txWrapper.rollback();
        if (attempt < maxAttempts && isTransientWriteConflict(err)) {
          const delayMs = 8 + Math.floor(Math.random() * 20) * attempt;
          await new Promise(resolve => setTimeout(resolve, delayMs));
          continue;
        }
        throw normalizeMongoError(err);
      }
    }
  },

  async query(sql) {
    throw new Error(`Raw SQL query is not supported on MongoDB adapter: ${String(sql).slice(0, 120)}`);
  },

  async close() {
    connectPromise = null;
    indexesInitialized = false;
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect().catch(() => {});
    }
    if (memoryServer) {
      const serverToStop = memoryServer;
      memoryServer = null;
      await serverToStop.stop().catch(() => {});
    }
  }
};

db.sequelize = db;

module.exports = db;
