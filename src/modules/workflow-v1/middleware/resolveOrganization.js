import { z } from 'zod';
import {
  AuditLog,
  Employee,
  Organization,
  OrganizationMember,
  Permission,
  Role,
} from '../database/models/index.js';
import { setTransactionConfig, withTenantTransaction } from '../database/rlsContext.js';
import { DEFAULT_ROLE_DEFINITIONS } from '../modules/roles/roles.constants.js';
import { BadRequestError, ForbiddenError } from '../utils/AppError.js';

const uuidSchema = z.string().uuid();

export async function resolveTenantMembership({
  userId,
  organizationId,
  ip = null,
  userAgent = null,
}) {
  if (!organizationId || !uuidSchema.safeParse(organizationId).success) {
    return { invalidOrgId: true, denied: true };
  }

  return withTenantTransaction(organizationId, async (transaction) => {
    await setTransactionConfig(transaction, 'app.current_user_id', userId);

    const organization = await Organization.findOne({
      where: { id: organizationId, status: 'active' },
      transaction,
    });

    if (!organization) {
      return { denied: true, reason: 'ORGANIZATION_NOT_FOUND_OR_INACTIVE' };
    }

    const membership = await OrganizationMember.findOne({
      where: {
        organization_id: organizationId,
        user_id: userId,
        status: 'active',
      },
      transaction,
    });

    if (!membership) {
      if (ip || userAgent) {
        await AuditLog.create(
          {
            organization_id: null,
            actor_user_id: userId,
            action: 'CROSS_ORG_ACCESS_DENIED',
            resource_type: 'organization',
            resource_id: organizationId,
            ip_address: ip,
            user_agent: userAgent,
            metadata: { attemptedOrganizationId: organizationId },
          },
          { transaction }
        );
      }
      return { denied: true, reason: 'NOT_AN_ACTIVE_MEMBER' };
    }

    const employee = await Employee.findOne({
      where: { organization_id: organizationId, user_id: userId },
      include: [
        {
          model: Role,
          as: 'roles',
          attributes: ['id', 'slug', 'name'],
          through: { attributes: [] },
          include: [
            {
              model: Permission,
              as: 'permissions',
              attributes: ['code'],
              through: { attributes: [] },
            },
          ],
        },
      ],
      transaction,
    });

    const permissionSet = new Set();
    const roleSlugs = new Set([membership.role]);

    if (employee?.roles?.length) {
      for (const r of employee.roles) {
        roleSlugs.add(r.slug);
        for (const p of r.permissions || []) {
          permissionSet.add(p.code);
        }
      }
    }

    if (permissionSet.size === 0 || membership.role === 'organization_owner') {
      const def = DEFAULT_ROLE_DEFINITIONS.find((d) => d.slug === membership.role);
      if (def) {
        for (const code of def.permissionCodes) {
          permissionSet.add(code);
        }
      }
    }

    return {
      denied: false,
      tenant: {
        organizationId: organization.id,
        memberId: membership.id,
        role: membership.role,
        employeeId: employee?.id || null,
        employee: employee || null,
        roleSlugs: [...roleSlugs],
        permissions: permissionSet,
        organization,
      },
    };
  });
}

export async function resolveOrganization(req, _res, next) {
  const headerOrgId = req.headers['x-organization-id'];
  const targetOrgId =
    typeof headerOrgId === 'string' && headerOrgId.trim()
      ? headerOrgId.trim()
      : req.auth?.defaultOrganizationId;

  if (!targetOrgId || !uuidSchema.safeParse(targetOrgId).success) {
    return next(
      new BadRequestError('Valid organization context is required', [], 'INVALID_ORGANIZATION_ID')
    );
  }

  const result = await resolveTenantMembership({
    userId: req.auth.userId,
    organizationId: targetOrgId,
    ip: req.ip,
    userAgent: req.get('user-agent') || null,
  });

  if (result.denied) {
    return next(
      new ForbiddenError('You do not have access to this organization', 'ORG_ACCESS_DENIED')
    );
  }

  req.tenant = result.tenant;
  return next();
}
