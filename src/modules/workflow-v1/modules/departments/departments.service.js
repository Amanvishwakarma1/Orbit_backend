import { Op, UniqueConstraintError } from '#sequelize';
import { AuditLog, Department, Employee, User } from '../../database/models/index.js';
import { withTenantTransaction } from '../../database/rlsContext.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/AppError.js';

function toSafeDepartment(dept) {
  return {
    id: dept.id,
    organizationId: dept.organization_id,
    name: dept.name,
    description: dept.description,
    parentDepartmentId: dept.parent_department_id,
    managerEmployeeId: dept.manager_employee_id,
    status: dept.status,
    manager: dept.managerEmployee
      ? {
          id: dept.managerEmployee.id,
          employeeCode: dept.managerEmployee.employee_code,
          designation: dept.managerEmployee.designation,
          name: dept.managerEmployee.user?.name || null,
          email: dept.managerEmployee.user?.email || null,
        }
      : null,
    createdAt: dept.created_at,
    updatedAt: dept.updated_at,
  };
}

function buildDepartmentTree(flatItems) {
  const byId = new Map();
  for (const item of flatItems) {
    byId.set(item.id, { ...item, children: [] });
  }

  const roots = [];
  for (const node of byId.values()) {
    if (node.parentDepartmentId && byId.has(node.parentDepartmentId)) {
      byId.get(node.parentDepartmentId).children.push(node);
    } else {
      roots.push(node);
    }
  }
  return roots;
}

async function assertNoDepartmentCycle(organizationId, departmentId, candidateParentId, transaction) {
  if (!candidateParentId) return;
  if (candidateParentId === departmentId) {
    throw new BadRequestError(
      'A department cannot be its own parent',
      [],
      'DEPARTMENT_CYCLE_DETECTED'
    );
  }

  let cursorId = candidateParentId;
  const visited = new Set([departmentId]);
  let depth = 0;

  while (cursorId && depth < 50) {
    if (visited.has(cursorId)) {
      throw new BadRequestError(
        'Circular department hierarchy detected',
        [],
        'DEPARTMENT_CYCLE_DETECTED'
      );
    }
    visited.add(cursorId);

    const parent = await Department.findOne({
      where: { id: cursorId, organization_id: organizationId },
      attributes: ['id', 'parent_department_id'],
      transaction,
    });
    if (!parent) {
      throw new BadRequestError('Parent department not found in this organization');
    }
    cursorId = parent.parent_department_id;
    depth += 1;
  }
}

export async function listDepartments(organizationId, query = {}) {
  return withTenantTransaction(organizationId, async (transaction) => {
    const where = { organization_id: organizationId };
    if (query.status) where.status = query.status;
    if (query.search) {
      where.name = { [Op.iLike]: `%${query.search}%` };
    }

    const rows = await Department.findAll({
      where,
      include: [
        {
          model: Employee,
          as: 'managerEmployee',
          attributes: ['id', 'employee_code', 'designation'],
          include: [{ model: User, as: 'user', attributes: ['name', 'email'] }],
        },
      ],
      order: [['name', 'ASC']],
      transaction,
    });

    const items = rows.map(toSafeDepartment);
    return query.tree ? buildDepartmentTree(items) : items;
  });
}

export async function getDepartmentById(organizationId, departmentId) {
  return withTenantTransaction(organizationId, async (transaction) => {
    const dept = await Department.findOne({
      where: { id: departmentId, organization_id: organizationId },
      include: [
        {
          model: Employee,
          as: 'managerEmployee',
          attributes: ['id', 'employee_code', 'designation'],
          include: [{ model: User, as: 'user', attributes: ['name', 'email'] }],
        },
      ],
      transaction,
    });
    if (!dept) {
      throw new NotFoundError('Department not found');
    }
    return toSafeDepartment(dept);
  });
}

