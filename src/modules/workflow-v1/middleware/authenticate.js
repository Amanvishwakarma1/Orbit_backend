import { User, UserSession } from '../database/models/index.js';
import { withAuthUserTransaction } from '../database/rlsContext.js';
import { UnauthorizedError } from '../utils/AppError.js';
import { verifyAccessToken } from '../utils/crypto.js';

export async function authenticate(req, _res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return next(new UnauthorizedError('Missing bearer token', 'MISSING_ACCESS_TOKEN'));
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return next(new UnauthorizedError('Empty bearer token', 'MISSING_ACCESS_TOKEN'));
  }

  const claims = verifyAccessToken(token);
  const userId = claims.sub;
  const sessionId = claims.sid;

  const authState = await withAuthUserTransaction(userId, async (transaction) => {
    const user = await User.findByPk(userId, {
      attributes: ['id', 'name', 'email', 'status', 'email_verified_at'],
      transaction,
    });

    if (!user || user.status === 'disabled') {
      return null;
    }

    const session = await UserSession.findByPk(sessionId, {
      attributes: ['id', 'user_id', 'organization_id', 'revoked_at', 'expires_at'],
      transaction,
    });

    if (!session || session.user_id !== userId || session.revoked_at || session.expires_at <= new Date()) {
      return { sessionInvalid: true };
    }

    return { user, session };
  });

  if (!authState) {
    return next(new UnauthorizedError('Account not active', 'ACCOUNT_INACTIVE'));
  }
  if (authState.sessionInvalid) {
    return next(new UnauthorizedError('Session has been revoked or expired', 'SESSION_REVOKED'));
  }

  req.auth = {
    userId: authState.user.id,
    email: authState.user.email,
    name: authState.user.name,
    sessionId: authState.session.id,
    defaultOrganizationId: claims.org || authState.session.organization_id,
  };

  return next();
}
