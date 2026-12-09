import { Op } from '#sequelize';
import {
  AuditLog,
  Department,
  Employee,
  FileComparison,
  FileVersion,
  OrganizationSettings,
  OrgMessage,
  RequirementRecipient,
  Task,
  TaskActivity,
  TaskApproval,
  TaskAssignmentHistory,
  TaskComment,
  TaskFile,
  TaskMilestone,
  TaskRequirement,
  User,
} from '../../database/models/index.js';
import { withTenantTransaction } from '../../database/rlsContext.js';
import { getSocketServer } from '../../sockets/index.js';
import { deliverDirectChatToMobile, deliverTaskChatToMobile } from '../messages/groupMobileFanout.js';
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
} from '../../utils/AppError.js';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination.js';
import { assertCanAssignTaskToEmployee } from '../employees/employees.service.js';
import {
  emitTaskActivity,
  notifyOrganizationUsers,
  recordTaskActivity,
} from '../notifications/notifications.service.js';
import { ALLOWED_TASK_TRANSITIONS } from './tasks.constants.js';

const EMPLOYEE_USER_INCLUDE = (alias) => ({
  model: Employee,
  as: alias,
  attributes: ['id', 'employee_code', 'designation', 'department_id'],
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

export function toSafeMilestone(m) {
  return {
    id: m.id,
    organizationId: m.organization_id,
    taskId: m.task_id,
    title: m.title,
    description: m.description,
    weight: m.weight,
    status: m.status,
    sequence: m.sequence,
    dueDate: m.due_date,
    completedAt: m.completed_at,
    completedBy: m.completedBy ? toSafeEmployeeSummary(m.completedBy) : m.completed_by,
    createdAt: m.createdAt || m.created_at || null,
    updatedAt: m.updatedAt || m.updated_at || null,
  };
}

export function toSafeTask(task, includeDetails = false) {
  const base = {
    id: task.id,
    organizationId: task.organization_id,
    taskNumber: task.task_number,
    title: task.title,
    description: task.description,
    createdById: task.created_by,
    assignedToId: task.assigned_to,
    departmentId: task.department_id,
    parentTaskId: task.parent_task_id,
    priority: task.priority,
    status: task.status,
    visibility: task.visibility,
    estimatedMinutes: task.estimated_minutes,
    startDate: task.start_date,
    dueDate: task.due_date,
    progress: task.progress,
    requiresApproval: task.requires_approval,
    completedAt: task.completed_at,
    creator: toSafeEmployeeSummary(task.creator),
    assignee: toSafeEmployeeSummary(task.assignee),
    department: task.department
      ? { id: task.department.id, name: task.department.name, status: task.department.status }
      : null,
    createdAt: task.createdAt || task.created_at || null,
    updatedAt: task.updatedAt || task.updated_at || null,
  };

  if (includeDetails) {
    base.milestones = (task.milestones || []).map(toSafeMilestone);
    base.assignmentHistory = (task.assignmentHistory || []).map((h) => ({
      id: h.id,
      previousEmployee: toSafeEmployeeSummary(h.previousEmployee),
      newEmployee: toSafeEmployeeSummary(h.newEmployee),
      changedBy: toSafeEmployeeSummary(h.changedBy),
      reason: h.reason,
      createdAt: h.createdAt || h.created_at || null,
    }));
    base.approvals = (task.approvals || []).map((a) => ({
      id: a.id,
      status: a.status,
      comments: a.comments,
      reviewedAt: a.reviewed_at,
      reviewer: toSafeEmployeeSummary(a.reviewer),
    }));
  }

  return base;
}

export function validateMilestoneWeightsSum(milestones) {
  if (!Array.isArray(milestones) || milestones.length === 0) {
    throw new BadRequestError(
      'At least one milestone totaling 100% weight is required',
      [],
      'MILESTONE_WEIGHTS_MUST_EQUAL_100'
    );
  }

  const total = milestones.reduce((sum, m) => sum + Number(m.weight || 0), 0);
  if (total !== 100) {
    throw new BadRequestError(
      `Milestone weights must total exactly 100 (received ${total})`,
      [],
      'MILESTONE_WEIGHTS_MUST_EQUAL_100'
    );
  }
}

export async function recalculateTaskProgress(organizationId, taskId, transaction) {
  const milestones = await TaskMilestone.findAll({
    where: { organization_id: organizationId, task_id: taskId },
    attributes: ['weight', 'status'],
    transaction,
  });

  const progress =
    milestones.length === 0
      ? 0
      : milestones
          .filter((m) => m.status === 'completed')
          .reduce((sum, m) => sum + Number(m.weight), 0);

  const clamped = Math.min(100, Math.max(0, progress));
  await Task.update(
    { progress: clamped },
    { where: { id: taskId, organization_id: organizationId }, transaction }
  );
  return clamped;
}

export function canEmployeeViewTask(task, tenant) {
  if (tenant.role === 'organization_owner' || tenant.permissions?.has('task:read_all')) {
    return true;
  }

  const empId = tenant.employeeId;
  if (!empId) return false;
  if (task.assigned_to === empId || task.created_by === empId) return true;
  if (task.visibility === 'organization') return true;
  if (
    task.visibility === 'department' &&
    tenant.employee?.department_id &&
    task.department_id === tenant.employee.department_id
  ) {
    return true;
  }
  return false;
}

export async function hasTaskCollaborationAccess(organizationId, taskId, employeeId, transaction) {
  if (!organizationId || !taskId || !employeeId) return false;

  const directReq = await TaskRequirement.findOne({
    where: { organization_id: organizationId, task_id: taskId, requested_by: employeeId },
    attributes: ['id'],
    transaction,
  });
  if (directReq) return true;

  const taggedRecipient = await RequirementRecipient.findOne({
    where: { organization_id: organizationId, recipient_employee_id: employeeId },
    attributes: ['id'],
    include: [
      {
        model: TaskRequirement,
        as: 'requirement',
        required: true,
        where: { organization_id: organizationId, task_id: taskId },
        attributes: ['id'],
      },
    ],
    transaction,
  });
  if (taggedRecipient) return true;

  const mentionedComment = await TaskComment.findOne({
    where: {
      organization_id: organizationId,
      task_id: taskId,
      mentions: { [Op.contains]: [employeeId] },
    },
    attributes: ['id'],
    transaction,
  });
  if (mentionedComment) return true;

  const mentionedFileOrActivity = await TaskActivity.findOne({
    where: {
      organization_id: organizationId,
      task_id: taskId,
      metadata: { [Op.contains]: { mentionEmployeeIds: [employeeId] } },
    },
    attributes: ['id'],
    transaction,
  });
  return Boolean(mentionedFileOrActivity);
}

export async function listCollaboratedTaskIds(organizationId, employeeId, transaction) {
  if (!organizationId || !employeeId) return [];
  const taskIds = new Set();

  const reqs = await TaskRequirement.findAll({
    where: {
      organization_id: organizationId,
      requested_by: employeeId,
      task_id: { [Op.ne]: null },
    },
    attributes: ['task_id'],
    transaction,
  });
  for (const r of reqs) {
    if (r.task_id) taskIds.add(r.task_id);
  }

  const recs = await RequirementRecipient.findAll({
    where: { organization_id: organizationId, recipient_employee_id: employeeId },
    attributes: ['id'],
    include: [
      {
        model: TaskRequirement,
        as: 'requirement',
        required: true,
        where: { organization_id: organizationId, task_id: { [Op.ne]: null } },
        attributes: ['task_id'],
      },
    ],
    transaction,
  });
  for (const rec of recs) {
    if (rec.requirement?.task_id) taskIds.add(rec.requirement.task_id);
  }

  const mentioned = await TaskComment.findAll({
    where: {
      organization_id: organizationId,
      mentions: { [Op.contains]: [employeeId] },
    },
    attributes: ['task_id'],
    transaction,
  });
  for (const c of mentioned) {
    if (c.task_id) taskIds.add(c.task_id);
  }

  const mentionedActs = await TaskActivity.findAll({
    where: {
      organization_id: organizationId,
      metadata: { [Op.contains]: { mentionEmployeeIds: [employeeId] } },
    },
    attributes: ['task_id'],
    transaction,
  });
  for (const act of mentionedActs) {
    if (act.task_id) taskIds.add(act.task_id);
  }

  return [...taskIds];
}

export async function getAuthorizedTask(organizationId, taskId, tenant, transaction, includeFull = false) {
  const includes = [
    EMPLOYEE_USER_INCLUDE('creator'),
    EMPLOYEE_USER_INCLUDE('assignee'),
    { model: Department, as: 'department', attributes: ['id', 'name', 'status'] },
  ];

  if (includeFull) {
    includes.push(
      {
        model: TaskMilestone,
        as: 'milestones',
        include: [EMPLOYEE_USER_INCLUDE('completedBy')],
      },
      {
        model: TaskAssignmentHistory,
        as: 'assignmentHistory',
        include: [
          EMPLOYEE_USER_INCLUDE('previousEmployee'),
          EMPLOYEE_USER_INCLUDE('newEmployee'),
          EMPLOYEE_USER_INCLUDE('changedBy'),
        ],
      },
      {
        model: TaskApproval,
        as: 'approvals',
        include: [EMPLOYEE_USER_INCLUDE('reviewer')],
      }
    );
  }

  const task = await Task.findOne({
    where: { id: taskId, organization_id: organizationId },
    include: includes,
    order: includeFull
      ? [
          [{ model: TaskMilestone, as: 'milestones' }, 'sequence', 'ASC'],
          [{ model: TaskAssignmentHistory, as: 'assignmentHistory' }, 'created_at', 'DESC'],
          [{ model: TaskApproval, as: 'approvals' }, 'reviewed_at', 'DESC'],
        ]
      : undefined,
    transaction,
  });

  if (!task) {
    throw new NotFoundError('Task not found');
  }

  if (!canEmployeeViewTask(task, tenant)) {
    const hasCollab = await hasTaskCollaborationAccess(
      organizationId,
      task.id,
      tenant.employeeId,
      transaction
    );
    if (!hasCollab) {
      throw new ForbiddenError('You do not have permission to access this task', 'TASK_ACCESS_DENIED');
    }
  }

  return task;
}

function assertValidTransition(currentStatus, targetStatus) {
  const allowed = ALLOWED_TASK_TRANSITIONS[currentStatus] || [];
  if (!allowed.includes(targetStatus)) {
    throw new BadRequestError(
      `Invalid task status transition from '${currentStatus}' to '${targetStatus}'`,
      [],
      'INVALID_TASK_TRANSITION'
    );
  }
}

function assertCanExecuteTask(task, tenant) {
  const isAssignee = tenant.employeeId && task.assigned_to === tenant.employeeId;
  const isManager = tenant.role === 'organization_owner' || tenant.permissions?.has('task:manage');
  if (!isAssignee && !isManager) {
    throw new ForbiddenError('Only the assigned employee or an authorized manager can perform this action');
  }
}

export function assertCanReviewOrDecideTask(task, tenant) {
  if (!tenant.employeeId || task.created_by !== tenant.employeeId) {
    throw new ForbiddenError(
      'Only the person who assigned this task can review, approve, or reject it',
      'NOT_TASK_ASSIGNER'
    );
  }
  if (task.assigned_to === tenant.employeeId && tenant.role !== 'organization_owner') {
    throw new ForbiddenError('You cannot review or approve a task assigned to yourself');
  }
}

async function generateNextTaskNumber(organizationId, transaction) {
  const count = await Task.count({
    where: { organization_id: organizationId },
    paranoid: false,
    transaction,
  });

  let seq = count + 1;
  while (seq < count + 100) {
    const candidate = `TSK-${String(seq).padStart(4, '0')}`;
    const exists = await Task.findOne({
      where: { organization_id: organizationId, task_number: candidate },
      attributes: ['id'],
      paranoid: false,
      transaction,
    });
    if (!exists) return candidate;
    seq += 1;
  }
  return `TSK-${Date.now()}`;
}

async function attachTaskListSummaries(organizationId, items, transaction) {
  if (!items.length) return items;
  const taskIds = items.map((t) => t.id);

  const taskFiles = await TaskFile.findAll({
    where: { organization_id: organizationId, task_id: { [Op.in]: taskIds } },
    include: [
      {
        model: FileVersion,
        as: 'versions',
        include: [
          {
            model: Employee,
            as: 'uploader',
            attributes: ['id', 'employee_code'],
            include: [{ model: User, as: 'user', attributes: ['id', 'name'] }],
          },
        ],
      },
    ],
    order: [['created_at', 'DESC']],
    transaction,
  });

  const comparisons = await FileComparison.findAll({
    where: { organization_id: organizationId, task_id: { [Op.in]: taskIds } },
    include: [
      {
        model: FileVersion,
        as: 'sourceVersion',
        attributes: ['id', 'version_number', 'original_filename', 'uploaded_at'],
      },
      {
        model: FileVersion,
        as: 'targetVersion',
        attributes: ['id', 'version_number', 'original_filename', 'uploaded_at'],
      },
    ],
    order: [['created_at', 'DESC']],
    transaction,
  });

  const comments = await TaskComment.findAll({
    where: { organization_id: organizationId, task_id: { [Op.in]: taskIds } },
    include: [EMPLOYEE_USER_INCLUDE('author')],
    order: [['created_at', 'DESC']],
    transaction,
  });

  const approvals = await TaskApproval.findAll({
    where: { organization_id: organizationId, task_id: { [Op.in]: taskIds } },
    include: [EMPLOYEE_USER_INCLUDE('reviewer')],
    order: [['reviewed_at', 'DESC']],
    transaction,
  });

  const filesByTask = new Map();
  for (const tf of taskFiles) {
    if (!filesByTask.has(tf.task_id)) filesByTask.set(tf.task_id, []);
    filesByTask.get(tf.task_id).push(tf);
  }

  const comparisonsByTask = new Map();
  for (const cmp of comparisons) {
    if (!comparisonsByTask.has(cmp.task_id)) comparisonsByTask.set(cmp.task_id, []);
    comparisonsByTask.get(cmp.task_id).push(cmp);
  }

  const commentsByTask = new Map();
  for (const cmt of comments) {
    if (!commentsByTask.has(cmt.task_id)) commentsByTask.set(cmt.task_id, []);
    commentsByTask.get(cmt.task_id).push(cmt);
  }

  const approvalsByTask = new Map();
  for (const appItem of approvals) {
    if (!approvalsByTask.has(appItem.task_id)) approvalsByTask.set(appItem.task_id, []);
    approvalsByTask.get(appItem.task_id).push(appItem);
  }

  return items.map((task) => {
    const tFiles = filesByTask.get(task.id) || [];
    let versionCount = 0;
    let latestFile = null;
    let latestTime = -1;

    for (const tf of tFiles) {
      const versions = [...(tf.versions || [])].sort((a, b) => b.version_number - a.version_number);
      versionCount += versions.length;
      if (versions.length > 0) {
        const v = versions[0];
        const ts = v.uploaded_at ? new Date(v.uploaded_at).getTime() : 0;
        if (!latestFile || ts >= latestTime) {
          latestTime = ts;
          latestFile = {
            taskFileId: tf.id,
            title: tf.title,
            category: tf.category,
            versionId: v.id,
            versionNumber: v.version_number,
            originalFilename: v.original_filename,
            mimeType: v.mime_type,
            fileSize: Number(v.file_size),
            scanStatus: v.scan_status,
            changeDescription: v.change_description || null,
            uploadedAt: v.uploaded_at,
            uploadedByName: v.uploader?.user?.name || null,
          };
        }
      }
    }

    const tCmps = comparisonsByTask.get(task.id) || [];
    const preferredCmp =
      tCmps.find((c) => c.comparison_type === 'previous_vs_latest' && c.status === 'completed') ||
      tCmps.find((c) => c.status === 'completed') ||
      tCmps[0] ||
      null;

    const latestComparison = preferredCmp
      ? {
          id: preferredCmp.id,
          taskFileId: preferredCmp.task_file_id,
          comparisonType: preferredCmp.comparison_type,
          status: preferredCmp.status,
          engineUsed: preferredCmp.engine_used,
          addedCount: preferredCmp.added_count,
          removedCount: preferredCmp.removed_count,
          modifiedCount: preferredCmp.modified_count,
          summary: preferredCmp.summary,
          completedAt: preferredCmp.completed_at,
          createdAt: preferredCmp.createdAt || preferredCmp.created_at || null,
          sourceVersion: preferredCmp.sourceVersion
            ? {
                id: preferredCmp.sourceVersion.id,
                versionNumber: preferredCmp.sourceVersion.version_number,
                originalFilename: preferredCmp.sourceVersion.original_filename,
                uploadedAt: preferredCmp.sourceVersion.uploaded_at,
              }
            : null,
          targetVersion: preferredCmp.targetVersion
            ? {
                id: preferredCmp.targetVersion.id,
                versionNumber: preferredCmp.targetVersion.version_number,
                originalFilename: preferredCmp.targetVersion.original_filename,
                uploadedAt: preferredCmp.targetVersion.uploaded_at,
              }
            : null,
        }
      : null;

    const tComments = commentsByTask.get(task.id) || [];
    const latestCmt = tComments[0]
      ? {
          id: tComments[0].id,
          body: tComments[0].body,
          createdAt: tComments[0].createdAt || tComments[0].created_at || null,
          author: toSafeEmployeeSummary(tComments[0].author),
        }
      : null;

    const tApprovals = approvalsByTask.get(task.id) || [];
    const latestApproval = tApprovals[0]
      ? {
          id: tApprovals[0].id,
          status: tApprovals[0].status,
          comments: tApprovals[0].comments,
          reviewedAt: tApprovals[0].reviewed_at,
          reviewer: toSafeEmployeeSummary(tApprovals[0].reviewer),
        }
      : null;

    return {
      ...task,
      summary: {
        fileCount: tFiles.length,
        versionCount,
        comparisonCount: tCmps.length,
        commentCount: tComments.length,
        latestFile,
        latestComparison,
        latestComment: latestCmt,
        latestReview: latestApproval,
      },
    };
  });
}

export async function listTasks(tenant, query = {}) {
  const { page, limit, offset } = parsePagination(query);

  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    const where = { organization_id: tenant.organizationId };
    const andClauses = [];
    if (query.status) where.status = query.status;
    if (query.priority) where.priority = query.priority;
    if (query.assignedTo) where.assigned_to = query.assignedTo;
    if (query.departmentId) where.department_id = query.departmentId;

    const canReadAll = tenant.role === 'organization_owner' || tenant.permissions?.has('task:read_all');
    const collabTaskIds =
      tenant.employeeId && (!canReadAll || query.involved === 'true' || query.mine === 'true')
        ? await listCollaboratedTaskIds(tenant.organizationId, tenant.employeeId, transaction)
        : [];

    if (query.mine === 'true' && tenant.employeeId) {
      andClauses.push({
        [Op.or]: [
          { assigned_to: tenant.employeeId },
          ...(collabTaskIds.length ? [{ id: { [Op.in]: collabTaskIds } }] : []),
        ],
      });
    }

    if (query.createdByMe === 'true') {
      where.created_by = tenant.employeeId || null;
    }

    if (query.involved === 'true' && tenant.employeeId) {
      andClauses.push({
        [Op.or]: [
          { assigned_to: tenant.employeeId },
          { created_by: tenant.employeeId },
          ...(collabTaskIds.length ? [{ id: { [Op.in]: collabTaskIds } }] : []),
        ],
      });
    }

    if (query.overdue === 'true') {
      where.due_date = { [Op.lt]: new Date() };
      where.status = { [Op.notIn]: ['completed', 'cancelled'] };
    }

    if (query.search) {
      andClauses.push({
        [Op.or]: [
          { task_number: { [Op.iLike]: `%${query.search}%` } },
          { title: { [Op.iLike]: `%${query.search}%` } },
        ],
      });
    }

    if (!canReadAll) {
      const visibilityClauses = [
        { assigned_to: tenant.employeeId || null },
        { created_by: tenant.employeeId || null },
        { visibility: 'organization' },
        ...(collabTaskIds.length ? [{ id: { [Op.in]: collabTaskIds } }] : []),
      ];
      if (tenant.employee?.department_id) {
        visibilityClauses.push({
          visibility: 'department',
          department_id: tenant.employee.department_id,
        });
      }
      andClauses.push({ [Op.or]: visibilityClauses });
    }

    if (andClauses.length > 0) {
      where[Op.and] = andClauses;
    }

    const sortCol = query.sortBy || 'created_at';
    const sortDir = (query.sortOrder || 'desc').toUpperCase();

    const { rows, count } = await Task.findAndCountAll({
      where,
      include: [
        EMPLOYEE_USER_INCLUDE('creator'),
        EMPLOYEE_USER_INCLUDE('assignee'),
        { model: Department, as: 'department', attributes: ['id', 'name', 'status'] },
      ],
      order: [[sortCol, sortDir]],
      limit,
      offset,
      transaction,
    });

    let items = rows.map((t) => toSafeTask(t, false));
    if (query.includeSummary === 'true') {
      items = await attachTaskListSummaries(tenant.organizationId, items, transaction);
    }

    return {
      items,
      meta: buildPaginationMeta({ total: count, page, limit }),
    };
  });
}

