import crypto from 'node:crypto';
import { Op, UniqueConstraintError } from '#sequelize';
import { env } from '../../config/env.js';
import {
  AuditLog,
  EmailVerificationToken,
  Organization,
  OrganizationMember,
  OrganizationSettings,
  PasswordResetToken,
  User,
  UserSession,
} from '../../database/models/index.js';
import {
  setTransactionConfig,
  withAuthUserTransaction,
  withRefreshTokenTransaction,
  withTenantTransaction,
} from '../../database/rlsContext.js';
import { enqueueEmail } from '../../queues/emailQueue.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from '../../utils/AppError.js';
import {
  generateOpaqueToken,
  hashPassword,
  normalizeEmail,
  sha256,
  signAccessToken,
  slugify,
  verifyPassword,
} from '../../utils/crypto.js';
import { buildPasswordResetEmail, buildVerificationEmail } from '../../utils/mailer.js';
import { provisionEmployeeForMember } from '../roles/roles.service.js';
import { TOKEN_TTL_MS } from './auth.constants.js';

// Precomputed dummy Argon2id-shaped check mitigates user-enumeration timing leaks on unknown emails
const DUMMY_PASSWORD_HASH =
  '$argon2id$v=19$m=65536,t=3,p=1$c29tZXNhbHR2YWx1ZTEyMw$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

export function toSafeUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    profileImage: user.profile_image,
    status: user.status,
    emailVerifiedAt: user.email_verified_at,
    lastLoginAt: user.last_login_at,
    createdAt: user.created_at,
  };
}

export function toSafeOrgMembership(membership) {
  const org = membership.organization;
  return {
    organizationId: org.id,
    name: org.name,
    slug: org.slug,
    status: org.status,
    subscriptionPlan: org.subscription_plan,
    role: membership.role,
    membershipStatus: membership.status,
    joinedAt: membership.joined_at,
  };
}

function buildRefreshExpiryDate() {
  return new Date(Date.now() + env.JWT_REFRESH_EXPIRES_DAYS * 24 * 60 * 60 * 1000);
}

export async function registerOrganization(payload, meta = {}) {
  const ownerEmail = normalizeEmail(payload.ownerEmail);
  const organizationEmail = normalizeEmail(payload.organizationEmail);
  const existingUser = await User.findOne({ where: { email: ownerEmail } });

  if (existingUser) {
    throw new ConflictError(
      'An account with this email already exists. Sign in first to create an additional organization.',
      'EMAIL_ALREADY_REGISTERED'
    );
  }

  const baseSlug = payload.slug || slugify(payload.organizationName) || 'org';
  const finalSlug = payload.slug
    ? baseSlug
    : `${baseSlug}-${crypto.randomBytes(3).toString('hex')}`;

  const organizationId = crypto.randomUUID();
  const passwordHash = await hashPassword(payload.password);
  const rawVerificationToken = generateOpaqueToken(32);
  const verificationTokenHash = sha256(rawVerificationToken);
  const verificationExpiresAt = new Date(Date.now() + TOKEN_TTL_MS.EMAIL_VERIFICATION);

  try {
    const result = await withTenantTransaction(organizationId, async (transaction) => {
      const organization = await Organization.create(
        {
          id: organizationId,
          name: payload.organizationName,
          slug: finalSlug,
          email: organizationEmail,
          phone: payload.phone || null,
          address: payload.address || null,
          status: 'active',
          subscription_plan: 'standard',
        },
        { transaction }
      );

      await OrganizationSettings.create(
        {
          organization_id: organization.id,
        },
        { transaction }
      );

      const user = await User.create(
        {
          name: payload.ownerName,
          email: ownerEmail,
          password_hash: passwordHash,
          status: 'pending_verification',
        },
        { transaction }
      );

      const membership = await OrganizationMember.create(
        {
          organization_id: organization.id,
          user_id: user.id,
          role: 'organization_owner',
          status: 'active',
          joined_at: new Date(),
        },
        { transaction }
      );

      await provisionEmployeeForMember(
        {
          organizationId: organization.id,
          userId: user.id,
          roleSlug: 'organization_owner',
          designation: 'Organization Owner',
          employeeCode: 'EMP-0001',
        },
        transaction
      );

      await EmailVerificationToken.create(
        {
          user_id: user.id,
          token_hash: verificationTokenHash,
          expires_at: verificationExpiresAt,
        },
        { transaction }
      );

      await AuditLog.create(
        {
          organization_id: organization.id,
          actor_user_id: user.id,
          action: 'ORGANIZATION_REGISTERED',
          resource_type: 'organization',
          resource_id: organization.id,
          ip_address: meta.ip || null,
          user_agent: meta.userAgent || null,
          metadata: { slug: organization.slug },
        },
        { transaction }
      );

      return { organization, user, membership };
    });

    const mailContent = buildVerificationEmail({
      name: result.user.name,
      token: rawVerificationToken,
    });
    await enqueueEmail({ to: result.user.email, ...mailContent });

    return {
      emailVerificationRequired: true,
      user: toSafeUser(result.user),
      organization: {
        id: result.organization.id,
        name: result.organization.name,
        slug: result.organization.slug,
        email: result.organization.email,
        status: result.organization.status,
      },
    };
  } catch (err) {
    if (err instanceof UniqueConstraintError) {
      const fields = Object.keys(err.fields || {});
      if (fields.some((f) => f.includes('slug'))) {
        throw new ConflictError('Organization slug is already taken', 'SLUG_ALREADY_TAKEN');
      }
      throw new ConflictError('Email or organization identifier already exists', 'CONFLICT');
    }
    throw err;
  }
}

