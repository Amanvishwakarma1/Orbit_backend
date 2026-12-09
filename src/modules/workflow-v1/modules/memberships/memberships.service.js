import { Op } from '#sequelize';
import {
  AuditLog,
  Department,
  Employee,
  Organization,
  OrganizationInvitation,
  OrganizationMember,
  User,
  UserSession,
} from '../../database/models/index.js';
import {
  setTransactionConfig,
  withInvitationTokenTransaction,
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
  verifyPassword,
} from '../../utils/crypto.js';
import { buildInvitationEmail } from '../../utils/mailer.js';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination.js';
import { PASSWORD_MESSAGE, PASSWORD_REGEX, TOKEN_TTL_MS } from '../auth/auth.constants.js';
import { provisionEmployeeForMember } from '../roles/roles.service.js';

function toSafeMember(member) {
  return {
    id: member.id,
    organizationId: member.organization_id,
    userId: member.user_id,
    role: member.role,
    status: member.status,
    joinedAt: member.joined_at,
    createdAt: member.created_at,
    user: member.user
      ? {
          id: member.user.id,
          name: member.user.name,
          email: member.user.email,
          status: member.user.status,
          lastLoginAt: member.user.last_login_at,
        }
      : null,
  };
}

function toSafeInvitation(invitation) {
  return {
    id: invitation.id,
    organizationId: invitation.organization_id,
    email: invitation.email,
    role: invitation.role,
    designation: invitation.designation,
    status: invitation.status,
    expiresAt: invitation.expires_at,
    acceptedAt: invitation.accepted_at,
    createdAt: invitation.created_at,
    invitedBy: invitation.invitedBy
      ? {
          id: invitation.invitedBy.id,
          name: invitation.invitedBy.name,
          email: invitation.invitedBy.email,
        }
      : null,
  };
}

export async function listMembers(organizationId, query = {}) {
  const { page, limit, offset } = parsePagination(query);

  return withTenantTransaction(organizationId, async (transaction) => {
    const where = { organization_id: organizationId };
    if (query.role) where.role = query.role;
    if (query.status) where.status = query.status;

    const userWhere = {};
    if (query.search) {
      userWhere[Op.or] = [
        { name: { [Op.iLike]: `%${query.search}%` } },
        { email: { [Op.iLike]: `%${query.search}%` } },
      ];
    }

    const { rows, count } = await OrganizationMember.findAndCountAll({
      where,
      include: [
        {
          model: User,
          as: 'user',
          attributes: ['id', 'name', 'email', 'status', 'last_login_at'],
          where: Object.keys(userWhere).length ? userWhere : undefined,
          required: true,
        },
      ],
      order: [['created_at', 'ASC']],
      limit,
      offset,
      transaction,
    });

    return {
      items: rows.map(toSafeMember),
      meta: buildPaginationMeta({ total: count, page, limit }),
    };
  });
}

export async function updateMember(tenant, auth, memberId, payload, meta = {}) {
  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    const member = await OrganizationMember.findOne({
      where: { id: memberId, organization_id: tenant.organizationId },
      include: [{ model: User, as: 'user', attributes: ['id', 'name', 'email', 'status', 'last_login_at'] }],
      transaction,
    });

    if (!member) {
      throw new NotFoundError('Organization member not found');
    }

    if (
      tenant.role !== 'organization_owner' &&
      (member.role === 'organization_owner' || payload.role === 'organization_owner')
    ) {
      throw new ForbiddenError('Only an organization owner can assign or modify owner roles');
    }

    const demotingOwner =
      member.role === 'organization_owner' &&
      ((payload.role && payload.role !== 'organization_owner') ||
        (payload.status && payload.status !== 'active'));

    if (demotingOwner) {
      const ownerCount = await OrganizationMember.count({
        where: {
          organization_id: tenant.organizationId,
          role: 'organization_owner',
          status: 'active',
        },
        transaction,
      });
      if (ownerCount <= 1) {
        throw new BadRequestError(
          'Cannot demote or deactivate the last active organization owner',
          [],
          'LAST_OWNER_PROTECTED'
        );
      }
    }

    const oldState = { role: member.role, status: member.status };
    const updates = {};
    if (payload.role !== undefined) updates.role = payload.role;
    if (payload.status !== undefined) updates.status = payload.status;

    await member.update(updates, { transaction });

    if (payload.role) {
      await provisionEmployeeForMember(
        {
          organizationId: tenant.organizationId,
          userId: member.user_id,
          roleSlug: payload.role,
        },
        transaction
      );
    }

    if (payload.status && payload.status !== 'active') {
      await UserSession.update(
        { revoked_at: new Date(), revoke_reason: 'membership_deactivated' },
        {
          where: {
            organization_id: tenant.organizationId,
            user_id: member.user_id,
            revoked_at: null,
          },
          transaction,
        }
      );
    }

    await AuditLog.create(
      {
        organization_id: tenant.organizationId,
        actor_user_id: auth.userId,
        action: 'ORGANIZATION_MEMBER_UPDATED',
        resource_type: 'organization_member',
        resource_id: member.id,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
        metadata: { oldState, newState: updates },
      },
      { transaction }
    );

    return toSafeMember(member);
  });
}