export async function createDepartment(tenant, auth, payload, meta = {}) {
  try {
    return await withTenantTransaction(tenant.organizationId, async (transaction) => {
      if (payload.parentDepartmentId) {
        const parent = await Department.findOne({
          where: { id: payload.parentDepartmentId, organization_id: tenant.organizationId },
          transaction,
        });
        if (!parent) {
          throw new BadRequestError('Parent department does not belong to this organization');
        }
      }

      if (payload.managerEmployeeId) {
        const manager = await Employee.findOne({
          where: { id: payload.managerEmployeeId, organization_id: tenant.organizationId },
          transaction,
        });
        if (!manager) {
          throw new BadRequestError('Department manager does not belong to this organization');
        }
      }

      const dept = await Department.create(
        {
          organization_id: tenant.organizationId,
          name: payload.name,
          description: payload.description || null,
          parent_department_id: payload.parentDepartmentId || null,
          manager_employee_id: payload.managerEmployeeId || null,
          status: payload.status || 'active',
        },
        { transaction }
      );

      await AuditLog.create(
        {
          organization_id: tenant.organizationId,
          actor_user_id: auth.userId,
          action: 'DEPARTMENT_CREATED',
          resource_type: 'department',
          resource_id: dept.id,
          ip_address: meta.ip || null,
          user_agent: meta.userAgent || null,
          metadata: { name: dept.name, parentDepartmentId: dept.parent_department_id },
        },
        { transaction }
      );

      const full = await Department.findByPk(dept.id, {
        include: [
          {
            model: Employee,
            as: 'managerEmployee',
            attributes: ['id', 'employee_code', 'designation'],
            include: [{ model: User, as: 'user', attributes: ['name', 'email'] }],
          },
        ],
        transaction,
      });
      return toSafeDepartment(full);
    });
  } catch (err) {
    if (err instanceof UniqueConstraintError) {
      throw new ConflictError('A department with this name already exists', 'DEPARTMENT_NAME_EXISTS');
    }
    throw err;
  }
}

export async function updateDepartment(tenant, auth, departmentId, payload, meta = {}) {
  try {
    return await withTenantTransaction(tenant.organizationId, async (transaction) => {
      const dept = await Department.findOne({
        where: { id: departmentId, organization_id: tenant.organizationId },
        transaction,
      });
      if (!dept) {
        throw new NotFoundError('Department not found');
      }

      if (payload.parentDepartmentId !== undefined) {
        await assertNoDepartmentCycle(
          tenant.organizationId,
          departmentId,
          payload.parentDepartmentId,
          transaction
        );
      }

      if (payload.managerEmployeeId) {
        const manager = await Employee.findOne({
          where: { id: payload.managerEmployeeId, organization_id: tenant.organizationId },
          transaction,
        });
        if (!manager) {
          throw new BadRequestError('Department manager does not belong to this organization');
        }
      }

      const updates = {};
      if (payload.name !== undefined) updates.name = payload.name;
      if (payload.description !== undefined) updates.description = payload.description;
      if (payload.parentDepartmentId !== undefined) updates.parent_department_id = payload.parentDepartmentId;
      if (payload.managerEmployeeId !== undefined) updates.manager_employee_id = payload.managerEmployeeId;
      if (payload.status !== undefined) updates.status = payload.status;

      await dept.update(updates, { transaction });

      await AuditLog.create(
        {
          organization_id: tenant.organizationId,
          actor_user_id: auth.userId,
          action: 'DEPARTMENT_UPDATED',
          resource_type: 'department',
          resource_id: dept.id,
          ip_address: meta.ip || null,
          user_agent: meta.userAgent || null,
          metadata: { updatedFields: Object.keys(updates) },
        },
        { transaction }
      );

      const full = await Department.findByPk(dept.id, {
        include: [
          {
            model: Employee,
            as: 'managerEmployee',
            attributes: ['id', 'employee_code', 'designation'],
            include: [{ model: User, as: 'user', attributes: ['name', 'email'] }],
          },
        ],
        transaction,
      });
      return toSafeDepartment(full);
    });
  } catch (err) {
    if (err instanceof UniqueConstraintError) {
      throw new ConflictError('A department with this name already exists', 'DEPARTMENT_NAME_EXISTS');
    }
    throw err;
  }
}

export async function deleteOrDeactivateDepartment(tenant, auth, departmentId, { hard = false } = {}, meta = {}) {
  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    const dept = await Department.findOne({
      where: { id: departmentId, organization_id: tenant.organizationId },
      transaction,
    });
    if (!dept) {
      throw new NotFoundError('Department not found');
    }

    if (hard) {
      const childCount = await Department.count({
        where: { organization_id: tenant.organizationId, parent_department_id: departmentId },
        transaction,
      });
      const empCount = await Employee.count({
        where: { organization_id: tenant.organizationId, department_id: departmentId },
        transaction,
      });
      if (childCount > 0 || empCount > 0) {
        throw new BadRequestError(
          'Cannot hard-delete department with active sub-departments or employees; deactivate instead.',
          [],
          'DEPARTMENT_IN_USE'
        );
      }
      await dept.destroy({ transaction });
    } else {
      await dept.update({ status: 'inactive' }, { transaction });
    }

    await AuditLog.create(
      {
        organization_id: tenant.organizationId,
        actor_user_id: auth.userId,
        action: hard ? 'DEPARTMENT_DELETED' : 'DEPARTMENT_DEACTIVATED',
        resource_type: 'department',
        resource_id: departmentId,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
      },
      { transaction }
    );

    return { id: departmentId, deleted: hard, status: hard ? 'deleted' : 'inactive' };
  });
}
