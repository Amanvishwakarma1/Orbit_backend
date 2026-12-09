import { Op } from '#sequelize';
import {
  AuditLog,
  Employee,
  EmployeeRole,
  Permission,
  Role,
  RolePermission,
} from '../../database/models/index.js';
import { withTenantTransaction } from '../../database/rlsContext.js';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../utils/AppError.js';
import { slugify } from '../../utils/crypto.js';
import { DEFAULT_ROLE_DEFINITIONS, PERMISSIONS_CATALOG } from './roles.constants.js';

export async function ensurePermissionsCatalog(transaction) {
  const existing = await Permission.findAll({ transaction });
  const existingByCode = new Map(existing.map((p) => [p.code, p]));

  const missing = PERMISSIONS_CATALOG.filter((p) => !existingByCode.has(p.code));
  if (missing.length > 0) {
    const inserted = await Permission.bulkCreate(missing, {
      ignoreDuplicates: true,
      returning: true,
      transaction,
    });
    for (const row of inserted) {
      existingByCode.set(row.code, row);
    }
    const refreshed = await Permission.findAll({ transaction });
    return new Map(refreshed.map((p) => [p.code, p]));
  }

  return existingByCode;
}

export async function provisionDefaultRolesForOrganization(organizationId, transaction) {
  const permsByCode = await ensurePermissionsCatalog(transaction);
  const existingRoles = await Role.findAll({
    where: { organization_id: organizationId },
    transaction,
  });
  const rolesBySlug = new Map(existingRoles.map((r) => [r.slug, r]));

  for (const def of DEFAULT_ROLE_DEFINITIONS) {
    let role = rolesBySlug.get(def.slug);
    if (!role) {
      role = await Role.create(
        {
          organization_id: organizationId,
          name: def.name,
          slug: def.slug,
          description: def.description,
          is_system_default: true,
        },
        { transaction }
      );
      rolesBySlug.set(def.slug, role);

      const rpRows = def.permissionCodes
        .map((code) => permsByCode.get(code))
        .filter(Boolean)
        .map((perm) => ({
          organization_id: organizationId,
          role_id: role.id,
          permission_id: perm.id,
        }));

      if (rpRows.length > 0) {
        await RolePermission.bulkCreate(rpRows, { ignoreDuplicates: true, transaction });
      }
    }
  }

  return rolesBySlug;
}

export async function generateNextEmployeeCode(organizationId, transaction) {
  const count = await Employee.count({
    where: { organization_id: organizationId },
    transaction,
  });

  let seq = count + 1;
  while (seq < count + 100) {
    const candidate = `EMP-${String(seq).padStart(4, '0')}`;
    const exists = await Employee.findOne({
      where: { organization_id: organizationId, employee_code: candidate },
      attributes: ['id'],
      transaction,
    });
    if (!exists) return candidate;
    seq += 1;
  }

  return `EMP-${Date.now()}`;
}

export async function provisionEmployeeForMember(
  {
    organizationId,
    userId,
    roleSlug = 'employee',
    designation = null,
    departmentId = null,
    managerId = null,
    employeeCode = null,
    assignedByEmployeeId = null,
  },
  transaction
) {
  const rolesBySlug = await provisionDefaultRolesForOrganization(organizationId, transaction);

  let employee = await Employee.findOne({
    where: { organization_id: organizationId, user_id: userId },
    transaction,
  });

  if (!employee) {
    const code = employeeCode || (await generateNextEmployeeCode(organizationId, transaction));
    employee = await Employee.create(
      {
        organization_id: organizationId,
        user_id: userId,
        employee_code: code,
        department_id: departmentId || null,
        manager_id: managerId || null,
        designation: designation || null,
        employment_type: 'full_time',
        joining_date: new Date().toISOString().slice(0, 10),
        employment_status: 'active',
      },
      { transaction }
    );
  } else if (employee.employment_status !== 'active') {
    await employee.update(
      {
        employment_status: 'active',
        ...(departmentId ? { department_id: departmentId } : {}),
        ...(managerId ? { manager_id: managerId } : {}),
        ...(designation ? { designation } : {}),
      },
      { transaction }
    );
  }

  const targetRole = rolesBySlug.get(roleSlug) || rolesBySlug.get('employee');
  if (targetRole) {
    await EmployeeRole.findOrCreate({
      where: {
        organization_id: organizationId,
        employee_id: employee.id,
        role_id: targetRole.id,
      },
      defaults: {
        organization_id: organizationId,
        employee_id: employee.id,
        role_id: targetRole.id,
        assigned_by: assignedByEmployeeId || null,
      },
      transaction,
    });
  }

  return employee;
}

export async function listPermissionCatalog() {
  const rows = await Permission.findAll({
    order: [
      ['resource', 'ASC'],
      ['action', 'ASC'],
    ],
  });
  return rows.map((p) => ({
    id: p.id,
    code: p.code,
    resource: p.resource,
    action: p.action,
    description: p.description,
  }));
}

function toSafeRole(role) {
  return {
    id: role.id,
    organizationId: role.organization_id,
    name: role.name,
    slug: role.slug,
    description: role.description,
    isSystemDefault: role.is_system_default,
    permissions: (role.permissions || []).map((p) => p.code),
    createdAt: role.created_at,
    updatedAt: role.updated_at,
  };
}