export async function getTaskDetails(tenant, taskId) {
  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    const task = await getAuthorizedTask(tenant.organizationId, taskId, tenant, transaction, true);
    return toSafeTask(task, true);
  });
}

function formatTaskChatMessage(safe, assignerName, isReassignment) {
  const priorityLabel = safe.priority ? String(safe.priority).toUpperCase() : 'MEDIUM';
  let dueLabel = null;
  if (safe.dueDate) {
    const d = new Date(safe.dueDate);
    dueLabel = Number.isNaN(d.getTime()) ? String(safe.dueDate).slice(0, 10) : d.toISOString().slice(0, 10);
  }
  const desc = safe.description ? String(safe.description).trim() : '';
  const trimmedDesc = desc.length > 400 ? `${desc.slice(0, 397)}...` : desc;

  const lines = [
    `📋 ${isReassignment ? 'Task Assigned' : 'New Task Assigned'}: ${safe.taskNumber}`,
    `Title: ${safe.title}`,
    `Priority: ${priorityLabel}`,
    ...(dueLabel ? [`Due Date: ${dueLabel}`] : []),
    ...(safe.department?.name ? [`Department: ${safe.department.name}`] : []),
    `Assigned By: ${assignerName}`,
    ...(trimmedDesc ? [`Details: ${trimmedDesc}`] : []),
  ];

  return {
    messageBody: lines.join('\n'),
    pushTitle: `📋 ${isReassignment ? 'Task Assigned' : 'New Task'}: ${safe.taskNumber}`,
    notifBody: `${safe.title} • ${priorityLabel}${dueLabel ? ` • Due: ${dueLabel}` : ''}`,
  };
}

