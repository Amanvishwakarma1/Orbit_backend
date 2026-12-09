import { Op, UniqueConstraintError } from '#sequelize';
import {
  AuditLog,
  Department,
  Employee,
  EmployeeRole,
  OrganizationMember,
  Role,
  User,
} from '../../database/models/index.js';
import { withTenantTransaction } from '../../database/rlsContext.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../utils/AppError.js';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination.js';
import { generateNextEmployeeCode } from '../roles/roles.service.js';

function toSafeEmployee(emp) {
  return {
    id: emp.id,
    organizationId: emp.organization_id,
    userId: emp.user_id,
    employeeCode: emp.employee_code,
    departmentId: emp.department_id,
    managerId: emp.manager_id,
    designation: emp.designation,
    employmentType: emp.employment_type,
    joiningDate: emp.joining_date,
    employmentStatus: emp.employment_status,
    user: emp.user
      ? {
          id: emp.user.id,
          name: emp.user.name,
          email: emp.user.email,
          status: emp.user.status,
        }
      : null,
    department: emp.department
      ? {
          id: emp.department.id,
          name: emp.department.name,
          status: emp.department.status,
        }
      : null,
    manager: emp.manager
      ? {
          id: emp.manager.id,
          employeeCode: emp.manager.employee_code,
          designation: emp.manager.designation,
          name: emp.manager.user?.name || null,
          email: emp.manager.user?.email || null,
        }
      : null,
    roles: (emp.roles || []).map((r) => ({
      id: r.id,
      name: r.name,
      slug: r.slug,
      isSystemDefault: r.is_system_default,
    })),
    createdAt: emp.created_at,
    updatedAt: emp.updated_at,
  };
}

const EMPLOYEE_INCLUDES = [
  { model: User, as: 'user', attributes: ['id', 'name', 'email', 'status'] },
  { model: Department, as: 'department', attributes: ['id', 'name', 'status'] },
  {
    model: Employee,
    as: 'manager',
    attributes: ['id', 'employee_code', 'designation'],
    include: [{ model: User, as: 'user', attributes: ['name', 'email'] }],
  },
  {
    model: Role,
    as: 'roles',
    attributes: ['id', 'name', 'slug', 'is_system_default'],
    through: { attributes: [] },
  },
];

async function assertNoManagerCycle(organizationId, employeeId, candidateManagerId, transaction) {
  if (!candidateManagerId) return;
  if (candidateManagerId === employeeId) {
    throw new BadRequestError(
      'An employee cannot report to themselves',
      [],
      'MANAGER_CYCLE_DETECTED'
    );
  }

  let cursorId = candidateManagerId;
  const visited = new Set([employeeId]);
  let depth = 0;

  while (cursorId && depth < 50) {
    if (visited.has(cursorId)) {
      throw new BadRequestError(
        'Circular reporting hierarchy detected',
        [],
        'MANAGER_CYCLE_DETECTED'
      );
    }
    visited.add(cursorId);

    const mgr = await Employee.findOne({
      where: { id: cursorId, organization_id: organizationId },
      attributes: ['id', 'manager_id'],
      transaction,
    });
    if (!mgr) {
      throw new BadRequestError('Reporting manager not found in this organization');
    }
    cursorId = mgr.manager_id;
    depth += 1;
  }
}

export async function listEmployees(organizationId, query = {}) {
  const { page, limit, offset } = parsePagination(query);

  return withTenantTransaction(organizationId, async (transaction) => {
    const where = { organization_id: organizationId };
    if (query.departmentId) where.department_id = query.departmentId;
    if (query.managerId) where.manager_id = query.managerId;
    if (query.employmentStatus) where.employment_status = query.employmentStatus;
    if (query.employmentType) where.employment_type = query.employmentType;

    if (query.search) {
      where[Op.or] = [
        { employee_code: { [Op.iLike]: `%${query.search}%` } },
        { designation: { [Op.iLike]: `%${query.search}%` } },
        { '$user.name$': { [Op.iLike]: `%${query.search}%` } },
        { '$user.email$': { [Op.iLike]: `%${query.search}%` } },
      ];
    }

    const { rows, count } = await Employee.findAndCountAll({
      where,
      include: [
        {
          model: User,
          as: 'user',
          attributes: ['id', 'name', 'email', 'status'],
          required: true,
        },
        { model: Department, as: 'department', attributes: ['id', 'name', 'status'] },
        {
          model: Employee,
          as: 'manager',
          attributes: ['id', 'employee_code', 'designation'],
          include: [{ model: User, as: 'user', attributes: ['name', 'email'] }],
        },
      ],
      subQuery: false,
      order: [['employee_code', 'ASC']],
      limit,
      offset,
      transaction,
    });

    const employeeIds = rows.map((r) => r.id);
    const rolesByEmployeeId = new Map();
    if (employeeIds.length > 0) {
      const empRoles = await EmployeeRole.findAll({
        where: { organization_id: organizationId, employee_id: { [Op.in]: employeeIds } },
        include: [{ model: Role, as: 'role', attributes: ['id', 'name', 'slug', 'is_system_default'] }],
        transaction,
      });
      for (const er of empRoles) {
        if (!er.role) continue;
        if (!rolesByEmployeeId.has(er.employee_id)) {
          rolesByEmployeeId.set(er.employee_id, []);
        }
        rolesByEmployeeId.get(er.employee_id).push(er.role);
      }
    }

    const items = rows.map((emp) => {
      emp.roles = rolesByEmployeeId.get(emp.id) || [];
      return toSafeEmployee(emp);
    });

    return {
      items,
      meta: buildPaginationMeta({ total: count, page, limit }),
    };
  });
}

