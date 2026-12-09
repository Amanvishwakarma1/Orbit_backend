import rateLimit from 'express-rate-limit';

export function createRateLimiter({ windowMs = 15 * 60 * 1000, max = 300 } = {}) {
  return rateLimit({
    windowMs,
    limit: max,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: {
      success: false,
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many requests, please try again later.',
        details: [],
      },
    },
  });
}
