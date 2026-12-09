export const FILE_CATEGORIES = Object.freeze([
  'manager_reference',
  'employee_working',
  'supporting',
  'final_submission',
]);

export const FILE_SCAN_STATUSES = Object.freeze(['pending', 'clean', 'infected', 'failed']);

export const BLOCKED_FILE_EXTENSIONS = new Set([
  '.exe',
  '.dll',
  '.bat',
  '.cmd',
  '.sh',
  '.msi',
  '.scr',
  '.ps1',
  '.vbs',
  '.com',
  '.pif',
]);

export const TEXT_COMPATIBLE_MIMES = new Set([
  'text/plain',
  'text/csv',
  'application/csv',
  'text/x-csv',
  'text/markdown',
  'text/x-markdown',
  'application/json',
  'text/javascript',
  'application/javascript',
  'text/x-python',
  'application/x-python-code',
  'application/sql',
  'text/x-sql',
  'application/xml',
  'text/xml',
  'application/x-yaml',
  'text/yaml',
  'text/css',
  'text/html',
]);

export const ASYNC_SCAN_THRESHOLD_BYTES = 5 * 1024 * 1024;
