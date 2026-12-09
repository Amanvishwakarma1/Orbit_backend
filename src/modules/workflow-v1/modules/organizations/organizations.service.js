import crypto from 'node:crypto';
import { UniqueConstraintError } from '#sequelize';
import {
  AuditLog,
  Organization,
  OrganizationMember,
  OrganizationSettings,
} from '../../database/models/index.js';
import { withTenantTransaction } from '../../database/rlsContext.js';
import { ConflictError, NotFoundError } from '../../utils/AppError.js';
import { normalizeEmail, slugify } from '../../utils/crypto.js';
import { provisionEmployeeForMember } from '../roles/roles.service.js';

export function toSafeOrganization(org) {
  return {
    id: org.id,
    name: org.name,
    slug: org.slug,
    email: org.email,
    phone: org.phone,
    logoUrl: org.logo_url,
    address: org.address,
    status: org.status,
    subscriptionPlan: org.subscription_plan,
    createdAt: org.created_at,
    updatedAt: org.updated_at,
  };
}

export function toSafeSettings(settings) {
  return {
    id: settings.id,
    organizationId: settings.organization_id,
    requireEmailVerification: settings.require_email_verification,
    allowOverlappingTimeEntries: settings.allow_overlapping_time_entries,
    maxFileSizeBytes: Number(settings.max_file_size_bytes),
    allowedMimeTypes: settings.allowed_mime_types,
    autoRunComparisons: settings.auto_run_comparisons,
    defaultTaskRequiresApproval: settings.default_task_requires_approval,
    workingHoursPerDay: Number(settings.working_hours_per_day),
    timezone: settings.timezone,
    updatedAt: settings.updated_at,
  };
}

export async function createAdditionalOrganization(auth, payload, meta = {}) {
  const organizationId = crypto.randomUUID();
  const baseSlug = payload.slug || slugify(payload.name) || 'org';
  const finalSlug = payload.slug
    ? baseSlug
    : `${baseSlug}-${crypto.randomBytes(3).toString('hex')}`;

  try {
    return await withTenantTransaction(organizationId, async (transaction) => {
      const org = await Organization.create(
        {
          id: organizationId,
          name: payload.name,
          slug: finalSlug,
          email: normalizeEmail(payload.email),
          phone: payload.phone || null,
          address: payload.address || null,
          status: 'active',
          subscription_plan: 'standard',
        },
        { transaction }
      );

      await OrganizationSettings.create({ organization_id: org.id }, { transaction });

      await OrganizationMember.create(
        {
          organization_id: org.id,
          user_id: auth.userId,
          role: 'organization_owner',
          status: 'active',
          joined_at: new Date(),
        },
        { transaction }
      );

      await provisionEmployeeForMember(
        {
          organizationId: org.id,
          userId: auth.userId,
          roleSlug: 'organization_owner',
          designation: 'Organization Owner',
          employeeCode: 'EMP-0001',
        },
        transaction
      );

      await AuditLog.create(
        {
          organization_id: org.id,
          actor_user_id: auth.userId,
          action: 'ORGANIZATION_CREATED',
          resource_type: 'organization',
          resource_id: org.id,
          ip_address: meta.ip || null,
          user_agent: meta.userAgent || null,
        },
        { transaction }
      );

      return toSafeOrganization(org);
    });
  } catch (err) {
    if (err instanceof UniqueConstraintError) {
      throw new ConflictError('Organization slug is already taken', 'SLUG_ALREADY_TAKEN');
    }
    throw err;
  }
}

export async function getCurrentOrganization(tenant) {
  return {
    ...toSafeOrganization(tenant.organization),
    currentUserRole: tenant.role,
    currentEmployeeId: tenant.employeeId || null,
    currentEmployeeDesignation: tenant.employee?.designation || null,
    currentUserRoles: tenant.roleSlugs || [tenant.role],
    currentPermissions: tenant.permissions ? [...tenant.permissions] : [],
  };
}

export async function updateCurrentOrganization(tenant, auth, payload, meta = {}) {
  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    const org = await Organization.findByPk(tenant.organizationId, { transaction });
    if (!org) {
      throw new NotFoundError('Organization not found');
    }

    const updates = {};
    if (payload.name !== undefined) updates.name = payload.name;
    if (payload.email !== undefined) updates.email = normalizeEmail(payload.email);
    if (payload.phone !== undefined) updates.phone = payload.phone;
    if (payload.address !== undefined) updates.address = payload.address;
    if (payload.logoUrl !== undefined) updates.logo_url = payload.logoUrl;

    await org.update(updates, { transaction });

    await AuditLog.create(
      {
        organization_id: org.id,
        actor_user_id: auth.userId,
        action: 'ORGANIZATION_UPDATED',
        resource_type: 'organization',
        resource_id: org.id,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
        metadata: { updatedFields: Object.keys(updates) },
      },
      { transaction }
    );

    return toSafeOrganization(org);
  });
}

export async function getCurrentSettings(organizationId) {
  return withTenantTransaction(organizationId, async (transaction) => {
    const settings = await OrganizationSettings.findOne({
      where: { organization_id: organizationId },
      transaction,
    });
    if (!settings) {
      throw new NotFoundError('Organization settings not found');
    }
    return toSafeSettings(settings);
  });
}

export async function updateCurrentSettings(organizationId, auth, payload, meta = {}) {
  return withTenantTransaction(organizationId, async (transaction) => {
    const settings = await OrganizationSettings.findOne({
      where: { organization_id: organizationId },
      transaction,
    });
    if (!settings) {
      throw new NotFoundError('Organization settings not found');
    }

    const updates = {};
    if (payload.requireEmailVerification !== undefined) {
      updates.require_email_verification = payload.requireEmailVerification;
    }
    if (payload.allowOverlappingTimeEntries !== undefined) {
      updates.allow_overlapping_time_entries = payload.allowOverlappingTimeEntries;
    }
    if (payload.maxFileSizeBytes !== undefined) {
      updates.max_file_size_bytes = payload.maxFileSizeBytes;
    }
    if (payload.allowedMimeTypes !== undefined) {
      updates.allowed_mime_types = payload.allowedMimeTypes;
    }
    if (payload.autoRunComparisons !== undefined) {
      updates.auto_run_comparisons = payload.autoRunComparisons;
    }
    if (payload.defaultTaskRequiresApproval !== undefined) {
      updates.default_task_requires_approval = payload.defaultTaskRequiresApproval;
    }
    if (payload.workingHoursPerDay !== undefined) {
      updates.working_hours_per_day = payload.workingHoursPerDay;
    }
    if (payload.timezone !== undefined) {
      updates.timezone = payload.timezone;
    }

    await settings.update(updates, { transaction });

    await AuditLog.create(
      {
        organization_id: organizationId,
        actor_user_id: auth.userId,
        action: 'ORGANIZATION_SETTINGS_UPDATED',
        resource_type: 'organization_settings',
        resource_id: settings.id,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
        metadata: { updatedFields: Object.keys(updates) },
      },
      { transaction }
    );

    return toSafeSettings(settings);
  });
}
