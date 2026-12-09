import { BadRequestError } from '../utils/AppError.js';

/**
 * Validates req.body, req.query, and req.params using Zod schemas.
 * Stores sanitized output in req.validated to remain compatible with Express 5 getters.
 */
export function validate(schemas = {}) {
  return (req, _res, next) => {
    const errors = [];
    req.validated = req.validated || {};

    for (const part of ['params', 'query', 'body']) {
      if (!schemas[part]) continue;
      const result = schemas[part].safeParse(req[part]);
      if (!result.success) {
        for (const issue of result.error.issues) {
          errors.push({
            location: part,
            field: issue.path.join('.'),
            message: issue.message,
          });
        }
      } else {
        req.validated[part] = result.data;
        if (part === 'body') {
          req.body = result.data;
        }
      }
    }

    if (errors.length > 0) {
      return next(new BadRequestError('Validation failed', errors, 'VALIDATION_ERROR'));
    }

    return next();
  };
}