async function notifyTaskAssignee({ organizationId, safe, assigneeUser, actorEmployeeId, isReassignment = false }) {
  if (!safe.assignedToId || safe.assignedToId === actorEmployeeId || !assigneeUser?.id) return;

  const assignerName = safe.creator?.name || 'Manager';

  await notifyOrganizationUsers({
    organizationId,
    recipients: [
      {
        userId: assigneeUser.id,
        employeeId: safe.assignedToId,
        email: assigneeUser.email || null,
      },
    ],
    eventType: 'task.assigned',
    title: `${isReassignment ? 'Task assigned' : 'New task assigned'}: ${safe.taskNumber}`,
    body: isReassignment
      ? `You have been assigned "${safe.title}".`
      : `${assignerName} assigned "${safe.title}" to you.`,
    resourceType: 'task',
    resourceId: safe.id,
    actionUrl: `/workflow/tasks/${safe.id}`,
    sendEmail: false,
  });

  const senderEmployeeId = actorEmployeeId || safe.createdById;
  if (!senderEmployeeId || senderEmployeeId === safe.assignedToId) return;

  const { messageBody, pushTitle, notifBody } = formatTaskChatMessage(safe, assignerName, isReassignment);

  let createdMsgId = null;
  try {
    const createdMsg = await withTenantTransaction(organizationId, async (transaction) => {
      return OrgMessage.create(
        {
          organization_id: organizationId,
          channel_type: 'direct',
          sender_employee_id: senderEmployeeId,
          recipient_employee_id: safe.assignedToId,
          body: messageBody,
        },
        { transaction }
      );
    });
    createdMsgId = createdMsg?.id || null;

    const io = getSocketServer();
    if (io && createdMsg) {
      const payload = {
        id: createdMsg.id,
        organizationId,
        channelType: 'direct',
        senderEmployeeId,
        recipientEmployeeId: safe.assignedToId,
        body: messageBody,
        createdAt: createdMsg.createdAt || createdMsg.created_at || new Date(),
      };
      if (safe.creator?.userId) {
        io.to(`org:${organizationId}:user:${safe.creator.userId}`).emit('chat:message', payload);
      }
      io.to(`org:${organizationId}:user:${assigneeUser.id}`).emit('chat:message', payload);
    }
  } catch (err) {
    console.warn('[TaskAssignChat] Failed to save workflow OrgMessage:', err?.message);
  }

  await deliverDirectChatToMobile({
    organizationId,
    messageId: createdMsgId,
    senderEmployeeId,
    senderName: assignerName,
    recipientEmployeeId: safe.assignedToId,
    content: messageBody,
    pushTitle,
    notifBody,
    createdAt: new Date(),
  });
}