export async function getEmployeeHierarchy(organizationId) {
  return withTenantTransaction(organizationId, async (transaction) => {
    const employees = await Employee.findAll({
      where: { organization_id: organizationId },
      include: EMPLOYEE_INCLUDES,
      order: [['employee_code', 'ASC']],
      transaction,
    });

    const nodesById = new Map();
    for (const emp of employees) {
      nodesById.set(emp.id, { ...toSafeEmployee(emp), directReports: [] });
    }

    const roots = [];
    for (const node of nodesById.values()) {
      if (node.managerId && nodesById.has(node.managerId)) {
        nodesById.get(node.managerId).directReports.push(node);
      } else {
        roots.push(node);
      }
    }

    return roots;
  });
}

export async function getMyEmployeeProfile(tenant, userId) {
  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    const emp = await Employee.findOne({
      where: { organization_id: tenant.organizationId, user_id: userId },
      include: EMPLOYEE_INCLUDES,
      transaction,
    });
    if (!emp) {
      throw new NotFoundError('Employee profile not found in this organization');
    }
    return {
      ...toSafeEmployee(emp),
      effectivePermissions: [...(tenant.permissions || [])],
    };
  });
}

export async function getEmployeeById(organizationId, employeeId) {
  return withTenantTransaction(organizationId, async (transaction) => {
    const emp = await Employee.findOne({
      where: { id: employeeId, organization_id: organizationId },
      include: EMPLOYEE_INCLUDES,
      transaction,
    });
    if (!emp) {
      throw new NotFoundError('Employee not found');
    }
    return toSafeEmployee(emp);
  });
}

export async function createEmployee(tenant, auth, payload, meta = {}) {
  try {
    return await withTenantTransaction(tenant.organizationId, async (transaction) => {
      const member = await OrganizationMember.findOne({
        where: {
          organization_id: tenant.organizationId,
          user_id: payload.userId,
          status: 'active',
        },
        transaction,
      });
      if (!member) {
        throw new BadRequestError('User must be an active member of this organization');
      }

      const existing = await Employee.findOne({
        where: { organization_id: tenant.organizationId, user_id: payload.userId },
        transaction,
      });
      if (existing) {
        throw new ConflictError('Employee record already exists for this user', 'EMPLOYEE_EXISTS');
      }

      if (payload.departmentId) {
        const dept = await Department.findOne({
          where: { id: payload.departmentId, organization_id: tenant.organizationId },
          transaction,
        });
        if (!dept) throw new BadRequestError('Department does not belong to this organization');
      }

      if (payload.managerId) {
        const mgr = await Employee.findOne({
          where: { id: payload.managerId, organization_id: tenant.organizationId },
          transaction,
        });
        if (!mgr) throw new BadRequestError('Manager does not belong to this organization');
      }

      const employeeCode =
        payload.employeeCode || (await generateNextEmployeeCode(tenant.organizationId, transaction));

      const emp = await Employee.create(
        {
          organization_id: tenant.organizationId,
          user_id: payload.userId,
          employee_code: employeeCode,
          department_id: payload.departmentId || null,
          manager_id: payload.managerId || null,
          designation: payload.designation || null,
          employment_type: payload.employmentType || 'full_time',
          joining_date: payload.joiningDate || null,
          employment_status: payload.employmentStatus || 'active',
        },
        { transaction }
      );

      if (payload.roleIds?.length) {
        const roles = await Role.findAll({
          where: { id: { [Op.in]: payload.roleIds }, organization_id: tenant.organizationId },
          transaction,
        });
        if (roles.length !== new Set(payload.roleIds).size) {
          throw new BadRequestError('One or more roles do not belong to this organization');
        }
        await EmployeeRole.bulkCreate(
          roles.map((r) => ({
            organization_id: tenant.organizationId,
            employee_id: emp.id,
            role_id: r.id,
            assigned_by: tenant.employeeId || null,
          })),
          { transaction }
        );
      } else {
        const defaultRole = await Role.findOne({
          where: { organization_id: tenant.organizationId, slug: member.role },
          transaction,
        });
        if (defaultRole) {
          await EmployeeRole.create(
            {
              organization_id: tenant.organizationId,
              employee_id: emp.id,
              role_id: defaultRole.id,
              assigned_by: tenant.employeeId || null,
            },
            { transaction }
          );
        }
      }

      await AuditLog.create(
        {
          organization_id: tenant.organizationId,
          actor_user_id: auth.userId,
          action: 'EMPLOYEE_CREATED',
          resource_type: 'employee',
          resource_id: emp.id,
          ip_address: meta.ip || null,
          user_agent: meta.userAgent || null,
          metadata: { employeeCode },
        },
        { transaction }
      );

      const full = await Employee.findByPk(emp.id, { include: EMPLOYEE_INCLUDES, transaction });
      return toSafeEmployee(full);
    });
  } catch (err) {
    if (err instanceof UniqueConstraintError) {
      throw new ConflictError('Employee code already exists in this organization', 'EMPLOYEE_CODE_EXISTS');
    }
    throw err;
  }
}

