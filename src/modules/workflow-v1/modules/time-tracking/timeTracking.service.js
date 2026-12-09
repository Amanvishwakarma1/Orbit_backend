import { Op } from '#sequelize';
import {
  AuditLog,
  Employee,
  OrganizationSettings,
  Task,
  TaskRequirement,
  TaskTimeEntry,
  TaskTimeEntryAudit,
  TaskWaitingPeriod,
  User,
} from '../../database/models/index.js';
import { withTenantTransaction } from '../../database/rlsContext.js';
import { getSocketServer } from '../../sockets/index.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../utils/AppError.js';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination.js';
import { getAuthorizedTask } from '../tasks/tasks.service.js';
import { MAX_MANUAL_ENTRY_MINUTES } from './timeTracking.constants.js';

const EMPLOYEE_USER_INCLUDE = (alias) => ({
  model: Employee,
  as: alias,
  attributes: ['id', 'employee_code', 'designation'],
  include: [{ model: User, as: 'user', attributes: ['id', 'name', 'email'] }],
});

function toSafeEmployeeSummary(emp) {
  if (!emp) return null;
  return {
    id: emp.id,
    employeeCode: emp.employee_code,
    designation: emp.designation,
    name: emp.user?.name || null,
    email: emp.user?.email || null,
  };
}

function toSafeAudit(a) {
  return {
    id: a.id,
    timeEntryId: a.time_entry_id,
    changedById: a.changed_by,
    changedBy: a.changedBy ? toSafeEmployeeSummary(a.changedBy) : null,
    previousStartedAt: a.previous_started_at,
    newStartedAt: a.new_started_at,
    previousEndedAt: a.previous_ended_at,
    newEndedAt: a.new_ended_at,
    previousDurationMinutes: a.previous_duration_minutes,
    newDurationMinutes: a.new_duration_minutes,
    reason: a.reason,
    createdAt: a.createdAt || a.created_at || null,
  };
}

export function toSafeTimeEntry(entry) {
  const now = Date.now();
  const liveElapsedMinutes =
    entry.status === 'running' && !entry.ended_at
      ? Math.max(0, Math.floor((now - new Date(entry.started_at).getTime()) / 60000))
      : entry.duration_minutes;

  return {
    id: entry.id,
    organizationId: entry.organization_id,
    taskId: entry.task_id,
    task: entry.task
      ? {
          id: entry.task.id,
          taskNumber: entry.task.task_number,
          title: entry.task.title,
          status: entry.task.status,
        }
      : null,
    employeeId: entry.employee_id,
    employee: entry.employee ? toSafeEmployeeSummary(entry.employee) : null,
    entryType: entry.entry_type,
    startedAt: entry.started_at,
    endedAt: entry.ended_at,
    durationMinutes: entry.duration_minutes,
    effectiveMinutes: liveElapsedMinutes,
    notes: entry.notes,
    isBillable: entry.is_billable,
    status: entry.status,
    audits: (entry.audits || []).map(toSafeAudit),
    createdAt: entry.createdAt || entry.created_at || null,
    updatedAt: entry.updatedAt || entry.updated_at || null,
  };
}

function toSafeWaitingPeriod(wp) {
  const startMs = new Date(wp.started_at).getTime();
  const endMs = wp.ended_at ? new Date(wp.ended_at).getTime() : Date.now();
  const durationMinutes = Math.max(0, Math.round((endMs - startMs) / 60000));

  return {
    id: wp.id,
    taskId: wp.task_id,
    requirementId: wp.requirement_id,
    requirement: wp.requirement
      ? { id: wp.requirement.id, title: wp.requirement.title, status: wp.requirement.status }
      : null,
    startedAt: wp.started_at,
    endedAt: wp.ended_at,
    isActive: !wp.ended_at,
    durationMinutes,
    reason: wp.reason,
    createdAt: wp.createdAt || wp.created_at || null,
  };
}

