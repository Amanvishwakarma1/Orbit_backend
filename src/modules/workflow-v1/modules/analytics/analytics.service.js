import { Op } from '#sequelize';
import {
  AuditLog,
  Department,
  Employee,
  FileComparison,
  FileVersion,
  RequirementRecipient,
  Task,
  TaskApproval,
  TaskMilestone,
  TaskRequirement,
  TaskTimeEntry,
  TaskWaitingPeriod,
  User,
} from '../../database/models/index.js';
import { withTenantTransaction } from '../../database/rlsContext.js';
import { ForbiddenError } from '../../utils/AppError.js';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination.js';
import { computeUnionIntervalMinutes } from '../time-tracking/timeTracking.service.js';

function buildDateRangeFilter(from, to, column = 'created_at') {
  if (!from && !to) return {};
  const range = {};
  if (from) range[Op.gte] = new Date(from);
  if (to) range[Op.lte] = new Date(to);
  return { [column]: range };
}

export async function getManagerAnalytics(tenant, query = {}) {
  if (tenant.role !== 'organization_owner' && !tenant.permissions?.has('report:manager')) {
    throw new ForbiddenError('You do not have permission to access manager analytics');
  }

  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    const taskWhere = {
      organization_id: tenant.organizationId,
      ...buildDateRangeFilter(query.from, query.to, 'created_at'),
    };
    if (query.departmentId) {
      taskWhere.department_id = query.departmentId;
    }

    const tasks = await Task.findAll({ where: taskWhere, transaction });
    const departments = await Department.findAll({
      where: { organization_id: tenant.organizationId },
      attributes: ['id', 'name', 'status'],
      transaction,
    });
    const employees = await Employee.findAll({
      where: {
        organization_id: tenant.organizationId,
        employment_status: 'active',
      },
      include: [
        { model: User, as: 'user', attributes: ['id', 'name', 'email'] },
        { model: Department, as: 'department', attributes: ['id', 'name'] },
      ],
      transaction,
    });

    const taskIds = tasks.map((t) => t.id);
    const safeTaskIds = taskIds.length ? taskIds : ['00000000-0000-0000-0000-000000000000'];

    const approvals = await TaskApproval.findAll({
      where: { organization_id: tenant.organizationId, task_id: safeTaskIds },
      transaction,
    });
    const requirements = await TaskRequirement.findAll({
      where: { organization_id: tenant.organizationId, task_id: safeTaskIds },
      transaction,
    });
    const waitingPeriods = await TaskWaitingPeriod.findAll({
      where: { organization_id: tenant.organizationId, task_id: safeTaskIds },
      transaction,
    });
    const timeEntries = await TaskTimeEntry.findAll({
      where: { organization_id: tenant.organizationId, task_id: safeTaskIds },
      transaction,
    });
    const comparisons = await FileComparison.findAll({
      where: { organization_id: tenant.organizationId, task_id: safeTaskIds },
      transaction,
    });

    const now = new Date();
    const byStatus = {};
    const byPriority = {};
    let completedTasks = 0;
    let overdueTasks = 0;
    let blockedTasks = 0;
    let cancelledTasks = 0;
    let totalEstimatedMinutes = 0;
    let tasksWithEstimate = 0;

    const openWaitingTaskIds = new Set(
      waitingPeriods.filter((w) => !w.ended_at).map((w) => w.task_id)
    );

    for (const t of tasks) {
      byStatus[t.status] = (byStatus[t.status] || 0) + 1;
      byPriority[t.priority] = (byPriority[t.priority] || 0) + 1;

      if (t.status === 'completed') completedTasks += 1;
      if (t.status === 'cancelled') cancelledTasks += 1;
      if (t.status === 'blocked' || openWaitingTaskIds.has(t.id)) blockedTasks += 1;
      if (
        t.due_date &&
        new Date(t.due_date) < now &&
        !['completed', 'cancelled'].includes(t.status)
      ) {
        overdueTasks += 1;
      }
      if (t.estimated_minutes != null) {
        totalEstimatedMinutes += Number(t.estimated_minutes);
        tasksWithEstimate += 1;
      }
    }

    const totalTasks = tasks.length;
    const activeTasks = totalTasks - completedTasks - cancelledTasks;
    const denominator = Math.max(totalTasks - cancelledTasks, 1);
    const completionRatePercent = totalTasks
      ? Math.round((completedTasks / denominator) * 100)
      : 0;

    const waitingByTaskId = new Map();
    for (const wp of waitingPeriods) {
      if (!waitingByTaskId.has(wp.task_id)) waitingByTaskId.set(wp.task_id, []);
      waitingByTaskId.get(wp.task_id).push(wp);
    }

    let totalWaitingMinutes = 0;
    for (const [, periods] of waitingByTaskId) {
      totalWaitingMinutes += computeUnionIntervalMinutes(periods, now);
    }

    const getEffectiveEntryMinutes = (e) =>
      e.status === 'running'
        ? Math.max(0, Math.floor((now.getTime() - new Date(e.started_at).getTime()) / 60000))
        : Number(e.duration_minutes || 0);

    let totalLoggedMinutes = 0;
    const loggedMinutesByEmp = new Map();
    for (const e of timeEntries) {
      const mins = getEffectiveEntryMinutes(e);
      totalLoggedMinutes += mins;
      loggedMinutesByEmp.set(e.employee_id, (loggedMinutesByEmp.get(e.employee_id) || 0) + mins);
    }

    const revisionRequestsCount = approvals.filter(
      (a) => a.status === 'revision_requested'
    ).length;

    const revisionsByTask = new Map();
    for (const a of approvals) {
      if (a.status === 'revision_requested') {
        revisionsByTask.set(a.task_id, (revisionsByTask.get(a.task_id) || 0) + 1);
      }
    }

    const workloadByEmployee = employees.map((emp) => {
      const empTasks = tasks.filter((t) => t.assigned_to === emp.id);
      const empCompleted = empTasks.filter((t) => t.status === 'completed').length;
      const empOverdue = empTasks.filter(
        (t) =>
          t.due_date &&
          new Date(t.due_date) < now &&
          !['completed', 'cancelled'].includes(t.status)
      ).length;
      const empActive = empTasks.filter(
        (t) => !['completed', 'cancelled'].includes(t.status)
      ).length;
      const empEst = empTasks.reduce((s, t) => s + Number(t.estimated_minutes || 0), 0);
      const empRevisions = empTasks.reduce(
        (s, t) => s + (revisionsByTask.get(t.id) || 0),
        0
      );

      return {
        employeeId: emp.id,
        employeeCode: emp.employee_code,
        name: emp.user?.name || 'Employee',
        designation: emp.designation,
        departmentName: emp.department?.name || null,
        assignedTotalCount: empTasks.length,
        assignedActiveCount: empActive,
        completedCount: empCompleted,
        overdueCount: empOverdue,
        estimatedMinutes: empEst,
        loggedMinutes: loggedMinutesByEmp.get(emp.id) || 0,
        revisionRequestsCount: empRevisions,
      };
    });

    const taskDeptById = new Map(tasks.map((t) => [t.id, t.department_id]));
    const departmentBottlenecks = departments.map((dept) => {
      const deptTasks = tasks.filter((t) => t.department_id === dept.id);
      const deptTaskIds = new Set(deptTasks.map((t) => t.id));
      const deptBlocked = deptTasks.filter(
        (t) => t.status === 'blocked' || openWaitingTaskIds.has(t.id)
      ).length;
      const deptReqs = requirements.filter(
        (r) => r.target_department_id === dept.id || deptTaskIds.has(r.task_id)
      );
      const openReqs = deptReqs.filter(
        (r) => !['fulfilled', 'rejected', 'cancelled'].includes(r.status)
      ).length;
      const fulfilledReqs = deptReqs.filter((r) => r.status === 'fulfilled' && r.fulfilled_at);

      let avgTurnaround = null;
      if (fulfilledReqs.length > 0) {
        const sumMins = fulfilledReqs.reduce((sum, r) => {
          return (
            sum +
            Math.max(
              0,
              Math.round(
                (new Date(r.fulfilled_at).getTime() - new Date(r.created_at).getTime()) / 60000
              )
            )
          );
        }, 0);
        avgTurnaround = Math.round(sumMins / fulfilledReqs.length);
      }

      const deptWaitMins = deptTasks.reduce(
        (sum, t) => sum + computeUnionIntervalMinutes(waitingByTaskId.get(t.id) || [], now),
        0
      );

      return {
        departmentId: dept.id,
        departmentName: dept.name,
        totalTasks: deptTasks.length,
        blockedTasks: deptBlocked,
        openRequirementsCount: openReqs,
        fulfilledRequirementsCount: fulfilledReqs.length,
        avgRequirementTurnaroundMinutes: avgTurnaround,
        totalWaitingMinutes: deptWaitMins,
      };
    });

    const requirementsTargetingDepts = departments
      .map((dept) => {
        const targeted = requirements.filter((r) => r.target_department_id === dept.id);
        return {
          departmentId: dept.id,
          departmentName: dept.name,
          incomingRequests: targeted.length,
          pendingIncoming: targeted.filter(
            (r) => !['fulfilled', 'rejected', 'cancelled'].includes(r.status)
          ).length,
          sourceTaskDepartments: [
            ...new Set(targeted.map((r) => taskDeptById.get(r.task_id)).filter(Boolean)),
          ],
        };
      })
      .filter((d) => d.incomingRequests > 0);

    const completedComparisons = comparisons.filter((c) => c.status === 'completed');
    const failedComparisons = comparisons.filter((c) => c.status === 'failed');
    const totalComparisonChanges = completedComparisons.reduce(
      (sum, c) =>
        sum + Number(c.added_count || 0) + Number(c.removed_count || 0) + Number(c.modified_count || 0),
      0
    );

    return {
      kpis: {
        totalTasks,
        activeTasks,
        completedTasks,
        overdueTasks,
        blockedTasks,
        cancelledTasks,
        completionRatePercent,
        revisionRequestsCount,
        totalEstimatedMinutes,
        avgEstimatedMinutes: tasksWithEstimate ? Math.round(totalEstimatedMinutes / tasksWithEstimate) : 0,
        totalLoggedMinutes,
        avgActualLoggedMinutes: totalTasks ? Math.round(totalLoggedMinutes / totalTasks) : 0,
        totalWaitingMinutes,
      },
      distributions: {
        byStatus,
        byPriority,
      },
      workloadByEmployee,
      departmentBottlenecks,
      dependencyHeatmap: requirementsTargetingDepts,
      comparisonMetrics: {
        totalComparisons: comparisons.length,
        completedComparisons: completedComparisons.length,
        failedComparisons: failedComparisons.length,
        avgChangesPerComparison: completedComparisons.length
          ? Math.round(totalComparisonChanges / completedComparisons.length)
          : 0,
      },
    };
  });
}