export async function createInvitation(tenant, auth, payload, meta = {}) {
  const invitedEmail = normalizeEmail(payload.email);

  if (payload.role === 'organization_owner' && tenant.role !== 'organization_owner') {
    throw new ForbiddenError('Only an organization owner can invite another owner');
  }

  const rawToken = generateOpaqueToken(32);
  const tokenHash = sha256(rawToken);
  const expiresAt = new Date(Date.now() + TOKEN_TTL_MS.INVITATION);

  const invitation = await withTenantTransaction(tenant.organizationId, async (transaction) => {
    const existingUser = await User.findOne({ where: { email: invitedEmail }, transaction });
    if (existingUser) {
      const existingMember = await OrganizationMember.findOne({
        where: {
          organization_id: tenant.organizationId,
          user_id: existingUser.id,
          status: { [Op.in]: ['active', 'invited'] },
        },
        transaction,
      });
      if (existingMember) {
        throw new ConflictError('This user is already a member of the organization', 'ALREADY_MEMBER');
      }
    }

    const pendingInvite = await OrganizationInvitation.findOne({
      where: {
        organization_id: tenant.organizationId,
        email: invitedEmail,
        status: 'pending',
      },
      transaction,
    });
    if (pendingInvite) {
      throw new ConflictError(
        'A pending invitation already exists for this email address',
        'INVITATION_ALREADY_PENDING'
      );
    }

    const created = await (async () => {
      if (payload.departmentId) {
        const dept = await Department.findOne({
          where: { id: payload.departmentId, organization_id: tenant.organizationId },
          transaction,
        });
        if (!dept) {
          throw new BadRequestError('Selected department does not belong to this organization');
        }
      }
      if (payload.managerId) {
        const mgr = await Employee.findOne({
          where: { id: payload.managerId, organization_id: tenant.organizationId },
          transaction,
        });
        if (!mgr) {
          throw new BadRequestError('Selected reporting manager does not belong to this organization');
        }
      }

      return OrganizationInvitation.create(
      {
        organization_id: tenant.organizationId,
        email: invitedEmail,
        invited_by_user_id: auth.userId,
        role: payload.role,
        designation: payload.designation || null,
        department_id: payload.departmentId || null,
        manager_id: payload.managerId || null,
        token_hash: tokenHash,
        status: 'pending',
        expires_at: expiresAt,
      },
      { transaction }
    );
    })();

    await AuditLog.create(
      {
        organization_id: tenant.organizationId,
        actor_user_id: auth.userId,
        action: 'INVITATION_CREATED',
        resource_type: 'organization_invitation',
        resource_id: created.id,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
        metadata: { email: invitedEmail, role: payload.role },
      },
      { transaction }
    );

    return created;
  });

  const mailContent = buildInvitationEmail({
    organizationName: tenant.organization.name,
    inviterName: auth.name,
    role: payload.role,
    token: rawToken,
  });
  await enqueueEmail({ to: invitedEmail, ...mailContent });

  return toSafeInvitation(invitation);
}