export function computeUnionIntervalMinutes(periods, now = new Date()) {
  const intervals = (periods || [])
    .map((p) => ({
      start: new Date(p.started_at).getTime(),
      end: p.ended_at ? new Date(p.ended_at).getTime() : now.getTime(),
    }))
    .filter((i) => Number.isFinite(i.start) && Number.isFinite(i.end) && i.end > i.start)
    .sort((a, b) => a.start - b.start);

  if (intervals.length === 0) return 0;

  let totalMs = 0;
  let curStart = intervals[0].start;
  let curEnd = intervals[0].end;

  for (let idx = 1; idx < intervals.length; idx += 1) {
    const next = intervals[idx];
    if (next.start <= curEnd) {
      curEnd = Math.max(curEnd, next.end);
    } else {
      totalMs += curEnd - curStart;
      curStart = next.start;
      curEnd = next.end;
    }
  }
  totalMs += curEnd - curStart;

  return Math.round(totalMs / 60000);
}

function computeDurationMinutes(startedAt, endedAt) {
  const diffMs = new Date(endedAt).getTime() - new Date(startedAt).getTime();
  if (diffMs <= 0) {
    throw new BadRequestError('End time must be strictly after start time', [], 'INVALID_TIME_RANGE');
  }
  const minutes = Math.max(1, Math.round(diffMs / 60000));
  if (minutes > MAX_MANUAL_ENTRY_MINUTES) {
    throw new BadRequestError(
      `Single time entry cannot exceed ${MAX_MANUAL_ENTRY_MINUTES} minutes (24 hours)`,
      [],
      'TIME_ENTRY_TOO_LONG'
    );
  }
  return minutes;
}

function assertCanTrackOnTask(task, tenant) {
  if (task.status === 'cancelled') {
    throw new BadRequestError('Cannot log time against a cancelled task', [], 'TASK_CANCELLED');
  }
  const isPrivileged =
    tenant.role === 'organization_owner' ||
    tenant.permissions?.has('task:manage') ||
    tenant.permissions?.has('time:correct');
  const isParticipant =
    task.assigned_to === tenant.employeeId || task.created_by === tenant.employeeId;

  if (!isPrivileged && !isParticipant) {
    throw new ForbiddenError(
      'Only the assigned employee, task creator, or authorized managers can track time on this task'
    );
  }
}

async function assertNoEmployeeOverlap({
  organizationId,
  employeeId,
  startedAt,
  endedAt,
  excludeEntryId = null,
  settings,
  transaction,
}) {
  if (settings?.allow_overlapping_time_entries === true) {
    return;
  }

  const now = new Date();
  const effectiveEnd = endedAt || now;
  const where = {
    organization_id: organizationId,
    employee_id: employeeId,
    started_at: { [Op.lt]: effectiveEnd },
    [Op.or]: [
      { ended_at: { [Op.gt]: startedAt } },
      { status: 'running' },
    ],
  };
  if (excludeEntryId) {
    where.id = { [Op.ne]: excludeEntryId };
  }

  const existing = await TaskTimeEntry.findAll({ where, transaction });
  const overlap = existing.find((e) => {
    const eStart = new Date(e.started_at).getTime();
    const eEnd = e.ended_at ? new Date(e.ended_at).getTime() : now.getTime();
    return eStart < effectiveEnd.getTime() && new Date(startedAt).getTime() < Math.max(eEnd, eStart + 1);
  });

  if (overlap) {
    throw new ConflictError(
      'Time entry overlaps with an existing tracked interval for this employee',
      'TIME_ENTRY_OVERLAP'
    );
  }
}