export async function updateEmployee(tenant, auth, employeeId, payload, meta = {}) {
  try {
    return await withTenantTransaction(tenant.organizationId, async (transaction) => {
      const emp = await Employee.findOne({
        where: { id: employeeId, organization_id: tenant.organizationId },
        transaction,
      });
      if (!emp) {
        throw new NotFoundError('Employee not found');
      }

      if (payload.departmentId) {
        const dept = await Department.findOne({
          where: { id: payload.departmentId, organization_id: tenant.organizationId },
          transaction,
        });
        if (!dept) {
          throw new BadRequestError('Department does not belong to this organization');
        }
      }

      if (payload.managerId !== undefined) {
        await assertNoManagerCycle(
          tenant.organizationId,
          employeeId,
          payload.managerId,
          transaction
        );
      }

      const updates = {};
      if (payload.employeeCode !== undefined) updates.employee_code = payload.employeeCode;
      if (payload.departmentId !== undefined) updates.department_id = payload.departmentId;
      if (payload.managerId !== undefined) updates.manager_id = payload.managerId;
      if (payload.designation !== undefined) updates.designation = payload.designation;
      if (payload.employmentType !== undefined) updates.employment_type = payload.employmentType;
      if (payload.joiningDate !== undefined) updates.joining_date = payload.joiningDate;
      if (payload.employmentStatus !== undefined) updates.employment_status = payload.employmentStatus;

      await emp.update(updates, { transaction });

      await AuditLog.create(
        {
          organization_id: tenant.organizationId,
          actor_user_id: auth.userId,
          action: 'EMPLOYEE_UPDATED',
          resource_type: 'employee',
          resource_id: emp.id,
          ip_address: meta.ip || null,
          user_agent: meta.userAgent || null,
          metadata: { updatedFields: Object.keys(updates) },
        },
        { transaction }
      );

      const full = await Employee.findByPk(emp.id, { include: EMPLOYEE_INCLUDES, transaction });
      return toSafeEmployee(full);
    });
  } catch (err) {
    if (err instanceof UniqueConstraintError) {
      throw new ConflictError('Employee code already exists in this organization', 'EMPLOYEE_CODE_EXISTS');
    }
    throw err;
  }
}

