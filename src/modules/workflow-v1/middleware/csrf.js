import { env } from '../config/env.js';
import { ForbiddenError } from '../utils/AppError.js';
import { constantTimeEqual, generateOpaqueToken } from '../utils/crypto.js';

export const REFRESH_COOKIE_NAME = 'wm_refresh_token';
export const CSRF_COOKIE_NAME = 'wm_csrf';
const REFRESH_COOKIE_PATH = '/api/workflow/v1/auth';

function isCrossSiteHttps(res) {
  const req = res?.req;
  const proto = String(req?.headers?.['x-forwarded-proto'] || '').toLowerCase();
  const origin = String(req?.headers?.origin || '').toLowerCase();
  return Boolean(
    req?.secure ||
    proto.includes('https') ||
    origin.startsWith('https://') ||
    env.isProduction
  );
}

export function setCsrfCookieOnly(res, csrfToken = generateOpaqueToken(24)) {
  const isHttps = isCrossSiteHttps(res);
  res.cookie(CSRF_COOKIE_NAME, csrfToken, {
    httpOnly: false,
    secure: isHttps,
    sameSite: isHttps ? 'none' : 'lax',
    path: '/',
  });
  return csrfToken;
}

export function setAuthCookies(res, { refreshToken, csrfToken = generateOpaqueToken(24) }) {
  const maxAgeMs = env.JWT_REFRESH_EXPIRES_DAYS * 24 * 60 * 60 * 1000;
  const isHttps = isCrossSiteHttps(res);

  res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
    httpOnly: true,
    secure: isHttps,
    sameSite: isHttps ? 'none' : 'lax',
    path: REFRESH_COOKIE_PATH,
    maxAge: maxAgeMs,
  });

  res.cookie(CSRF_COOKIE_NAME, csrfToken, {
    httpOnly: false,
    secure: isHttps,
    sameSite: isHttps ? 'none' : 'lax',
    path: '/',
    maxAge: maxAgeMs,
  });

  return csrfToken;
}

export function clearAuthCookies(res) {
  const isHttps = isCrossSiteHttps(res);
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    secure: isHttps,
    sameSite: isHttps ? 'none' : 'lax',
    path: REFRESH_COOKIE_PATH,
  });

  res.clearCookie(CSRF_COOKIE_NAME, {
    httpOnly: false,
    secure: isHttps,
    sameSite: isHttps ? 'none' : 'lax',
    path: '/',
  });
}

export function verifyCsrf(req, _res, next) {
  const cookieToken = req.cookies?.[CSRF_COOKIE_NAME];
  const headerToken = req.headers['x-csrf-token'];

  if (!cookieToken || typeof headerToken !== 'string' || !constantTimeEqual(cookieToken, headerToken)) {
    return next(new ForbiddenError('Invalid or missing CSRF token', 'CSRF_INVALID'));
  }

  return next();
}