export async function getEmployeeProductivityAnalytics(tenant, query = {}) {
  const canViewOthers =
    tenant.role === 'organization_owner' || tenant.permissions?.has('report:manager');
  const canReadOwn = canViewOthers || tenant.permissions?.has('report:employee');

  if (!canReadOwn) {
    throw new ForbiddenError('You do not have permission to view productivity analytics');
  }

  const targetEmployeeId = query.employeeId || tenant.employeeId;
  if (query.employeeId && query.employeeId !== tenant.employeeId && !canViewOthers) {
    throw new ForbiddenError('Only managers can inspect another employee productivity report');
  }

  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    const taskWhere = {
      organization_id: tenant.organizationId,
      assigned_to: targetEmployeeId,
      ...buildDateRangeFilter(query.from, query.to, 'created_at'),
    };
    const timeWhere = {
      organization_id: tenant.organizationId,
      employee_id: targetEmployeeId,
      ...buildDateRangeFilter(query.from, query.to, 'started_at'),
    };

    const tasks = await Task.findAll({
      where: taskWhere,
      order: [['updated_at', 'DESC']],
      transaction,
    });
    const timeEntries = await TaskTimeEntry.findAll({ where: timeWhere, transaction });
    const raisedReqs = await TaskRequirement.findAll({
      where: { organization_id: tenant.organizationId, requested_by: targetEmployeeId },
      transaction,
    });
    const recipientRows = await RequirementRecipient.findAll({
      where: { organization_id: tenant.organizationId, recipient_employee_id: targetEmployeeId },
      transaction,
    });
    const uploadedVersions = await FileVersion.findAll({
      where: { organization_id: tenant.organizationId, uploaded_by: targetEmployeeId },
      attributes: ['id'],
      transaction,
    });

    const taskIds = tasks.map((t) => t.id);
    const safeTaskIds = taskIds.length ? taskIds : ['00000000-0000-0000-0000-000000000000'];

    const milestones = await TaskMilestone.findAll({
      where: { organization_id: tenant.organizationId, task_id: safeTaskIds },
      transaction,
    });
    const approvals = await TaskApproval.findAll({
      where: { organization_id: tenant.organizationId, task_id: safeTaskIds },
      transaction,
    });
    const comparisons = await FileComparison.findAll({
      where: { organization_id: tenant.organizationId, task_id: safeTaskIds },
      transaction,
    });

    const now = new Date();
    const completedCount = tasks.filter((t) => t.status === 'completed').length;
    const inProgressCount = tasks.filter((t) => t.status === 'in_progress').length;
    const reviewQueueCount = tasks.filter((t) =>
      ['submitted', 'under_review'].includes(t.status)
    ).length;
    const overdueCount = tasks.filter(
      (t) =>
        t.due_date &&
        new Date(t.due_date) < now &&
        !['completed', 'cancelled'].includes(t.status)
    ).length;
    const avgProgressPercent = tasks.length
      ? Math.round(tasks.reduce((s, t) => s + Number(t.progress || 0), 0) / tasks.length)
      : 0;
    const estimatedMinutesAssigned = tasks.reduce(
      (s, t) => s + Number(t.estimated_minutes || 0),
      0
    );

    let loggedMinutes = 0;
    let billableMinutes = 0;
    for (const e of timeEntries) {
      const mins =
        e.status === 'running'
          ? Math.max(0, Math.floor((now.getTime() - new Date(e.started_at).getTime()) / 60000))
          : Number(e.duration_minutes || 0);
      loggedMinutes += mins;
      if (e.is_billable) billableMinutes += mins;
    }

    return {
      employeeId: targetEmployeeId,
      summary: {
        assignedTotal: tasks.length,
        inProgressCount,
        reviewQueueCount,
        completedCount,
        overdueCount,
        avgProgressPercent,
        estimatedMinutesAssigned,
        loggedMinutes,
        billableMinutes,
        milestonesTotalCount: milestones.length,
        milestonesCompletedCount: milestones.filter((m) => m.status === 'completed').length,
        requirementsRaisedCount: raisedReqs.length,
        requirementsAssignedToMePendingCount: recipientRows.filter(
          (r) => !['fulfilled', 'rejected', 'cancelled'].includes(r.status)
        ).length,
        requirementsFulfilledByMeCount: recipientRows.filter((r) => r.status === 'fulfilled').length,
        uploadedVersionsCount: uploadedVersions.length,
        comparisonsCount: comparisons.length,
        revisionFeedbackCount: approvals.filter((a) => a.status === 'revision_requested').length,
      },
      recentTasks: tasks.slice(0, 8).map((t) => ({
        id: t.id,
        taskNumber: t.task_number,
        title: t.title,
        status: t.status,
        priority: t.priority,
        progress: t.progress,
        dueDate: t.due_date,
      })),
    };
  });
}