export async function listInvitations(organizationId, query = {}) {
  const { page, limit, offset } = parsePagination(query);

  return withTenantTransaction(organizationId, async (transaction) => {
    const where = { organization_id: organizationId };
    if (query.status) where.status = query.status;

    const { rows, count } = await OrganizationInvitation.findAndCountAll({
      where,
      include: [
        {
          model: User,
          as: 'invitedBy',
          attributes: ['id', 'name', 'email'],
        },
      ],
      order: [['created_at', 'DESC']],
      limit,
      offset,
      transaction,
    });

    return {
      items: rows.map(toSafeInvitation),
      meta: buildPaginationMeta({ total: count, page, limit }),
    };
  });
}

export async function resendInvitation(tenant, auth, invitationId, meta = {}) {
  const rawToken = generateOpaqueToken(32);
  const tokenHash = sha256(rawToken);
  const expiresAt = new Date(Date.now() + TOKEN_TTL_MS.INVITATION);

  const invitation = await withTenantTransaction(tenant.organizationId, async (transaction) => {
    const row = await OrganizationInvitation.findOne({
      where: { id: invitationId, organization_id: tenant.organizationId },
      transaction,
    });

    if (!row) {
      throw new NotFoundError('Invitation not found');
    }
    if (row.status !== 'pending') {
      throw new BadRequestError('Only pending invitations can be resent', [], 'INVITATION_NOT_PENDING');
    }

    await row.update({ token_hash: tokenHash, expires_at: expiresAt }, { transaction });

    await AuditLog.create(
      {
        organization_id: tenant.organizationId,
        actor_user_id: auth.userId,
        action: 'INVITATION_RESENT',
        resource_type: 'organization_invitation',
        resource_id: row.id,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
      },
      { transaction }
    );

    return row;
  });

  const mailContent = buildInvitationEmail({
    organizationName: tenant.organization.name,
    inviterName: auth.name,
    role: invitation.role,
    token: rawToken,
  });
  await enqueueEmail({ to: invitation.email, ...mailContent });

  return toSafeInvitation(invitation);
}

export async function revokeInvitation(tenant, auth, invitationId, meta = {}) {
  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    const row = await OrganizationInvitation.findOne({
      where: { id: invitationId, organization_id: tenant.organizationId },
      transaction,
    });

    if (!row) {
      throw new NotFoundError('Invitation not found');
    }
    if (row.status !== 'pending') {
      throw new BadRequestError('Only pending invitations can be revoked', [], 'INVITATION_NOT_PENDING');
    }

    await row.update({ status: 'revoked' }, { transaction });

    await AuditLog.create(
      {
        organization_id: tenant.organizationId,
        actor_user_id: auth.userId,
        action: 'INVITATION_REVOKED',
        resource_type: 'organization_invitation',
        resource_id: row.id,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
      },
      { transaction }
    );

    return toSafeInvitation(row);
  });
}

export async function previewInvitation(rawToken) {
  const tokenHash = sha256(rawToken);

  return withInvitationTokenTransaction(tokenHash, async (transaction) => {
    const invitation = await OrganizationInvitation.findOne({
      where: { token_hash: tokenHash },
      transaction,
    });

    if (!invitation || invitation.status !== 'pending' || invitation.expires_at <= new Date()) {
      throw new BadRequestError('Invitation is invalid, revoked, or expired', [], 'INVALID_INVITATION');
    }

    await setTransactionConfig(transaction, 'app.current_organization_id', invitation.organization_id);
    const org = await Organization.findByPk(invitation.organization_id, {
      attributes: ['id', 'name', 'slug', 'status'],
      transaction,
    });

    if (!org || org.status !== 'active') {
      throw new BadRequestError('Organization is no longer active', [], 'ORG_INACTIVE');
    }

    const existingUser = await User.findOne({
      where: { email: normalizeEmail(invitation.email) },
      attributes: ['id'],
      transaction,
    });

    return {
      organizationName: org.name,
      organizationSlug: org.slug,
      email: invitation.email,
      role: invitation.role,
      designation: invitation.designation,
      expiresAt: invitation.expires_at,
      accountExists: Boolean(existingUser),
    };
  });
}

