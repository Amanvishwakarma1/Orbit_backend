import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(__dirname, '../../../..');

function deriveSecret(label, minLength = 32) {
  const base =
    process.env.JWT_SECRET ||
    process.env.HYDRO_JWT_SECRET ||
    'dev_only_orbit_workflow_secret_key_2026';
  const digest = crypto.createHmac('sha256', base).update(label).digest('hex');
  return digest.length >= minLength ? digest : digest.padEnd(minLength, '0');
}

const rawEnv = {
  ...process.env,
  HYDRO_JWT_SECRET:
    process.env.HYDRO_JWT_SECRET ||
    process.env.JWT_SECRET ||
    'super_secret_hrms_token_key_2026',
  JWT_ACCESS_SECRET:
    process.env.JWT_ACCESS_SECRET || deriveSecret('workflow:access'),
  JWT_REFRESH_SECRET:
    process.env.JWT_REFRESH_SECRET || deriveSecret('workflow:refresh'),
  COOKIE_SECRET:
    process.env.COOKIE_SECRET || deriveSecret('workflow:cookie'),
  CSRF_SECRET:
    process.env.CSRF_SECRET || deriveSecret('workflow:csrf'),
  STORAGE_DRIVER: 'local',
  REDIS_ENABLED: 'false',
  MALWARE_SCANNER: process.env.MALWARE_SCANNER || 'noop',
  LOCAL_STORAGE_DIR:
    process.env.WORKFLOW_LOCAL_STORAGE_DIR ||
    process.env.LOCAL_STORAGE_DIR ||
    path.join(backendRoot, 'storage', 'workflow-files'),
};

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_NAME: z.string().default('WorkFlowOS'),
  APP_URL: z.string().default('http://localhost:5173'),
  API_URL: z.string().default('http://localhost:8000'),
  BACKEND_PORT: z.coerce.number().int().positive().default(8000),

  REDIS_ENABLED: z.string().default('false').transform((v) => v === 'true'),

  HYDRO_JWT_SECRET: z.string().min(1),
  HYDRO_DATABASE_URL: z.string().optional().default(''),

  STORAGE_DRIVER: z.enum(['s3', 'local']).default('local'),
  LOCAL_STORAGE_DIR: z.string().min(1),

  JWT_ACCESS_SECRET: z.string().min(16),
  JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
  JWT_REFRESH_SECRET: z.string().min(16),
  JWT_REFRESH_EXPIRES_DAYS: z.coerce.number().int().positive().default(7),
  COOKIE_SECRET: z.string().min(16),
  CSRF_SECRET: z.string().min(16),

  CORS_ALLOWED_ORIGINS: z.string().default('*'),

  S3_ENDPOINT: z.string().default('http://localhost:9000'),
  S3_PUBLIC_ENDPOINT: z.string().default('http://localhost:9000'),
  S3_REGION: z.string().default('us-east-1'),
  S3_BUCKET: z.string().default('work-management-files'),
  S3_ACCESS_KEY: z.string().default('unused'),
  S3_SECRET_KEY: z.string().default('unused'),
  S3_FORCE_PATH_STYLE: z.string().default('true').transform((v) => v === 'true'),
  MAX_FILE_SIZE_BYTES: z.coerce.number().int().positive().default(52428800),

  MALWARE_SCANNER: z.enum(['clamav', 'noop']).default('noop'),
  CLAMAV_HOST: z.string().default('localhost'),
  CLAMAV_PORT: z.coerce.number().int().positive().default(3310),

  SMTP_HOST: z.string().default('localhost'),
  SMTP_PORT: z.coerce.number().int().positive().default(1025),
  SMTP_SECURE: z.string().default('false').transform((v) => v === 'true'),
  SMTP_USER: z.string().optional().default(''),
  SMTP_PASS: z.string().optional().default(''),
  EMAIL_FROM: z.string().default('noreply@workplatform.local'),

  COMPARISON_QUEUE_NAME: z.string().default('file-comparisons'),
  COMPARISON_RESULT_QUEUE_NAME: z.string().default('file-comparison-results'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

const parsed = envSchema.safeParse(rawEnv);
if (!parsed.success) {
  console.error('Invalid workflow environment configuration:', parsed.error.flatten().fieldErrors);
  throw new Error('Invalid workflow environment configuration');
}

const data = parsed.data;

export const env = {
  ...data,
  corsAllowedOrigins: data.CORS_ALLOWED_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean),
  isProduction: data.NODE_ENV === 'production',
  isTest: data.NODE_ENV === 'test' || Boolean(process.env.NODE_TEST_CONTEXT),
};

export default env;
