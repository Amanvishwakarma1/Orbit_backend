import { models, sequelize } from './models/index.js';

export function getModels() {
  return models;
}

export { models, sequelize };