export async function startWorkTimer(tenant, auth, taskId, payload = {}, meta = {}) {
  const created = await withTenantTransaction(tenant.organizationId, async (transaction) => {
    const task = await getAuthorizedTask(tenant.organizationId, taskId, tenant, transaction, false);
    assertCanTrackOnTask(task, tenant);

    // Serialize timer creation for this employee cleanly
    await Employee.findOne({
      where: { id: tenant.employeeId, organization_id: tenant.organizationId },
      lock: transaction.LOCK.UPDATE,
      transaction,
    });

    const settings = await OrganizationSettings.findOne({
      where: { organization_id: tenant.organizationId },
      transaction,
    });

    const existingSameTaskRunning = await TaskTimeEntry.findOne({
      where: {
        organization_id: tenant.organizationId,
        task_id: taskId,
        employee_id: tenant.employeeId,
        status: 'running',
      },
      transaction,
    });
    if (existingSameTaskRunning) {
      throw new ConflictError('A work timer is already running on this task', 'ACTIVE_TIMER_EXISTS');
    }

    if (!settings?.allow_overlapping_time_entries) {
      const anyRunning = await TaskTimeEntry.findOne({
        where: {
          organization_id: tenant.organizationId,
          employee_id: tenant.employeeId,
          status: 'running',
        },
        transaction,
      });
      if (anyRunning) {
        throw new ConflictError(
          'Stop your active timer before starting another concurrent timer',
          'ACTIVE_TIMER_EXISTS'
        );
      }
    }

    const now = new Date();
    const entry = await TaskTimeEntry.create(
      {
        organization_id: tenant.organizationId,
        task_id: taskId,
        employee_id: tenant.employeeId,
        entry_type: 'timer',
        started_at: now,
        ended_at: null,
        duration_minutes: 0,
        notes: payload.notes || null,
        is_billable: payload.isBillable !== undefined ? Boolean(payload.isBillable) : true,
        status: 'running',
      },
      { transaction }
    );

    await AuditLog.create(
      {
        organization_id: tenant.organizationId,
        actor_user_id: auth.userId,
        action: 'TIME_TIMER_STARTED',
        resource_type: 'task_time_entry',
        resource_id: entry.id,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
        metadata: { taskId, startedAt: now.toISOString() },
      },
      { transaction }
    );

    const full = await TaskTimeEntry.findOne({
      where: { id: entry.id, organization_id: tenant.organizationId },
      include: [EMPLOYEE_USER_INCLUDE('employee')],
      transaction,
    });
    return toSafeTimeEntry(full);
  });

  getSocketServer()?.to(`org:${tenant.organizationId}:task:${taskId}`)?.emit('time:timer_started', created);
  return created;
}

