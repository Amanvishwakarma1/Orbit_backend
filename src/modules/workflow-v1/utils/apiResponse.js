export const sendSuccess = (res, { statusCode = 200, message = 'Success', data = null, meta = null } = {}) => {
  const payload = {
    success: true,
    message,
    data,
  };
  if (meta !== null) {
    payload.meta = meta;
  }
  return res.status(statusCode).json(payload);
};

export const sendError = (
  res,
  { statusCode = 500, code = 'INTERNAL_ERROR', message = 'Internal server error', details = [], requestId = null } = {}
) => {
  return res.status(statusCode).json({
    success: false,
    error: {
      code,
      message,
      details,
    },
    ...(requestId ? { requestId } : {}),
  });
};