export async function createTask(tenant, auth, payload, meta = {}) {
  if (!tenant.employeeId) {
    throw new ForbiddenError('An active employee profile is required to create tasks');
  }

  if (payload.milestones) {
    validateMilestoneWeightsSum(payload.milestones);
  }

  const outcome = await withTenantTransaction(tenant.organizationId, async (transaction) => {
    if (payload.assignedTo) {
      const assignee = await Employee.findOne({
        where: { id: payload.assignedTo, organization_id: tenant.organizationId },
        transaction,
      });
      if (!assignee) throw new BadRequestError('Assigned employee not found in this organization');
      await assertCanAssignTaskToEmployee(tenant, assignee, transaction);
    }

    if (payload.departmentId) {
      const dept = await Department.findOne({
        where: { id: payload.departmentId, organization_id: tenant.organizationId },
        transaction,
      });
      if (!dept) throw new BadRequestError('Department not found in this organization');
    }

    if (payload.parentTaskId) {
      const parent = await Task.findOne({
        where: { id: payload.parentTaskId, organization_id: tenant.organizationId },
        transaction,
      });
      if (!parent) throw new BadRequestError('Parent task not found in this organization');
    }

    const settings = await OrganizationSettings.findOne({
      where: { organization_id: tenant.organizationId },
      transaction,
    });

    const taskNumber = await generateNextTaskNumber(tenant.organizationId, transaction);

    const task = await Task.create(
      {
        organization_id: tenant.organizationId,
        task_number: taskNumber,
        title: payload.title,
        description: payload.description || null,
        created_by: tenant.employeeId,
        assigned_to: payload.assignedTo || null,
        department_id: payload.departmentId || null,
        parent_task_id: payload.parentTaskId || null,
        priority: payload.priority || 'medium',
        status: 'assigned',
        visibility: payload.visibility || 'private',
        estimated_minutes: payload.estimatedMinutes ?? null,
        start_date: payload.startDate || null,
        due_date: payload.dueDate || null,
        progress: 0,
        requires_approval:
          payload.requiresApproval ?? settings?.default_task_requires_approval ?? true,
      },
      { transaction }
    );

    if (payload.assignedTo) {
      await TaskAssignmentHistory.create(
        {
          organization_id: tenant.organizationId,
          task_id: task.id,
          previous_employee_id: null,
          new_employee_id: payload.assignedTo,
          changed_by: tenant.employeeId,
          reason: 'Initial task assignment',
        },
        { transaction }
      );
    }

    if (payload.milestones?.length) {
      await TaskMilestone.bulkCreate(
        payload.milestones.map((m, index) => ({
          organization_id: tenant.organizationId,
          task_id: task.id,
          title: m.title,
          description: m.description || null,
          weight: m.weight,
          status: 'pending',
          sequence: m.sequence ?? index + 1,
          due_date: m.dueDate || null,
        })),
        { transaction }
      );
    }

    await AuditLog.create(
      {
        organization_id: tenant.organizationId,
        actor_user_id: auth.userId,
        action: 'TASK_CREATED',
        resource_type: 'task',
        resource_id: task.id,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
        metadata: { taskNumber, assignedTo: task.assigned_to },
      },
      { transaction }
    );

    await recordTaskActivity({
      organizationId: tenant.organizationId,
      taskId: task.id,
      actorEmployeeId: tenant.employeeId,
      activityType: 'task.created',
      entityType: 'task',
      entityId: task.id,
      summary: `Created task ${taskNumber}: ${payload.title}`,
      metadata: { priority: task.priority, assignedTo: task.assigned_to },
      transaction,
    });

    const full = await getAuthorizedTask(tenant.organizationId, task.id, tenant, transaction, true);
    return {
      safe: toSafeTask(full, true),
      assigneeUser: full.assignee?.user
        ? { id: full.assignee.user.id, email: full.assignee.user.email }
        : null,
    };
  });

  await notifyTaskAssignee({
    organizationId: tenant.organizationId,
    safe: outcome.safe,
    assigneeUser: outcome.assigneeUser,
    actorEmployeeId: tenant.employeeId,
    isReassignment: false,
  });

  return outcome.safe;
}