export async function stopWorkTimer(tenant, auth, taskId, entryId, payload = {}, meta = {}) {
  const updated = await withTenantTransaction(tenant.organizationId, async (transaction) => {
    await getAuthorizedTask(tenant.organizationId, taskId, tenant, transaction, false);

    const entry = await TaskTimeEntry.findOne({
      where: {
        id: entryId,
        organization_id: tenant.organizationId,
        task_id: taskId,
      },
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    if (!entry) {
      throw new NotFoundError('Time entry not found');
    }

    const canCorrect = tenant.role === 'organization_owner' || tenant.permissions?.has('time:correct');
    if (entry.employee_id !== tenant.employeeId && !canCorrect) {
      throw new ForbiddenError('You can only stop your own active timer');
    }
    if (entry.status !== 'running') {
      throw new BadRequestError('Only running timers can be stopped', [], 'TIMER_NOT_RUNNING');
    }

    const endedAt = new Date();
    const diffMs = endedAt.getTime() - new Date(entry.started_at).getTime();
    const durationMinutes = Math.min(MAX_MANUAL_ENTRY_MINUTES, Math.max(1, Math.round(diffMs / 60000)));

    await entry.update(
      {
        ended_at: endedAt,
        duration_minutes: durationMinutes,
        status: 'stopped',
        notes: payload.notes !== undefined ? payload.notes : entry.notes,
      },
      { transaction }
    );

    await AuditLog.create(
      {
        organization_id: tenant.organizationId,
        actor_user_id: auth.userId,
        action: 'TIME_TIMER_STOPPED',
        resource_type: 'task_time_entry',
        resource_id: entry.id,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
        metadata: { taskId, durationMinutes },
      },
      { transaction }
    );

    const full = await TaskTimeEntry.findOne({
      where: { id: entry.id, organization_id: tenant.organizationId },
      include: [EMPLOYEE_USER_INCLUDE('employee')],
      transaction,
    });
    return toSafeTimeEntry(full);
  });

  getSocketServer()?.to(`org:${tenant.organizationId}:task:${taskId}`)?.emit('time:timer_stopped', updated);
  return updated;
}

export async function createManualTimeEntry(tenant, auth, taskId, payload, meta = {}) {
  const created = await withTenantTransaction(tenant.organizationId, async (transaction) => {
    const task = await getAuthorizedTask(tenant.organizationId, taskId, tenant, transaction, false);
    assertCanTrackOnTask(task, tenant);

    const targetEmployeeId = payload.employeeId || tenant.employeeId;
    const canCorrect = tenant.role === 'organization_owner' || tenant.permissions?.has('time:correct');
    if (targetEmployeeId !== tenant.employeeId && !canCorrect) {
      throw new ForbiddenError('Only managers with time:correct permission can log time for another employee');
    }

    const targetEmployee = await Employee.findOne({
      where: { id: targetEmployeeId, organization_id: tenant.organizationId },
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    if (!targetEmployee) {
      throw new NotFoundError('Employee not found');
    }

    const durationMinutes = computeDurationMinutes(payload.startedAt, payload.endedAt);

    const settings = await OrganizationSettings.findOne({
      where: { organization_id: tenant.organizationId },
      transaction,
    });

    await assertNoEmployeeOverlap({
      organizationId: tenant.organizationId,
      employeeId: targetEmployeeId,
      startedAt: payload.startedAt,
      endedAt: payload.endedAt,
      settings,
      transaction,
    });

    const entry = await TaskTimeEntry.create(
      {
        organization_id: tenant.organizationId,
        task_id: taskId,
        employee_id: targetEmployeeId,
        entry_type: 'manual',
        started_at: payload.startedAt,
        ended_at: payload.endedAt,
        duration_minutes: durationMinutes,
        notes: payload.notes || null,
        is_billable: payload.isBillable !== undefined ? Boolean(payload.isBillable) : true,
        status: 'stopped',
      },
      { transaction }
    );

    await AuditLog.create(
      {
        organization_id: tenant.organizationId,
        actor_user_id: auth.userId,
        action: 'TIME_MANUAL_ENTRY_CREATED',
        resource_type: 'task_time_entry',
        resource_id: entry.id,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
        metadata: { taskId, targetEmployeeId, durationMinutes },
      },
      { transaction }
    );

    const full = await TaskTimeEntry.findOne({
      where: { id: entry.id, organization_id: tenant.organizationId },
      include: [EMPLOYEE_USER_INCLUDE('employee')],
      transaction,
    });
    return toSafeTimeEntry(full);
  });

  getSocketServer()?.to(`org:${tenant.organizationId}:task:${taskId}`)?.emit('time:entry_logged', created);
  return created;
}

export async function correctTimeEntry(tenant, auth, taskId, entryId, payload, meta = {}) {
  if (tenant.role !== 'organization_owner' && !tenant.permissions?.has('time:correct')) {
    throw new ForbiddenError('You do not have permission to correct time entries');
  }

  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    await getAuthorizedTask(tenant.organizationId, taskId, tenant, transaction, false);

    const entry = await TaskTimeEntry.findOne({
      where: {
        id: entryId,
        organization_id: tenant.organizationId,
        task_id: taskId,
      },
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    if (!entry) {
      throw new NotFoundError('Time entry not found');
    }

    const newStartedAt = payload.startedAt ? new Date(payload.startedAt) : new Date(entry.started_at);
    const newEndedAt = payload.endedAt
      ? new Date(payload.endedAt)
      : entry.ended_at
        ? new Date(entry.ended_at)
        : new Date();

    const newDurationMinutes = computeDurationMinutes(newStartedAt, newEndedAt);

    const settings = await OrganizationSettings.findOne({
      where: { organization_id: tenant.organizationId },
      transaction,
    });

    await assertNoEmployeeOverlap({
      organizationId: tenant.organizationId,
      employeeId: entry.employee_id,
      startedAt: newStartedAt,
      endedAt: newEndedAt,
      excludeEntryId: entry.id,
      settings,
      transaction,
    });

    await TaskTimeEntryAudit.create(
      {
        organization_id: tenant.organizationId,
        time_entry_id: entry.id,
        changed_by: tenant.employeeId,
        previous_started_at: entry.started_at,
        new_started_at: newStartedAt,
        previous_ended_at: entry.ended_at,
        new_ended_at: newEndedAt,
        previous_duration_minutes: entry.duration_minutes,
        new_duration_minutes: newDurationMinutes,
        reason: payload.reason,
      },
      { transaction }
    );

    await entry.update(
      {
        started_at: newStartedAt,
        ended_at: newEndedAt,
        duration_minutes: newDurationMinutes,
        notes: payload.notes !== undefined ? payload.notes : entry.notes,
        is_billable: payload.isBillable !== undefined ? Boolean(payload.isBillable) : entry.is_billable,
        status: 'corrected',
      },
      { transaction }
    );

    await AuditLog.create(
      {
        organization_id: tenant.organizationId,
        actor_user_id: auth.userId,
        action: 'TIME_ENTRY_CORRECTED',
        resource_type: 'task_time_entry',
        resource_id: entry.id,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
        metadata: {
          taskId,
          reason: payload.reason,
          previousDurationMinutes: entry.duration_minutes,
          newDurationMinutes,
        },
      },
      { transaction }
    );

    const full = await TaskTimeEntry.findOne({
      where: { id: entry.id, organization_id: tenant.organizationId },
      include: [
        EMPLOYEE_USER_INCLUDE('employee'),
        {
          model: TaskTimeEntryAudit,
          as: 'audits',
          include: [EMPLOYEE_USER_INCLUDE('changedBy')],
        },
      ],
      order: [[{ model: TaskTimeEntryAudit, as: 'audits' }, 'created_at', 'DESC']],
      transaction,
    });

    return toSafeTimeEntry(full);
  });
}

export async function startManualWaitingPeriod(tenant, auth, taskId, reason, meta = {}) {
  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    const task = await getAuthorizedTask(tenant.organizationId, taskId, tenant, transaction, false);
    assertCanTrackOnTask(task, tenant);

    const wp = await TaskWaitingPeriod.create(
      {
        organization_id: tenant.organizationId,
        task_id: taskId,
        requirement_id: null,
        started_at: new Date(),
        reason,
      },
      { transaction }
    );

    await AuditLog.create(
      {
        organization_id: tenant.organizationId,
        actor_user_id: auth.userId,
        action: 'TASK_WAITING_PERIOD_STARTED',
        resource_type: 'task_waiting_period',
        resource_id: wp.id,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
        metadata: { taskId, reason },
      },
      { transaction }
    );

    return toSafeWaitingPeriod(wp);
  });
}

export async function endManualWaitingPeriod(tenant, auth, taskId, waitingId, meta = {}) {
  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    const task = await getAuthorizedTask(tenant.organizationId, taskId, tenant, transaction, false);
    assertCanTrackOnTask(task, tenant);

    const wp = await TaskWaitingPeriod.findOne({
      where: {
        id: waitingId,
        organization_id: tenant.organizationId,
        task_id: taskId,
      },
      transaction,
    });
    if (!wp) {
      throw new NotFoundError('Waiting period not found');
    }
    if (wp.requirement_id) {
      throw new BadRequestError(
        'Requirement-linked waiting periods close automatically when the requirement resolves',
        [],
        'REQUIREMENT_LINKED_WAITING_PERIOD'
      );
    }
    if (wp.ended_at) {
      throw new BadRequestError('Waiting period is already closed', [], 'WAITING_PERIOD_CLOSED');
    }

    await wp.update({ ended_at: new Date() }, { transaction });

    await AuditLog.create(
      {
        organization_id: tenant.organizationId,
        actor_user_id: auth.userId,
        action: 'TASK_WAITING_PERIOD_ENDED',
        resource_type: 'task_waiting_period',
        resource_id: wp.id,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
        metadata: { taskId },
      },
      { transaction }
    );

    return toSafeWaitingPeriod(wp);
  });
}

