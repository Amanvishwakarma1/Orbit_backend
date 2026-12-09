import { Op } from '#sequelize';
import { AuditLog, Employee, TaskMilestone, User } from '../../database/models/index.js';
import { withTenantTransaction } from '../../database/rlsContext.js';
import { BadRequestError, ForbiddenError, NotFoundError } from '../../utils/AppError.js';
import {
  getAuthorizedTask,
  recalculateTaskProgress,
  toSafeMilestone,
  validateMilestoneWeightsSum,
} from '../tasks/tasks.service.js';

function assertCanModifyMilestoneStatus(task, tenant) {
  const isAssignee = tenant.employeeId && task.assigned_to === tenant.employeeId;
  const isManager = tenant.role === 'organization_owner' || tenant.permissions?.has('task:manage');
  if (!isAssignee && !isManager) {
    throw new ForbiddenError('Only the assigned employee or authorized manager can update milestones');
  }

  if (!['in_progress', 'blocked', 'revision_requested'].includes(task.status)) {
    throw new BadRequestError(
      `Milestones can only be completed or reopened when task is in_progress, blocked, or revision_requested (current: ${task.status})`,
      [],
      'INVALID_TASK_STATUS_FOR_MILESTONE'
    );
  }
}

export async function listMilestones(tenant, taskId) {
  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    await getAuthorizedTask(tenant.organizationId, taskId, tenant, transaction, false);
    const rows = await TaskMilestone.findAll({
      where: { organization_id: tenant.organizationId, task_id: taskId },
      include: [
        {
          model: Employee,
          as: 'completedBy',
          attributes: ['id', 'employee_code', 'designation'],
          include: [{ model: User, as: 'user', attributes: ['id', 'name', 'email'] }],
        },
      ],
      order: [['sequence', 'ASC']],
      transaction,
    });
    return rows.map(toSafeMilestone);
  });
}

export async function replaceMilestones(tenant, auth, taskId, milestonesInput, meta = {}) {
  validateMilestoneWeightsSum(milestonesInput);

  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    const task = await getAuthorizedTask(tenant.organizationId, taskId, tenant, transaction, false);
    if (['completed', 'cancelled'].includes(task.status)) {
      throw new BadRequestError(`Cannot modify milestones of a ${task.status} task`);
    }

    const existing = await TaskMilestone.findAll({
      where: { organization_id: tenant.organizationId, task_id: taskId },
      transaction,
    });
    const existingById = new Map(existing.map((m) => [m.id, m]));
    const retainedIds = new Set();

    for (let i = 0; i < milestonesInput.length; i += 1) {
      const item = milestonesInput[i];
      const sequence = item.sequence ?? i + 1;
      if (item.id && existingById.has(item.id)) {
        const row = existingById.get(item.id);
        await row.update(
          {
            title: item.title,
            description: item.description ?? null,
            weight: item.weight,
            sequence,
            due_date: item.dueDate ?? null,
          },
          { transaction }
        );
        retainedIds.add(item.id);
      } else {
        const created = await TaskMilestone.create(
          {
            organization_id: tenant.organizationId,
            task_id: taskId,
            title: item.title,
            description: item.description ?? null,
            weight: item.weight,
            sequence,
            status: 'pending',
            due_date: item.dueDate ?? null,
          },
          { transaction }
        );
        retainedIds.add(created.id);
      }
    }

    const toDelete = existing.filter((m) => !retainedIds.has(m.id)).map((m) => m.id);
    if (toDelete.length > 0) {
      await TaskMilestone.destroy({
        where: { organization_id: tenant.organizationId, id: { [Op.in]: toDelete } },
        transaction,
      });
    }

    const progress = await recalculateTaskProgress(tenant.organizationId, taskId, transaction);

    await AuditLog.create(
      {
        organization_id: tenant.organizationId,
        actor_user_id: auth.userId,
        action: 'TASK_MILESTONES_UPDATED',
        resource_type: 'task',
        resource_id: taskId,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
        metadata: { count: milestonesInput.length, progress },
      },
      { transaction }
    );

    const refreshed = await TaskMilestone.findAll({
      where: { organization_id: tenant.organizationId, task_id: taskId },
      order: [['sequence', 'ASC']],
      transaction,
    });

    return {
      progress,
      milestones: refreshed.map(toSafeMilestone),
    };
  });
}

