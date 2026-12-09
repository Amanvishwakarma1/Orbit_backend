import { Router } from 'express';
import { env } from '../../config/env.js';
import { authenticate } from '../../middleware/authenticate.js';
import { verifyCsrf } from '../../middleware/csrf.js';
import { createRateLimiter } from '../../middleware/rateLimiter.js';
import { validate } from '../../middleware/validate.js';
import * as authController from './auth.controller.js';
import {
  forgotPasswordSchema,
  loginSchema,
  registerOrganizationSchema,
  resendVerificationSchema,
  resetPasswordSchema,
  sessionIdParamsSchema,
  switchOrganizationSchema,
  verifyEmailSchema,
} from './auth.validation.js';

const router = Router();

const authRateLimit = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: env.isTest ? 1000 : 60,
  prefix: 'rl:auth:',
});

/**
 * @openapi
 * /auth/csrf-token:
 *   get:
 *     summary: Issue a CSRF cookie token
 *     tags: [Auth]
 */
router.get('/csrf-token', authController.issueCsrfToken);

/**
 * @openapi
 * /auth/register-organization:
 *   post:
 *     summary: Register a new independent organization and owner user
 *     tags: [Auth]
 */
router.post(
  '/register-organization',
  authRateLimit,
  validate(registerOrganizationSchema),
  authController.registerOrganization
);

router.post('/verify-email', authRateLimit, validate(verifyEmailSchema), authController.verifyEmail);
router.post(
  '/resend-verification',
  authRateLimit,
  validate(resendVerificationSchema),
  authController.resendVerification
);

/**
 * @openapi
 * /auth/login:
 *   post:
 *     summary: Authenticate user and start organization-scoped session
 *     tags: [Auth]
 */
router.post('/login', authRateLimit, validate(loginSchema), authController.login);
router.post('/hydro-sso', authController.hydroSso);

router.post('/refresh', verifyCsrf, authController.refresh);
router.post('/logout', verifyCsrf, authController.logout);

router.post('/forgot-password', authRateLimit, validate(forgotPasswordSchema), authController.forgotPassword);
router.post('/reset-password', authRateLimit, validate(resetPasswordSchema), authController.resetPassword);

router.get('/me', authenticate, authController.getMe);
router.post(
  '/switch-organization',
  authenticate,
  validate(switchOrganizationSchema),
  authController.switchOrganization
);
router.get('/sessions', authenticate, authController.listSessions);
router.delete(
  '/sessions/:sessionId',
  authenticate,
  validate(sessionIdParamsSchema),
  authController.revokeSession
);

export default router;
