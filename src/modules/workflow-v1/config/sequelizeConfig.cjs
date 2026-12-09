require('dotenv').config({ path: require('path').resolve(__dirname, '../../../.env') });
require('dotenv').config({ path: require('path').resolve(__dirname, '../../.env') });

const buildDbConfig = (useMigrationCredentials = false) => ({
  username: useMigrationCredentials
    ? (process.env.DB_MIGRATION_USER || process.env.POSTGRES_SUPERUSER || 'postgres')
    : (process.env.DB_USER || 'wm_app_user'),
  password: useMigrationCredentials
    ? (process.env.DB_MIGRATION_PASSWORD || process.env.POSTGRES_SUPERUSER_PASSWORD || 'local_pg_admin_change_me')
    : (process.env.DB_PASSWORD || 'local_wm_app_change_me'),
  database: process.env.DB_NAME || 'work_management',
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 5434),
  dialect: 'postgres',
  logging: false,
  dialectOptions: {
    options: '-c search_path=workflow,public',
    ...(process.env.DB_SSL === 'true' ? { ssl: { require: true, rejectUnauthorized: false } } : {}),
  },
});

module.exports = {
  development: buildDbConfig(true),
  test: {
    ...buildDbConfig(true),
    database: process.env.DB_TEST_NAME || 'work_management_test',
  },
  production: buildDbConfig(true),
};