export async function updateTask(tenant, auth, taskId, payload, meta = {}) {
  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    const task = await getAuthorizedTask(tenant.organizationId, taskId, tenant, transaction, false);

    if (['completed', 'cancelled'].includes(task.status)) {
      throw new BadRequestError(`Cannot edit a ${task.status} task`);
    }

    if (payload.departmentId) {
      const dept = await Department.findOne({
        where: { id: payload.departmentId, organization_id: tenant.organizationId },
        transaction,
      });
      if (!dept) throw new BadRequestError('Department not found in this organization');
    }

    const updates = {};
    if (payload.title !== undefined) updates.title = payload.title;
    if (payload.description !== undefined) updates.description = payload.description;
    if (payload.departmentId !== undefined) updates.department_id = payload.departmentId;
    if (payload.priority !== undefined) updates.priority = payload.priority;
    if (payload.visibility !== undefined) updates.visibility = payload.visibility;
    if (payload.estimatedMinutes !== undefined) updates.estimated_minutes = payload.estimatedMinutes;
    if (payload.startDate !== undefined) updates.start_date = payload.startDate;
    if (payload.dueDate !== undefined) updates.due_date = payload.dueDate;
    if (payload.requiresApproval !== undefined) updates.requires_approval = payload.requiresApproval;

    await task.update(updates, { transaction });

    await AuditLog.create(
      {
        organization_id: tenant.organizationId,
        actor_user_id: auth.userId,
        action: 'TASK_UPDATED',
        resource_type: 'task',
        resource_id: task.id,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
        metadata: { updatedFields: Object.keys(updates) },
      },
      { transaction }
    );

    const full = await getAuthorizedTask(tenant.organizationId, task.id, tenant, transaction, true);
    return toSafeTask(full, true);
  });
}