export async function listRoles(organizationId) {
  return withTenantTransaction(organizationId, async (transaction) => {
    const roles = await Role.findAll({
      where: { organization_id: organizationId },
      include: [
        {
          model: Permission,
          as: 'permissions',
          attributes: ['id', 'code', 'resource', 'action'],
          through: { attributes: [] },
        },
      ],
      order: [
        ['is_system_default', 'DESC'],
        ['name', 'ASC'],
      ],
      transaction,
    });

    const roleCounts = await EmployeeRole.findAll({
      where: { organization_id: organizationId },
      attributes: ['role_id'],
      transaction,
    });
    const countMap = new Map();
    for (const row of roleCounts) {
      countMap.set(row.role_id, (countMap.get(row.role_id) || 0) + 1);
    }

    return roles.map((r) => ({
      ...toSafeRole(r),
      employeeCount: countMap.get(r.id) || 0,
    }));
  });
}

export async function getRoleById(organizationId, roleId) {
  return withTenantTransaction(organizationId, async (transaction) => {
    const role = await Role.findOne({
      where: { id: roleId, organization_id: organizationId },
      include: [
        {
          model: Permission,
          as: 'permissions',
          attributes: ['id', 'code', 'resource', 'action'],
          through: { attributes: [] },
        },
      ],
      transaction,
    });
    if (!role) {
      throw new NotFoundError('Role not found');
    }
    return toSafeRole(role);
  });
}

export async function createRole(tenant, auth, payload, meta = {}) {
  const roleSlug = payload.slug || slugify(payload.name).replace(/-/g, '_');
  if (!roleSlug) {
    throw new BadRequestError('Valid role name or slug is required');
  }

  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    const existing = await Role.findOne({
      where: { organization_id: tenant.organizationId, slug: roleSlug },
      transaction,
    });
    if (existing) {
      throw new ConflictError('A role with this slug already exists', 'ROLE_SLUG_EXISTS');
    }

    const perms = await Permission.findAll({
      where: { code: { [Op.in]: payload.permissionCodes } },
      transaction,
    });
    if (perms.length !== new Set(payload.permissionCodes).size) {
      throw new BadRequestError('One or more permission codes are invalid', [], 'INVALID_PERMISSIONS');
    }

    const role = await Role.create(
      {
        organization_id: tenant.organizationId,
        name: payload.name,
        slug: roleSlug,
        description: payload.description || null,
        is_system_default: false,
      },
      { transaction }
    );

    if (perms.length > 0) {
      await RolePermission.bulkCreate(
        perms.map((p) => ({
          organization_id: tenant.organizationId,
          role_id: role.id,
          permission_id: p.id,
        })),
        { transaction }
      );
    }

    await AuditLog.create(
      {
        organization_id: tenant.organizationId,
        actor_user_id: auth.userId,
        action: 'ROLE_CREATED',
        resource_type: 'role',
        resource_id: role.id,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
        metadata: { slug: roleSlug, permissionCodes: payload.permissionCodes },
      },
      { transaction }
    );

    const fullRole = await Role.findByPk(role.id, {
      include: [{ model: Permission, as: 'permissions', through: { attributes: [] } }],
      transaction,
    });
    return toSafeRole(fullRole);
  });
}

export async function updateRole(tenant, auth, roleId, payload, meta = {}) {
  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    const role = await Role.findOne({
      where: { id: roleId, organization_id: tenant.organizationId },
      transaction,
    });
    if (!role) {
      throw new NotFoundError('Role not found');
    }

    if (role.slug === 'organization_owner' && payload.permissionCodes) {
      throw new ForbiddenError('Organization Owner permissions cannot be restricted');
    }

    const updates = {};
    if (payload.name !== undefined) updates.name = payload.name;
    if (payload.description !== undefined) updates.description = payload.description;
    if (Object.keys(updates).length > 0) {
      await role.update(updates, { transaction });
    }

    if (payload.permissionCodes !== undefined) {
      const perms = await Permission.findAll({
        where: { code: { [Op.in]: payload.permissionCodes } },
        transaction,
      });
      if (perms.length !== new Set(payload.permissionCodes).size) {
        throw new BadRequestError('One or more permission codes are invalid', [], 'INVALID_PERMISSIONS');
      }

      await RolePermission.destroy({
        where: { organization_id: tenant.organizationId, role_id: role.id },
        transaction,
      });

      if (perms.length > 0) {
        await RolePermission.bulkCreate(
          perms.map((p) => ({
            organization_id: tenant.organizationId,
            role_id: role.id,
            permission_id: p.id,
          })),
          { transaction }
        );
      }
    }

    await AuditLog.create(
      {
        organization_id: tenant.organizationId,
        actor_user_id: auth.userId,
        action: 'ROLE_UPDATED',
        resource_type: 'role',
        resource_id: role.id,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
        metadata: { updatedFields: Object.keys(payload) },
      },
      { transaction }
    );

    const refreshed = await Role.findByPk(role.id, {
      include: [{ model: Permission, as: 'permissions', through: { attributes: [] } }],
      transaction,
    });
    return toSafeRole(refreshed);
  });
}

export async function deleteRole(tenant, auth, roleId, meta = {}) {
  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    const role = await Role.findOne({
      where: { id: roleId, organization_id: tenant.organizationId },
      transaction,
    });
    if (!role) {
      throw new NotFoundError('Role not found');
    }
    if (role.is_system_default) {
      throw new BadRequestError('System default roles cannot be deleted', [], 'SYSTEM_ROLE_PROTECTED');
    }

    await role.destroy({ transaction });

    await AuditLog.create(
      {
        organization_id: tenant.organizationId,
        actor_user_id: auth.userId,
        action: 'ROLE_DELETED',
        resource_type: 'role',
        resource_id: roleId,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
        metadata: { slug: role.slug },
      },
      { transaction }
    );

    return { deleted: true, id: roleId };
  });
}