export async function createMilestones(tenant, auth, taskId, body, meta = {}) {
  if (Array.isArray(body.milestones)) {
    return replaceMilestones(tenant, auth, taskId, body.milestones, meta);
  }

  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    const task = await getAuthorizedTask(tenant.organizationId, taskId, tenant, transaction, false);
    if (['completed', 'cancelled'].includes(task.status)) {
      throw new BadRequestError(`Cannot add milestones to a ${task.status} task`);
    }

    const existing = await TaskMilestone.findAll({
      where: { organization_id: tenant.organizationId, task_id: taskId },
      transaction,
    });
    const combined = [...existing.map((m) => ({ weight: m.weight })), { weight: body.weight }];
    validateMilestoneWeightsSum(combined);

    const created = await TaskMilestone.create(
      {
        organization_id: tenant.organizationId,
        task_id: taskId,
        title: body.title,
        description: body.description ?? null,
        weight: body.weight,
        sequence: body.sequence ?? existing.length + 1,
        status: 'pending',
        due_date: body.dueDate ?? null,
      },
      { transaction }
    );

    const progress = await recalculateTaskProgress(tenant.organizationId, taskId, transaction);

    await AuditLog.create(
      {
        organization_id: tenant.organizationId,
        actor_user_id: auth.userId,
        action: 'TASK_MILESTONE_CREATED',
        resource_type: 'task_milestone',
        resource_id: created.id,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
        metadata: { taskId, weight: created.weight },
      },
      { transaction }
    );

    return {
      progress,
      milestone: toSafeMilestone(created),
    };
  });
}

export async function updateMilestone(tenant, auth, taskId, milestoneId, payload, meta = {}) {
  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    const task = await getAuthorizedTask(tenant.organizationId, taskId, tenant, transaction, false);
    if (['completed', 'cancelled'].includes(task.status)) {
      throw new BadRequestError(`Cannot edit milestones of a ${task.status} task`);
    }

    const allMilestones = await TaskMilestone.findAll({
      where: { organization_id: tenant.organizationId, task_id: taskId },
      transaction,
    });
    const target = allMilestones.find((m) => m.id === milestoneId);
    if (!target) {
      throw new NotFoundError('Milestone not found');
    }

    if (payload.weight !== undefined) {
      const updatedSet = allMilestones.map((m) => ({
        weight: m.id === milestoneId ? payload.weight : m.weight,
      }));
      validateMilestoneWeightsSum(updatedSet);
    }

    const updates = {};
    if (payload.title !== undefined) updates.title = payload.title;
    if (payload.description !== undefined) updates.description = payload.description;
    if (payload.weight !== undefined) updates.weight = payload.weight;
    if (payload.sequence !== undefined) updates.sequence = payload.sequence;
    if (payload.dueDate !== undefined) updates.due_date = payload.dueDate;

    await target.update(updates, { transaction });
    const progress = await recalculateTaskProgress(tenant.organizationId, taskId, transaction);

    await AuditLog.create(
      {
        organization_id: tenant.organizationId,
        actor_user_id: auth.userId,
        action: 'TASK_MILESTONE_UPDATED',
        resource_type: 'task_milestone',
        resource_id: milestoneId,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
        metadata: { taskId, updatedFields: Object.keys(updates), progress },
      },
      { transaction }
    );

    return {
      progress,
      milestone: toSafeMilestone(target),
    };
  });
}

export async function completeMilestone(tenant, auth, taskId, milestoneId, meta = {}) {
  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    const task = await getAuthorizedTask(tenant.organizationId, taskId, tenant, transaction, false);
    assertCanModifyMilestoneStatus(task, tenant);

    const allMilestones = await TaskMilestone.findAll({
      where: { organization_id: tenant.organizationId, task_id: taskId },
      transaction,
    });
    validateMilestoneWeightsSum(allMilestones);

    const milestone = allMilestones.find((m) => m.id === milestoneId);
    if (!milestone) {
      throw new NotFoundError('Milestone not found');
    }

    await milestone.update(
      {
        status: 'completed',
        completed_at: new Date(),
        completed_by: tenant.employeeId || null,
      },
      { transaction }
    );

    // Recalculate progress strictly on backend; NEVER auto-approve when reaching 100%
    const progress = await recalculateTaskProgress(tenant.organizationId, taskId, transaction);

    await AuditLog.create(
      {
        organization_id: tenant.organizationId,
        actor_user_id: auth.userId,
        action: 'TASK_MILESTONE_COMPLETED',
        resource_type: 'task_milestone',
        resource_id: milestone.id,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
        metadata: { taskId, progress },
      },
      { transaction }
    );

    return {
      progress,
      taskStatus: task.status,
      milestone: toSafeMilestone(milestone),
    };
  });
}

export async function reopenMilestone(tenant, auth, taskId, milestoneId, meta = {}) {
  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    const task = await getAuthorizedTask(tenant.organizationId, taskId, tenant, transaction, false);
    assertCanModifyMilestoneStatus(task, tenant);

    const milestone = await TaskMilestone.findOne({
      where: { id: milestoneId, organization_id: tenant.organizationId, task_id: taskId },
      transaction,
    });
    if (!milestone) {
      throw new NotFoundError('Milestone not found');
    }

    await milestone.update(
      {
        status: 'pending',
        completed_at: null,
        completed_by: null,
      },
      { transaction }
    );

    const progress = await recalculateTaskProgress(tenant.organizationId, taskId, transaction);

    await AuditLog.create(
      {
        organization_id: tenant.organizationId,
        actor_user_id: auth.userId,
        action: 'TASK_MILESTONE_REOPENED',
        resource_type: 'task_milestone',
        resource_id: milestone.id,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
        metadata: { taskId, progress },
      },
      { transaction }
    );

    return {
      progress,
      taskStatus: task.status,
      milestone: toSafeMilestone(milestone),
    };
  });
}