export async function assignTask(tenant, auth, taskId, { assignedTo, reason }, meta = {}) {
  const outcome = await withTenantTransaction(tenant.organizationId, async (transaction) => {
    const task = await getAuthorizedTask(tenant.organizationId, taskId, tenant, transaction, false);
    if (['completed', 'cancelled'].includes(task.status)) {
      throw new BadRequestError(`Cannot reassign a ${task.status} task`);
    }

    if (assignedTo) {
      const emp = await Employee.findOne({
        where: { id: assignedTo, organization_id: tenant.organizationId },
        transaction,
      });
      if (!emp) throw new BadRequestError('Assignee employee not found in this organization');
      await assertCanAssignTaskToEmployee(tenant, emp, transaction);
    }

    const previousId = task.assigned_to;
    await task.update({ assigned_to: assignedTo }, { transaction });

    await TaskAssignmentHistory.create(
      {
        organization_id: tenant.organizationId,
        task_id: task.id,
        previous_employee_id: previousId,
        new_employee_id: assignedTo,
        changed_by: tenant.employeeId,
        reason: reason || null,
      },
      { transaction }
    );

    await AuditLog.create(
      {
        organization_id: tenant.organizationId,
        actor_user_id: auth.userId,
        action: 'TASK_ASSIGNED',
        resource_type: 'task',
        resource_id: task.id,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
        metadata: { previousEmployeeId: previousId, newEmployeeId: assignedTo },
      },
      { transaction }
    );

    const full = await getAuthorizedTask(tenant.organizationId, task.id, tenant, transaction, true);
    return {
      safe: toSafeTask(full, true),
      assigneeUser: full.assignee?.user
        ? { id: full.assignee.user.id, email: full.assignee.user.email }
        : null,
    };
  });

  await notifyTaskAssignee({
    organizationId: tenant.organizationId,
    safe: outcome.safe,
    assigneeUser: outcome.assigneeUser,
    actorEmployeeId: tenant.employeeId,
    isReassignment: true,
  });

  return outcome.safe;
}

