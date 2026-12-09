import { env } from '../config/env.js';

export const QUEUE_NAMES = Object.freeze({
  FILE_COMPARISONS: env.COMPARISON_QUEUE_NAME,
  FILE_COMPARISON_RESULTS: env.COMPARISON_RESULT_QUEUE_NAME,
  MALWARE_SCANS: 'file-malware-scans',
  EMAILS: 'outbound-emails',
  NOTIFICATIONS: 'realtime-notifications',
});