export async function getTaskTimeTrackingOverview(tenant, taskId, query = {}) {
  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    const task = await getAuthorizedTask(tenant.organizationId, taskId, tenant, transaction, false);

    const { page, limit, offset } = parsePagination(query);
    const where = {
      organization_id: tenant.organizationId,
      task_id: taskId,
    };
    if (query.status) where.status = query.status;
    if (query.employeeId) where.employee_id = query.employeeId;

    const { rows, count } = await TaskTimeEntry.findAndCountAll({
      where,
      include: [EMPLOYEE_USER_INCLUDE('employee')],
      order: [['started_at', 'DESC']],
      limit,
      offset,
      transaction,
    });

    const entryIds = rows.map((r) => r.id);
    const auditsByEntryId = new Map();
    if (entryIds.length > 0) {
      const audits = await TaskTimeEntryAudit.findAll({
        where: { organization_id: tenant.organizationId, time_entry_id: entryIds },
        include: [EMPLOYEE_USER_INCLUDE('changedBy')],
        order: [['created_at', 'DESC']],
        transaction,
      });
      for (const a of audits) {
        if (!auditsByEntryId.has(a.time_entry_id)) {
          auditsByEntryId.set(a.time_entry_id, []);
        }
        auditsByEntryId.get(a.time_entry_id).push(a);
      }
    }

    // Aggregate metrics across all task entries and waiting periods
    const allEntries = await TaskTimeEntry.findAll({
      where: { organization_id: tenant.organizationId, task_id: taskId },
      transaction,
    });
    const waitingPeriods = await TaskWaitingPeriod.findAll({
      where: { organization_id: tenant.organizationId, task_id: taskId },
      include: [{ model: TaskRequirement, as: 'requirement', attributes: ['id', 'title', 'status'] }],
      order: [['started_at', 'DESC']],
      transaction,
    });

    const now = new Date();
    let loggedCompletedMinutes = 0;
    let billableMinutes = 0;
    let runningElapsedMinutes = 0;

    for (const e of allEntries) {
      if (e.status === 'running') {
        const mins = Math.max(0, Math.floor((now.getTime() - new Date(e.started_at).getTime()) / 60000));
        runningElapsedMinutes += mins;
        if (e.is_billable) billableMinutes += mins;
      } else {
        loggedCompletedMinutes += Number(e.duration_minutes || 0);
        if (e.is_billable) billableMinutes += Number(e.duration_minutes || 0);
      }
    }

    const totalActiveMinutes = loggedCompletedMinutes + runningElapsedMinutes;
    const totalWaitingMinutes = computeUnionIntervalMinutes(waitingPeriods, now);

    const cycleStart = new Date(task.start_date || task.created_at).getTime();
    const cycleEnd = task.completed_at ? new Date(task.completed_at).getTime() : now.getTime();
    const totalCycleMinutes = Math.max(0, Math.round((cycleEnd - cycleStart) / 60000));

    const estimatedMinutes = task.estimated_minutes != null ? Number(task.estimated_minutes) : null;
    const varianceMinutes =
      estimatedMinutes != null ? totalActiveMinutes - estimatedMinutes : null;
    const estimateEfficiencyPercent =
      estimatedMinutes && totalActiveMinutes > 0
        ? Math.round((estimatedMinutes / totalActiveMinutes) * 100)
        : null;

    return {
      entries: rows.map((r) => {
        r.audits = auditsByEntryId.get(r.id) || [];
        return toSafeTimeEntry(r);
      }),
      waitingPeriods: waitingPeriods.map(toSafeWaitingPeriod),
      summary: {
        estimatedMinutes,
        loggedCompletedMinutes,
        runningElapsedMinutes,
        totalActiveMinutes,
        billableMinutes,
        totalWaitingMinutes,
        totalCycleMinutes,
        varianceMinutes,
        estimateEfficiencyPercent,
        activeTimersCount: allEntries.filter((e) => e.status === 'running').length,
        openWaitingPeriodsCount: waitingPeriods.filter((w) => !w.ended_at).length,
      },
      meta: buildPaginationMeta({ page, limit, total: count }),
    };
  });
}

export async function listTimeEntryAudits(tenant, taskId, entryId) {
  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    await getAuthorizedTask(tenant.organizationId, taskId, tenant, transaction, false);

    const entry = await TaskTimeEntry.findOne({
      where: { id: entryId, organization_id: tenant.organizationId, task_id: taskId },
      transaction,
    });
    if (!entry) {
      throw new NotFoundError('Time entry not found');
    }

    const audits = await TaskTimeEntryAudit.findAll({
      where: { organization_id: tenant.organizationId, time_entry_id: entry.id },
      include: [EMPLOYEE_USER_INCLUDE('changedBy')],
      order: [['created_at', 'DESC']],
      transaction,
    });

    return audits.map(toSafeAudit);
  });
}

export async function getMyActiveTimers(tenant) {
  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    const running = await TaskTimeEntry.findAll({
      where: {
        organization_id: tenant.organizationId,
        employee_id: tenant.employeeId,
        status: 'running',
      },
      include: [
        EMPLOYEE_USER_INCLUDE('employee'),
        { model: Task, as: 'task', attributes: ['id', 'task_number', 'title', 'status'] },
      ],
      order: [['started_at', 'DESC']],
      transaction,
    });
    return running.map(toSafeTimeEntry);
  });
}
