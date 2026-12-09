import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { sendMail } from '../utils/mailer.js';
import { getQueue } from './index.js';
import { QUEUE_NAMES } from './queueNames.js';

export async function enqueueEmail(payload) {
  if (env.isTest) {
    return sendMail(payload);
  }

  try {
    const queue = getQueue(QUEUE_NAMES.EMAILS);
    return await queue.add('send-email', payload);
  } catch (err) {
    logger.warn({ err }, 'Email queue unavailable, falling back to direct SMTP send');
    return sendMail(payload);
  }
}
