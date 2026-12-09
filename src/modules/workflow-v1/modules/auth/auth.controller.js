import {
  clearAuthCookies,
  REFRESH_COOKIE_NAME,
  setAuthCookies,
  setCsrfCookieOnly,
} from '../../middleware/csrf.js';
import { sendSuccess } from '../../utils/apiResponse.js';
import { generateOpaqueToken } from '../../utils/crypto.js';
import * as authService from './auth.service.js';
import { exchangeHydroSso } from './hydroSso.service.js';

function getRequestMeta(req) {
  return {
    ip: req.ip,
    userAgent: req.get('user-agent') || null,
  };
}

export function issueCsrfToken(_req, res) {
  const token = setCsrfCookieOnly(res, generateOpaqueToken(24));
  return sendSuccess(res, { message: 'CSRF token issued', data: { csrfToken: token } });
}

export async function registerOrganization(req, res) {
  const data = await authService.registerOrganization(req.body, getRequestMeta(req));
  return sendSuccess(res, {
    statusCode: 201,
    message: 'Organization registered successfully. Please check your email to verify your account.',
    data,
  });
}

export async function verifyEmail(req, res) {
  const data = await authService.verifyEmail(req.body.token, getRequestMeta(req));
  return sendSuccess(res, { message: 'Email verified successfully', data });
}

export async function resendVerification(req, res) {
  const data = await authService.resendVerification(req.body.email);
  return sendSuccess(res, {
    message: 'If the account exists and is pending verification, an email has been sent.',
    data,
  });
}

export async function login(req, res) {
  const result = await authService.login(req.body, getRequestMeta(req));
  const csrfToken = setAuthCookies(res, { refreshToken: result.refreshToken });

  return sendSuccess(res, {
    message: 'Logged in successfully',
    data: {
      accessToken: result.accessToken,
      csrfToken,
      user: result.user,
      activeOrganization: result.activeOrganization,
      organizations: result.organizations,
    },
  });
}

export async function hydroSso(req, res) {
  const authHeader = req.headers.authorization || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  const rawToken = req.body?.token || bearerToken;
  const result = await exchangeHydroSso(rawToken, getRequestMeta(req));
  const csrfToken = setAuthCookies(res, { refreshToken: result.refreshToken });

  return sendSuccess(res, {
    message: 'Hydro SSO authenticated',
    data: {
      accessToken: result.accessToken,
      csrfToken,
      user: result.user,
      activeOrganization: result.activeOrganization,
      organizations: result.organizations,
    },
  });
}

export async function refresh(req, res) {
  const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME];
  try {
    const result = await authService.refreshSession(rawRefreshToken, getRequestMeta(req));
    const csrfToken = setAuthCookies(res, { refreshToken: result.refreshToken });

    return sendSuccess(res, {
      message: 'Session refreshed',
      data: {
        accessToken: result.accessToken,
        csrfToken,
        user: result.user,
        activeOrganization: result.activeOrganization,
        organizations: result.organizations,
      },
    });
  } catch (err) {
    clearAuthCookies(res);
    throw err;
  }
}

export async function logout(req, res) {
  const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME];
  await authService.logout(rawRefreshToken, getRequestMeta(req));
  clearAuthCookies(res);
  return sendSuccess(res, { message: 'Logged out successfully', data: { loggedOut: true } });
}

export async function forgotPassword(req, res) {
  const data = await authService.forgotPassword(req.body.email);
  return sendSuccess(res, {
    message: 'If an account matches that email, a password reset link has been dispatched.',
    data,
  });
}

export async function resetPassword(req, res) {
  const data = await authService.resetPassword(
    req.body.token,
    req.body.newPassword,
    getRequestMeta(req)
  );
  clearAuthCookies(res);
  return sendSuccess(res, { message: 'Password reset successfully', data });
}

export async function getMe(req, res) {
  const requestedOrgId = req.headers['x-organization-id'];
  const data = await authService.getMe(
    req.auth,
    typeof requestedOrgId === 'string' && requestedOrgId.trim() ? requestedOrgId.trim() : null
  );
  return sendSuccess(res, { data });
}

export async function switchOrganization(req, res) {
  const result = await authService.switchOrganization(
    req.auth,
    req.body.organizationId,
    getRequestMeta(req)
  );
  const csrfToken = setAuthCookies(res, { refreshToken: result.refreshToken });

  return sendSuccess(res, {
    message: 'Switched active organization',
    data: {
      accessToken: result.accessToken,
      csrfToken,
      activeOrganization: result.activeOrganization,
      organizations: result.organizations,
    },
  });
}

export async function listSessions(req, res) {
  const data = await authService.listSessions(req.auth);
  return sendSuccess(res, { data });
}

export async function revokeSession(req, res) {
  const data = await authService.revokeSession(
    req.auth,
    req.validated.params.sessionId,
    getRequestMeta(req)
  );
  return sendSuccess(res, { message: 'Session revoked', data });
}