export async function assignEmployeeRoles(tenant, auth, employeeId, roleIds, meta = {}) {
  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    const emp = await Employee.findOne({
      where: { id: employeeId, organization_id: tenant.organizationId },
      include: [{ model: Role, as: 'roles', through: { attributes: [] } }],
      transaction,
    });
    if (!emp) {
      throw new NotFoundError('Employee not found');
    }

    const uniqueRoleIds = [...new Set(roleIds)];
    const targetRoles = await Role.findAll({
      where: { id: { [Op.in]: uniqueRoleIds }, organization_id: tenant.organizationId },
      transaction,
    });

    if (targetRoles.length !== uniqueRoleIds.length) {
      throw new BadRequestError('One or more roles do not belong to this organization');
    }

    const hadOwnerRole = (emp.roles || []).some((r) => r.slug === 'organization_owner');
    const willHaveOwnerRole = targetRoles.some((r) => r.slug === 'organization_owner');

    if (tenant.role !== 'organization_owner' && (hadOwnerRole !== willHaveOwnerRole)) {
      throw new ForbiddenError('Only an organization owner can assign or revoke the owner role');
    }

    if (hadOwnerRole && !willHaveOwnerRole) {
      const ownerRole = await Role.findOne({
        where: { organization_id: tenant.organizationId, slug: 'organization_owner' },
        transaction,
      });
      if (ownerRole) {
        const ownerAssignCount = await EmployeeRole.count({
          where: { organization_id: tenant.organizationId, role_id: ownerRole.id },
          transaction,
        });
        if (ownerAssignCount <= 1) {
          throw new BadRequestError(
            'Cannot remove the organization owner role from the last owner',
            [],
            'LAST_OWNER_PROTECTED'
          );
        }
      }
    }

    await EmployeeRole.destroy({
      where: { organization_id: tenant.organizationId, employee_id: emp.id },
      transaction,
    });

    await EmployeeRole.bulkCreate(
      targetRoles.map((r) => ({
        organization_id: tenant.organizationId,
        employee_id: emp.id,
        role_id: r.id,
        assigned_by: tenant.employeeId || null,
      })),
      { transaction }
    );

    await AuditLog.create(
      {
        organization_id: tenant.organizationId,
        actor_user_id: auth.userId,
        action: 'EMPLOYEE_ROLES_UPDATED',
        resource_type: 'employee',
        resource_id: emp.id,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
        metadata: { roleSlugs: targetRoles.map((r) => r.slug) },
      },
      { transaction }
    );

    const full = await Employee.findByPk(emp.id, { include: EMPLOYEE_INCLUDES, transaction });
    return toSafeEmployee(full);
  });
}

const MANAGEMENT_ROLE_SLUGS = new Set([
  'organization_owner',
  'organization_admin',
  'department_manager',
  'line_manager',
]);

function isManagerOnlyRoleSlugs(slugs = []) {
  if (slugs.includes('employee')) {
    return false;
  }
  return slugs.some((slug) => MANAGEMENT_ROLE_SLUGS.has(slug));
}

function collectHierarchyRelations(allEmployees, callerEmployeeId) {
  const managerByEmpId = new Map(allEmployees.map((e) => [e.id, e.manager_id]));
  const childrenByManager = new Map();

  for (const emp of allEmployees) {
    if (emp.manager_id) {
      if (!childrenByManager.has(emp.manager_id)) {
        childrenByManager.set(emp.manager_id, []);
      }
      childrenByManager.get(emp.manager_id).push(emp.id);
    }
  }

  const upwardManagers = new Set();
  let cursor = managerByEmpId.get(callerEmployeeId);
  const upwardVisited = new Set([callerEmployeeId]);
  while (cursor && !upwardVisited.has(cursor)) {
    upwardManagers.add(cursor);
    upwardVisited.add(cursor);
    cursor = managerByEmpId.get(cursor);
  }

  const subordinates = new Set();
  const queue = [callerEmployeeId];
  const downwardVisited = new Set([callerEmployeeId]);
  while (queue.length > 0) {
    const currentId = queue.shift();
    for (const childId of childrenByManager.get(currentId) || []) {
      if (!downwardVisited.has(childId)) {
        downwardVisited.add(childId);
        subordinates.add(childId);
        queue.push(childId);
      }
    }
  }

  return { upwardManagers, subordinates };
}

/**
 * Validates that the caller can assign/reassign a task to targetEmp.
 * Any manager/authorized user can assign tasks to any active employee in the organization.
 */
export async function assertCanAssignTaskToEmployee(tenant, targetEmp, _transaction) {
  if (!tenant.employeeId) {
    throw new ForbiddenError('An active employee profile is required to assign tasks');
  }
  if (!targetEmp || targetEmp.organization_id !== tenant.organizationId) {
    throw new BadRequestError('Assigned employee not found in this organization');
  }
  if (targetEmp.employment_status && targetEmp.employment_status !== 'active') {
    throw new BadRequestError('Tasks can only be assigned to active employees');
  }
}

export async function getAssignableEmployees(tenant) {
  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    const allActive = await Employee.findAll({
      where: {
        organization_id: tenant.organizationId,
        employment_status: 'active',
      },
      include: EMPLOYEE_INCLUDES,
      order: [[{ model: User, as: 'user' }, 'name', 'ASC']],
      transaction,
    });

    if (!tenant.employeeId) {
      return [];
    }

    return allActive.map(toSafeEmployee);
  });
}
