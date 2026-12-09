import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { AppError } from '../utils/AppError.js';
import { sendError } from '../utils/apiResponse.js';

export const notFoundHandler = (req, res) => {
  return sendError(res, {
    statusCode: 404,
    code: 'ROUTE_NOT_FOUND',
    message: `Route ${req.method} ${req.originalUrl} not found`,
    requestId: req.requestId,
  });
};

export const errorHandler = (err, req, res, _next) => {
  const isOperational = err instanceof AppError || err.isOperational === true;
  const statusCode = isOperational ? err.statusCode : 500;
  const code = isOperational ? err.code : 'INTERNAL_SERVER_ERROR';
  const message = isOperational || !env.isProduction ? err.message : 'An unexpected error occurred';

  const logPayload = {
    requestId: req.requestId,
    method: req.method,
    path: req.originalUrl,
    statusCode,
    code,
    err: isOperational ? undefined : err,
  };

  if (statusCode >= 500) {
    logger.error(logPayload, err.message);
  } else {
    logger.warn(logPayload, err.message);
  }

  return sendError(res, {
    statusCode,
    code,
    message,
    details: isOperational && Array.isArray(err.details) ? err.details : [],
    requestId: req.requestId,
  });
};