export async function verifyEmail(rawToken, meta = {}) {
  const tokenHash = sha256(rawToken);
  const tokenRow = await EmailVerificationToken.findOne({
    where: {
      token_hash: tokenHash,
      verified_at: null,
    },
  });

  if (!tokenRow || tokenRow.expires_at <= new Date()) {
    throw new BadRequestError(
      'Verification token is invalid or has expired',
      [],
      'INVALID_VERIFICATION_TOKEN'
    );
  }

  const verifiedUser = await withAuthUserTransaction(tokenRow.user_id, async (transaction) => {
    const now = new Date();
    await EmailVerificationToken.update(
      { verified_at: now },
      { where: { id: tokenRow.id, verified_at: null }, transaction }
    );

    const user = await User.findByPk(tokenRow.user_id, { transaction });
    if (!user) {
      throw new NotFoundError('User account not found');
    }

    await user.update(
      {
        status: user.status === 'disabled' ? 'disabled' : 'active',
        email_verified_at: user.email_verified_at || now,
      },
      { transaction }
    );

    await AuditLog.create(
      {
        organization_id: null,
        actor_user_id: user.id,
        action: 'EMAIL_VERIFIED',
        resource_type: 'user',
        resource_id: user.id,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
      },
      { transaction }
    );

    return user;
  });

  return {
    verified: true,
    user: toSafeUser(verifiedUser),
  };
}

export async function resendVerification(rawEmail) {
  const email = normalizeEmail(rawEmail);
  const user = await User.findOne({ where: { email } });

  if (!user || user.email_verified_at || user.status === 'disabled') {
    return { sent: true };
  }

  const rawToken = generateOpaqueToken(32);
  const tokenHash = sha256(rawToken);

  await EmailVerificationToken.create({
    user_id: user.id,
    token_hash: tokenHash,
    expires_at: new Date(Date.now() + TOKEN_TTL_MS.EMAIL_VERIFICATION),
  });

  const mailContent = buildVerificationEmail({ name: user.name, token: rawToken });
  await enqueueEmail({ to: user.email, ...mailContent });

  return { sent: true };
}