export async function listOrganizationAuditLogs(tenant, query = {}) {
  if (tenant.role !== 'organization_owner' && !tenant.permissions?.has('audit:read')) {
    throw new ForbiddenError('You do not have permission to inspect organization audit logs');
  }

  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    const { page, limit, offset } = parsePagination(query);
    const where = {
      organization_id: tenant.organizationId,
      ...buildDateRangeFilter(query.from, query.to, 'created_at'),
    };
    if (query.action) where.action = query.action;
    if (query.resourceType) where.resource_type = query.resourceType;
    if (query.actorUserId) where.actor_user_id = query.actorUserId;

    const { rows, count } = await AuditLog.findAndCountAll({
      where,
      include: [{ model: User, as: 'actor', attributes: ['id', 'name', 'email'] }],
      order: [['created_at', 'DESC']],
      limit,
      offset,
      transaction,
    });

    return {
      items: rows.map((r) => ({
        id: r.id,
        organizationId: r.organization_id,
        actorUserId: r.actor_user_id,
        actor: r.actor ? { id: r.actor.id, name: r.actor.name, email: r.actor.email } : null,
        action: r.action,
        resourceType: r.resource_type,
        resourceId: r.resource_id,
        ipAddress: r.ip_address,
        userAgent: r.user_agent,
        metadata: r.metadata || {},
        createdAt: r.createdAt || r.created_at || null,
      })),
      meta: buildPaginationMeta({ page, limit, total: count }),
    };
  });
}