export async function acceptInvitation(payload, meta = {}) {
  const tokenHash = sha256(payload.token);

  return withInvitationTokenTransaction(tokenHash, async (transaction) => {
    const invitation = await OrganizationInvitation.findOne({
      where: { token_hash: tokenHash },
      transaction,
    });

    if (!invitation || invitation.status !== 'pending' || invitation.expires_at <= new Date()) {
      throw new BadRequestError('Invitation is invalid, revoked, or expired', [], 'INVALID_INVITATION');
    }

    await setTransactionConfig(transaction, 'app.current_organization_id', invitation.organization_id);

    const org = await Organization.findByPk(invitation.organization_id, { transaction });
    if (!org || org.status !== 'active') {
      throw new BadRequestError('Organization is no longer active', [], 'ORG_INACTIVE');
    }

    const email = normalizeEmail(invitation.email);
    let user = await User.findOne({ where: { email }, transaction });
    const now = new Date();

    if (user) {
      if (user.status === 'disabled') {
        throw new ForbiddenError('This user account has been disabled', 'ACCOUNT_DISABLED');
      }
      if (!payload.password) {
        throw new BadRequestError(
          'Existing account password is required to accept this invitation',
          [],
          'PASSWORD_REQUIRED'
        );
      }
      const passwordOk = await verifyPassword(user.password_hash, payload.password);
      if (!passwordOk) {
        throw new UnauthorizedError('Invalid password for existing account', 'INVALID_CREDENTIALS');
      }
      if (!user.email_verified_at) {
        await user.update({ status: 'active', email_verified_at: now }, { transaction });
      }
    } else {
      const chosenPassword = payload.newPassword || payload.password;
      if (!payload.name || payload.name.trim().length < 2) {
        throw new BadRequestError('Full name is required to create your account', [], 'NAME_REQUIRED');
      }
      if (!chosenPassword || !PASSWORD_REGEX.test(chosenPassword)) {
        throw new BadRequestError(PASSWORD_MESSAGE, [], 'WEAK_PASSWORD');
      }

      user = await User.create(
        {
          name: payload.name.trim(),
          email,
          password_hash: await hashPassword(chosenPassword),
          status: 'active',
          email_verified_at: now,
        },
        { transaction }
      );
    }

    const existingMembership = await OrganizationMember.findOne({
      where: {
        organization_id: invitation.organization_id,
        user_id: user.id,
      },
      transaction,
    });

    let membership;
    if (existingMembership) {
      if (existingMembership.status === 'active') {
        throw new ConflictError('User is already an active member of this organization', 'ALREADY_MEMBER');
      }
      membership = await existingMembership.update(
        { role: invitation.role, status: 'active', joined_at: now },
        { transaction }
      );
    } else {
      membership = await OrganizationMember.create(
        {
          organization_id: invitation.organization_id,
          user_id: user.id,
          role: invitation.role,
          status: 'active',
          joined_at: now,
        },
        { transaction }
      );
    }

    await invitation.update(
      {
        status: 'accepted',
        accepted_at: now,
        accepted_by_user_id: user.id,
      },
      { transaction }
    );

    const employee = await provisionEmployeeForMember(
      {
        organizationId: invitation.organization_id,
        userId: user.id,
        roleSlug: invitation.role,
        designation: invitation.designation,
        departmentId: invitation.department_id,
        managerId: invitation.manager_id,
      },
      transaction
    );

    await AuditLog.create(
      {
        organization_id: invitation.organization_id,
        actor_user_id: user.id,
        action: 'INVITATION_ACCEPTED',
        resource_type: 'organization_invitation',
        resource_id: invitation.id,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
        metadata: { membershipId: membership.id, employeeId: employee.id, role: invitation.role },
      },
      { transaction }
    );

    return {
      accepted: true,
      organization: {
        id: org.id,
        name: org.name,
        slug: org.slug,
      },
      membership: {
        id: membership.id,
        role: membership.role,
        status: membership.status,
      },
    };
  });
}