export async function login({ email, password, organizationId }, meta = {}) {
  const normalizedEmail = normalizeEmail(email);
  const user = await User.findOne({ where: { email: normalizedEmail } });

  if (!user) {
    await verifyPassword(DUMMY_PASSWORD_HASH, password);
    throw new UnauthorizedError('Invalid email or password', 'INVALID_CREDENTIALS');
  }

  const validPassword = await verifyPassword(user.password_hash, password);
  if (!validPassword) {
    throw new UnauthorizedError('Invalid email or password', 'INVALID_CREDENTIALS');
  }

  if (user.status === 'disabled') {
    throw new ForbiddenError('Your account has been disabled', 'ACCOUNT_DISABLED');
  }

  return withAuthUserTransaction(user.id, async (transaction) => {
    const memberships = await OrganizationMember.findAll({
      where: { user_id: user.id, status: 'active' },
      include: [
        {
          model: Organization,
          as: 'organization',
          where: { status: 'active' },
          required: true,
        },
      ],
      order: [['created_at', 'ASC']],
      transaction,
    });

    if (memberships.length === 0) {
      throw new ForbiddenError('No active organization memberships found', 'NO_ACTIVE_MEMBERSHIP');
    }

    const selectedMembership = organizationId
      ? memberships.find((m) => m.organization_id === organizationId)
      : memberships[0];

    if (!selectedMembership) {
      throw new ForbiddenError('You do not belong to the requested organization', 'ORG_ACCESS_DENIED');
    }

    const activeOrgId = selectedMembership.organization_id;
    await setTransactionConfig(transaction, 'app.current_organization_id', activeOrgId);

    const settings = await OrganizationSettings.findOne({
      where: { organization_id: activeOrgId },
      transaction,
    });

    if (settings?.require_email_verification !== false && !user.email_verified_at) {
      throw new ForbiddenError(
        'Please verify your email address before signing in',
        'EMAIL_NOT_VERIFIED'
      );
    }

    const rawRefreshToken = generateOpaqueToken(48);
    const refreshTokenHash = sha256(rawRefreshToken);
    const tokenFamilyId = crypto.randomUUID();
    const now = new Date();

    const session = await UserSession.create(
      {
        user_id: user.id,
        organization_id: activeOrgId,
        refresh_token_hash: refreshTokenHash,
        token_family_id: tokenFamilyId,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
        expires_at: buildRefreshExpiryDate(),
        last_used_at: now,
      },
      { transaction }
    );

    await user.update({ last_login_at: now }, { transaction });

    await AuditLog.create(
      {
        organization_id: activeOrgId,
        actor_user_id: user.id,
        action: 'USER_LOGGED_IN',
        resource_type: 'session',
        resource_id: session.id,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
      },
      { transaction }
    );

    const accessToken = signAccessToken({
      userId: user.id,
      organizationId: activeOrgId,
      sessionId: session.id,
      email: user.email,
    });

    return {
      accessToken,
      refreshToken: rawRefreshToken,
      user: toSafeUser(user),
      activeOrganization: toSafeOrgMembership(selectedMembership),
      organizations: memberships.map(toSafeOrgMembership),
    };
  });
}

export async function refreshSession(rawRefreshToken, meta = {}) {
  if (!rawRefreshToken) {
    throw new UnauthorizedError('Missing refresh token', 'MISSING_REFRESH_TOKEN');
  }

  const tokenHash = sha256(rawRefreshToken);

  const txResult = await withRefreshTokenTransaction(tokenHash, async (transaction) => {
    const existingSession = await UserSession.findOne({
      where: { refresh_token_hash: tokenHash },
      transaction,
    });

    if (!existingSession) {
      return { error: new UnauthorizedError('Invalid refresh token', 'INVALID_REFRESH_TOKEN') };
    }

    // Detect refresh token reuse -> revoke entire token family and commit revocation before rejecting
    if (existingSession.revoked_at !== null) {
      await setTransactionConfig(transaction, 'app.token_family_id', existingSession.token_family_id);
      await setTransactionConfig(transaction, 'app.current_organization_id', existingSession.organization_id);

      await UserSession.update(
        {
          revoked_at: new Date(),
          revoke_reason: 'token_reuse_detected',
        },
        {
          where: {
            token_family_id: existingSession.token_family_id,
            revoked_at: null,
          },
          transaction,
        }
      );

      await AuditLog.create(
        {
          organization_id: existingSession.organization_id,
          actor_user_id: existingSession.user_id,
          action: 'REFRESH_TOKEN_REUSE_DETECTED',
          resource_type: 'session_family',
          resource_id: existingSession.token_family_id,
          ip_address: meta.ip || null,
          user_agent: meta.userAgent || null,
        },
        { transaction }
      );

      return {
        error: new UnauthorizedError(
          'Refresh token reuse detected. Session family has been revoked.',
          'TOKEN_REUSE_DETECTED'
        ),
      };
    }

    if (existingSession.expires_at <= new Date()) {
      return { error: new UnauthorizedError('Refresh token expired', 'REFRESH_TOKEN_EXPIRED') };
    }

    await setTransactionConfig(transaction, 'app.current_user_id', existingSession.user_id);
    await setTransactionConfig(transaction, 'app.current_organization_id', existingSession.organization_id);

    const user = await User.findByPk(existingSession.user_id, { transaction });
    if (!user || user.status !== 'active') {
      return { error: new UnauthorizedError('User account inactive', 'ACCOUNT_INACTIVE') };
    }

    const memberships = await OrganizationMember.findAll({
      where: { user_id: user.id, status: 'active' },
      include: [
        {
          model: Organization,
          as: 'organization',
          where: { status: 'active' },
          required: true,
        },
      ],
      order: [['created_at', 'ASC']],
      transaction,
    });

    const activeMembership = memberships.find(
      (m) => m.organization_id === existingSession.organization_id
    );
    if (!activeMembership) {
      return { error: new ForbiddenError('Organization membership is no longer active', 'ORG_ACCESS_DENIED') };
    }

    const now = new Date();
    await existingSession.update(
      {
        revoked_at: now,
        revoke_reason: 'rotated',
        last_used_at: now,
      },
      { transaction }
    );

    const nextRawRefreshToken = generateOpaqueToken(48);
    const nextSession = await UserSession.create(
      {
        user_id: user.id,
        organization_id: existingSession.organization_id,
        refresh_token_hash: sha256(nextRawRefreshToken),
        token_family_id: existingSession.token_family_id,
        ip_address: meta.ip || existingSession.ip_address,
        user_agent: meta.userAgent || existingSession.user_agent,
        expires_at: buildRefreshExpiryDate(),
        last_used_at: now,
      },
      { transaction }
    );

    const accessToken = signAccessToken({
      userId: user.id,
      organizationId: existingSession.organization_id,
      sessionId: nextSession.id,
      email: user.email,
    });

    return {
      accessToken,
      refreshToken: nextRawRefreshToken,
      user: toSafeUser(user),
      activeOrganization: toSafeOrgMembership(activeMembership),
      organizations: memberships.map(toSafeOrgMembership),
    };
  });

  if (txResult.error) {
    throw txResult.error;
  }

  return txResult;
}

