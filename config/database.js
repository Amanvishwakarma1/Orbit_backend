const mongoose = require('mongoose');
require('dotenv').config();

function resolveMongoUri() {
  const candidates = [
    process.env.MONGODB_URI,
    process.env.MONGO_URI,
    process.env.DATABASE_URL,
  ];
  for (const val of candidates) {
    const trimmed = String(val || '').trim();
    if (trimmed) return trimmed;
  }
  return '';
}

const mongoUri = resolveMongoUri();
const hasMongoUri = Boolean(mongoUri);

if (!hasMongoUri) {
  console.warn('[Orbit DB] Warning: MONGODB_URI (or MONGO_URI) environment variable is not set.');
}

async function connectDatabase() {
  const uri = resolveMongoUri();
  if (!uri) {
    throw new Error('MONGODB_URI environment variable is required.');
  }

  mongoose.set('strictQuery', true);
  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 10000,
    maxPoolSize: 10,
  });
  return mongoose.connection;
}

function isDbConnected() {
  return mongoose.connection.readyState === 1;
}

module.exports = {
  mongoose,
  connectDatabase,
  isDbConnected,
  resolveMongoUri,
  hasMongoUri,
};
