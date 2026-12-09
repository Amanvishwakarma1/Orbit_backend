import { workflowSequelize } from '../database/sequelizeShim.js';

export const sequelize = workflowSequelize;

export async function testDbConnection() {
  await workflowSequelize.authenticate();
}

export default workflowSequelize;