export async function logout(rawRefreshToken, meta = {}) {
  if (!rawRefreshToken) {
    return { loggedOut: true };
  }

  const tokenHash = sha256(rawRefreshToken);
  await withRefreshTokenTransaction(tokenHash, async (transaction) => {
    const session = await UserSession.findOne({
      where: { refresh_token_hash: tokenHash },
      transaction,
    });
    if (!session || session.revoked_at) return;

    await setTransactionConfig(transaction, 'app.current_organization_id', session.organization_id);
    await setTransactionConfig(transaction, 'app.current_user_id', session.user_id);

    await session.update(
      { revoked_at: new Date(), revoke_reason: 'logout' },
      { transaction }
    );

    await AuditLog.create(
      {
        organization_id: session.organization_id,
        actor_user_id: session.user_id,
        action: 'USER_LOGGED_OUT',
        resource_type: 'session',
        resource_id: session.id,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
      },
      { transaction }
    );
  });

  return { loggedOut: true };
}

export async function forgotPassword(rawEmail) {
  const email = normalizeEmail(rawEmail);
  const user = await User.findOne({ where: { email } });

  if (!user || user.status === 'disabled') {
    return { sent: true };
  }

  const rawToken = generateOpaqueToken(32);
  await PasswordResetToken.create({
    user_id: user.id,
    token_hash: sha256(rawToken),
    expires_at: new Date(Date.now() + TOKEN_TTL_MS.PASSWORD_RESET),
  });

  const mailContent = buildPasswordResetEmail({ name: user.name, token: rawToken });
  await enqueueEmail({ to: user.email, ...mailContent });

  return { sent: true };
}

export async function resetPassword(rawToken, newPassword, meta = {}) {
  const tokenHash = sha256(rawToken);
  const resetRow = await PasswordResetToken.findOne({
    where: { token_hash: tokenHash, used_at: null },
  });

  if (!resetRow || resetRow.expires_at <= new Date()) {
    throw new BadRequestError('Password reset token is invalid or expired', [], 'INVALID_RESET_TOKEN');
  }

  const newPasswordHash = await hashPassword(newPassword);

  await withAuthUserTransaction(resetRow.user_id, async (transaction) => {
    const now = new Date();
    const [updatedCount] = await PasswordResetToken.update(
      { used_at: now },
      { where: { id: resetRow.id, used_at: null }, transaction }
    );
    if (updatedCount === 0) {
      throw new BadRequestError('Password reset token has already been used', [], 'INVALID_RESET_TOKEN');
    }

    await User.update(
      { password_hash: newPasswordHash },
      { where: { id: resetRow.user_id }, transaction }
    );

    await UserSession.update(
      { revoked_at: now, revoke_reason: 'password_reset' },
      { where: { user_id: resetRow.user_id, revoked_at: null }, transaction }
    );

    await AuditLog.create(
      {
        organization_id: null,
        actor_user_id: resetRow.user_id,
        action: 'PASSWORD_RESET_COMPLETED',
        resource_type: 'user',
        resource_id: resetRow.user_id,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
      },
      { transaction }
    );
  });

  return { reset: true };
}