export async function transitionTaskLifecycle(tenant, auth, taskId, action, payload = {}, meta = {}) {
  const outcome = await withTenantTransaction(tenant.organizationId, async (transaction) => {
    const task = await getAuthorizedTask(tenant.organizationId, taskId, tenant, transaction, false);

    if (action === 'accept') {
      if (!tenant.employeeId || task.assigned_to !== tenant.employeeId) {
        throw new ForbiddenError('Only the assigned employee can accept this task');
      }
      assertValidTransition(task.status, 'accepted');
      await task.update({ status: 'accepted' }, { transaction });
    } else if (action === 'start') {
      assertCanExecuteTask(task, tenant);
      assertValidTransition(task.status, 'in_progress');
      await task.update({ status: 'in_progress' }, { transaction });
    } else if (action === 'block') {
      assertCanExecuteTask(task, tenant);
      assertValidTransition(task.status, 'blocked');
      await task.update({ status: 'blocked' }, { transaction });
    } else if (action === 'unblock') {
      assertCanExecuteTask(task, tenant);
      assertValidTransition(task.status, 'in_progress');
      await task.update({ status: 'in_progress' }, { transaction });
    } else if (action === 'submit') {
      assertCanExecuteTask(task, tenant);
      assertValidTransition(task.status, 'submitted');
      await task.update({ status: 'submitted' }, { transaction });
    } else if (action === 'review') {
      assertCanReviewOrDecideTask(task, tenant);
      assertValidTransition(task.status, 'under_review');
      await task.update({ status: 'under_review' }, { transaction });
    } else if (action === 'approve') {
      assertCanReviewOrDecideTask(task, tenant);
      assertValidTransition(task.status, 'completed');
      const now = new Date();
      await task.update({ status: 'completed', completed_at: now }, { transaction });
      await TaskApproval.create(
        {
          organization_id: tenant.organizationId,
          task_id: task.id,
          reviewer_id: tenant.employeeId,
          status: 'approved',
          comments: payload.comments || null,
          reviewed_at: now,
        },
        { transaction }
      );
    } else if (action === 'reject') {
      assertCanReviewOrDecideTask(task, tenant);
      assertValidTransition(task.status, 'revision_requested');
      const now = new Date();
      await task.update({ status: 'revision_requested', completed_at: null }, { transaction });
      await TaskApproval.create(
        {
          organization_id: tenant.organizationId,
          task_id: task.id,
          reviewer_id: tenant.employeeId,
          status: 'revision_requested',
          comments: payload.comments,
          reviewed_at: now,
        },
        { transaction }
      );
      if (tenant.employeeId && payload.comments && String(payload.comments).trim()) {
        await TaskComment.create(
          {
            organization_id: tenant.organizationId,
            task_id: task.id,
            author_employee_id: tenant.employeeId,
            body: `Revision requested: ${String(payload.comments).trim()}`,
            mentions: task.assigned_to ? [task.assigned_to] : [],
          },
          { transaction }
        );
      }
    } else if (action === 'cancel') {
      assertValidTransition(task.status, 'cancelled');
      await task.update({ status: 'cancelled' }, { transaction });
    }

    await AuditLog.create(
      {
        organization_id: tenant.organizationId,
        actor_user_id: auth.userId,
        action: `TASK_${action.toUpperCase()}`,
        resource_type: 'task',
        resource_id: task.id,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
        metadata: { status: task.status, reason: payload.reason || payload.comments || null },
      },
      { transaction }
    );

    const activity = await recordTaskActivity({
      organizationId: tenant.organizationId,
      taskId: task.id,
      actorEmployeeId: tenant.employeeId,
      activityType: `task.${action}`,
      entityType: 'task',
      entityId: task.id,
      summary: `Task transitioned to '${task.status}' via ${action}`,
      metadata: { status: task.status, action },
      transaction,
    });

    const full = await getAuthorizedTask(tenant.organizationId, task.id, tenant, transaction, true);
    const partyIds = [task.assigned_to, task.created_by].filter(
      (id) => id && id !== tenant.employeeId
    );
    const partyEmps = partyIds.length
      ? await Employee.findAll({
          where: { id: partyIds, organization_id: tenant.organizationId },
          include: [{ model: User, as: 'user', attributes: ['id', 'email'] }],
          transaction,
        })
      : [];

    return {
      safe: toSafeTask(full, true),
      activity: {
        id: activity.id,
        taskId: task.id,
        activityType: activity.activity_type,
        summary: activity.summary,
        createdAt: activity.createdAt || activity.created_at || null,
      },
      recipients: partyEmps
        .filter((e) => e.user?.id)
        .map((e) => ({ userId: e.user.id, employeeId: e.id, email: e.user.email })),
    };
  });

  emitTaskActivity(tenant.organizationId, taskId, outcome.activity);

  if (outcome.recipients.length > 0) {
    await notifyOrganizationUsers({
      organizationId: tenant.organizationId,
      recipients: outcome.recipients,
      eventType: `task.${action}`,
      title: `Task ${outcome.safe.taskNumber}: ${action}`,
      body: `${outcome.safe.title} status is now '${outcome.safe.status}'.`,
      resourceType: 'task',
      resourceId: taskId,
      actionUrl: `/workflow/tasks/${taskId}`,
      sendEmail: false,
    });

    const trimmedDecisionComment = String(payload.comments || '').trim();
    if (
      tenant.employeeId &&
      (action === 'reject' ||
        (action === 'approve' &&
          trimmedDecisionComment &&
          trimmedDecisionComment.toLowerCase() !== 'approved'))
    ) {
      const mobilePrefix = action === 'reject' ? '🔄' : '✅';
      const noteText =
        action === 'reject'
          ? `Revision requested${trimmedDecisionComment ? `: ${trimmedDecisionComment}` : ''}`
          : `Approved: ${trimmedDecisionComment}`;

      await deliverTaskChatToMobile({
        organizationId: tenant.organizationId,
        taskId,
        taskNumber: outcome.safe.taskNumber,
        taskTitle: outcome.safe.title,
        senderEmployeeId: tenant.employeeId,
        senderUserId: auth.userId,
        senderName: null,
        recipientEmployeeIds: outcome.recipients.map((r) => r.employeeId),
        content: `${mobilePrefix} ${noteText}`,
        notifBody: noteText.slice(0, 160),
        createdAt: new Date(),
      });
    }
  }

  return outcome.safe;
}

export async function softDeleteTask(tenant, auth, taskId, meta = {}) {
  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    const task = await getAuthorizedTask(tenant.organizationId, taskId, tenant, transaction, false);
    await task.destroy({ transaction });

    await AuditLog.create(
      {
        organization_id: tenant.organizationId,
        actor_user_id: auth.userId,
        action: 'TASK_DELETED',
        resource_type: 'task',
        resource_id: task.id,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
      },
      { transaction }
    );

    return { deleted: true, id: taskId };
  });
}