export async function getMe(auth, requestedOrgId = null) {
  return withAuthUserTransaction(auth.userId, async (transaction) => {
    const user = await User.findByPk(auth.userId, { transaction });
    if (!user) {
      throw new NotFoundError('User not found');
    }

    const memberships = await OrganizationMember.findAll({
      where: { user_id: auth.userId, status: 'active' },
      include: [
        {
          model: Organization,
          as: 'organization',
          where: { status: 'active' },
          required: true,
        },
      ],
      order: [['created_at', 'ASC']],
      transaction,
    });

    const targetId = requestedOrgId || auth.defaultOrganizationId;
    const activeMembership =
      memberships.find((m) => m.organization_id === targetId) || memberships[0] || null;

    return {
      user: toSafeUser(user),
      activeOrganization: activeMembership ? toSafeOrgMembership(activeMembership) : null,
      organizations: memberships.map(toSafeOrgMembership),
    };
  });
}

export async function switchOrganization(auth, targetOrganizationId, meta = {}) {
  return withAuthUserTransaction(auth.userId, async (transaction) => {
    const memberships = await OrganizationMember.findAll({
      where: { user_id: auth.userId, status: 'active' },
      include: [
        {
          model: Organization,
          as: 'organization',
          where: { status: 'active' },
          required: true,
        },
      ],
      order: [['created_at', 'ASC']],
      transaction,
    });

    const targetMembership = memberships.find((m) => m.organization_id === targetOrganizationId);
    if (!targetMembership) {
      throw new ForbiddenError('You are not an active member of the requested organization', 'ORG_ACCESS_DENIED');
    }

    const now = new Date();
    await UserSession.update(
      { revoked_at: now, revoke_reason: 'org_switched' },
      { where: { id: auth.sessionId, user_id: auth.userId, revoked_at: null }, transaction }
    );

    await setTransactionConfig(transaction, 'app.current_organization_id', targetOrganizationId);

    const rawRefreshToken = generateOpaqueToken(48);
    const nextSession = await UserSession.create(
      {
        user_id: auth.userId,
        organization_id: targetOrganizationId,
        refresh_token_hash: sha256(rawRefreshToken),
        token_family_id: crypto.randomUUID(),
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
        expires_at: buildRefreshExpiryDate(),
        last_used_at: now,
      },
      { transaction }
    );

    await AuditLog.create(
      {
        organization_id: targetOrganizationId,
        actor_user_id: auth.userId,
        action: 'ORGANIZATION_SWITCHED',
        resource_type: 'organization',
        resource_id: targetOrganizationId,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
      },
      { transaction }
    );

    const accessToken = signAccessToken({
      userId: auth.userId,
      organizationId: targetOrganizationId,
      sessionId: nextSession.id,
      email: auth.email,
    });

    return {
      accessToken,
      refreshToken: rawRefreshToken,
      activeOrganization: toSafeOrgMembership(targetMembership),
      organizations: memberships.map(toSafeOrgMembership),
    };
  });
}

export async function listSessions(auth) {
  return withAuthUserTransaction(auth.userId, async (transaction) => {
    const sessions = await UserSession.findAll({
      where: {
        user_id: auth.userId,
        revoked_at: null,
        expires_at: { [Op.gt]: new Date() },
      },
      include: [
        {
          model: Organization,
          as: 'organization',
          attributes: ['id', 'name', 'slug'],
        },
      ],
      order: [['created_at', 'DESC']],
      transaction,
    });

    return sessions.map((s) => ({
      id: s.id,
      organizationId: s.organization_id,
      organizationName: s.organization?.name || null,
      ipAddress: s.ip_address,
      userAgent: s.user_agent,
      lastUsedAt: s.last_used_at,
      expiresAt: s.expires_at,
      createdAt: s.created_at,
      isCurrent: s.id === auth.sessionId,
    }));
  });
}

export async function revokeSession(auth, sessionId, meta = {}) {
  return withAuthUserTransaction(auth.userId, async (transaction) => {
    const session = await UserSession.findOne({
      where: { id: sessionId, user_id: auth.userId },
      transaction,
    });
    if (!session) {
      throw new NotFoundError('Session not found');
    }

    if (!session.revoked_at) {
      await setTransactionConfig(transaction, 'app.current_organization_id', session.organization_id);
      await session.update(
        { revoked_at: new Date(), revoke_reason: 'user_revoked' },
        { transaction }
      );
      await AuditLog.create(
        {
          organization_id: session.organization_id,
          actor_user_id: auth.userId,
          action: 'SESSION_REVOKED',
          resource_type: 'session',
          resource_id: session.id,
          ip_address: meta.ip || null,
          user_agent: meta.userAgent || null,
        },
        { transaction }
      );
    }

    return { revoked: true, sessionId };
  });
}
