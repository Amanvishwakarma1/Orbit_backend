import crypto from 'node:crypto';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from '#s3-client';
import { getSignedUrl } from '#s3-presigner';
import { Op } from '#sequelize';
import { env } from '../../config/env.js';
import { s3InternalClient, s3PublicClient } from '../../config/s3.js';
import { deleteLocalFile, readLocalFile } from '../../utils/localStorage.js';
import {
  AuditLog,
  Department,
  Employee,
  OrgMessage,
  OrganizationMember,
  OrganizationSettings,
  RequirementAttachment,
  RequirementRecipient,
  RequirementResponse,
  Task,
  TaskRequirement,
  TaskWaitingPeriod,
  User,
} from '../../database/models/index.js';
import { withTenantTransaction } from '../../database/rlsContext.js';
import { enqueueEmail } from '../../queues/emailQueue.js';
import { getSocketServer } from '../../sockets/index.js';
import { BadRequestError, ForbiddenError, NotFoundError } from '../../utils/AppError.js';
import { sanitizeFilename, validateUploadedFileSignature } from '../../utils/fileSignature.js';
import { scanBufferForMalware } from '../../utils/malwareScanner.js';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination.js';
import {
  emitTaskActivity,
  notifyOrganizationUsers,
  recordTaskActivity,
} from '../notifications/notifications.service.js';
import { deliverDirectChatToMobile, deliverTaskChatToMobile } from '../messages/groupMobileFanout.js';
import {
  getAuthorizedTask,
  hasTaskCollaborationAccess,
} from '../tasks/tasks.service.js';
import { TERMINAL_REQUIREMENT_STATUSES } from './requirements.constants.js';

const EMP_USER_INCLUDE = (alias) => ({
  model: Employee,
  as: alias,
  attributes: ['id', 'employee_code', 'designation', 'manager_id', 'department_id'],
  include: [{ model: User, as: 'user', attributes: ['id', 'name', 'email'] }],
});

function toSafeEmployee(emp) {
  if (!emp) return null;
  return {
    id: emp.id,
    employeeCode: emp.employee_code,
    designation: emp.designation,
    name: emp.user?.name || null,
    email: emp.user?.email || null,
  };
}

function toSafeRequirement(reqRow) {
  return {
    id: reqRow.id,
    organizationId: reqRow.organization_id,
    taskId: reqRow.task_id,
    task: reqRow.task
      ? {
          id: reqRow.task.id,
          taskNumber: reqRow.task.task_number,
          title: reqRow.task.title,
          status: reqRow.task.status,
        }
      : null,
    requestedById: reqRow.requested_by,
    requester: toSafeEmployee(reqRow.requester),
    title: reqRow.title,
    description: reqRow.description,
    requestType: reqRow.request_type,
    targetDepartmentId: reqRow.target_department_id,
    targetDepartment: reqRow.targetDepartment
      ? { id: reqRow.targetDepartment.id, name: reqRow.targetDepartment.name }
      : null,
    status: reqRow.status,
    priority: reqRow.priority,
    isBlocking: reqRow.is_blocking,
    responseDueAt: reqRow.response_due_at,
    fulfilledAt: reqRow.fulfilled_at,
    recipients: (reqRow.recipients || []).map((rec) => ({
      id: rec.id,
      recipientEmployeeId: rec.recipient_employee_id,
      isPrimary: rec.is_primary,
      status: rec.status,
      respondedAt: rec.responded_at,
      seenAt: rec.seen_at || null,
      employee: toSafeEmployee(rec.recipient),
    })),
    responses: (reqRow.responses || []).map((res) => ({
      id: res.id,
      responseType: res.response_type,
      message: res.message,
      responder: toSafeEmployee(res.responder),
      createdAt: res.createdAt || res.created_at || null,
    })),
    attachments: (reqRow.attachments || []).map((att) => ({
      id: att.id,
      filename: att.filename,
      mimeType: att.mime_type,
      fileSize: Number(att.file_size),
      sha256Hash: att.sha256_hash,
      scanStatus: att.scan_status,
      uploader: toSafeEmployee(att.uploader),
      createdAt: att.createdAt || att.created_at || null,
    })),
    waitingPeriods: (reqRow.waitingPeriods || []).map((wp) => ({
      id: wp.id,
      startedAt: wp.started_at,
      endedAt: wp.ended_at,
      reason: wp.reason,
    })),
    createdAt: reqRow.createdAt || reqRow.created_at || null,
    updatedAt: reqRow.updatedAt || reqRow.updated_at || null,
  };
}

const REQUIREMENT_INCLUDES = [
  { model: Task, as: 'task', attributes: ['id', 'task_number', 'title', 'status', 'created_by', 'assigned_to'] },
  EMP_USER_INCLUDE('requester'),
  { model: Department, as: 'targetDepartment', attributes: ['id', 'name'] },
  { model: RequirementRecipient, as: 'recipients', include: [EMP_USER_INCLUDE('recipient')] },
  { model: RequirementResponse, as: 'responses', include: [EMP_USER_INCLUDE('responder')] },
  { model: RequirementAttachment, as: 'attachments', include: [EMP_USER_INCLUDE('uploader')] },
  { model: TaskWaitingPeriod, as: 'waitingPeriods' },
];

export async function getAuthorizedRequirement(organizationId, requirementId, tenant, transaction) {
  const reqRow = await TaskRequirement.findOne({
    where: { id: requirementId, organization_id: organizationId },
    include: REQUIREMENT_INCLUDES,
    order: [
      [{ model: RequirementResponse, as: 'responses' }, 'created_at', 'ASC'],
      [{ model: RequirementAttachment, as: 'attachments' }, 'created_at', 'DESC'],
    ],
    transaction,
  });

  if (!reqRow) {
    throw new NotFoundError('Requirement not found');
  }

  const canReadAll = tenant.role === 'organization_owner' || tenant.permissions?.has('task:read_all');
  const empId = tenant.employeeId;
  const isRecipient = (reqRow.recipients || []).some((r) => r.recipient_employee_id === empId);
  const isTaskParticipant =
    empId &&
    (reqRow.requested_by === empId ||
      reqRow.task?.assigned_to === empId ||
      reqRow.task?.created_by === empId);

  if (!canReadAll && !isRecipient && !isTaskParticipant) {
    const isTaskCollaborator =
      empId && reqRow.task_id
        ? await hasTaskCollaborationAccess(organizationId, reqRow.task_id, empId, transaction)
        : false;
    if (!isTaskCollaborator) {
      throw new ForbiddenError(
        'You are not authorized to access this requirement',
        'REQUIREMENT_ACCESS_DENIED'
      );
    }
  }

  return reqRow;
}

async function resolveRecipientsForRequirement(organizationId, payload, requesterEmp, task, transaction) {
  if (payload.requestType === 'employee') {
    if (!payload.recipientEmployeeIds?.length) {
      throw new BadRequestError('At least one recipient employee is required');
    }
    const uniqueIds = [...new Set(payload.recipientEmployeeIds)];
    const emps = await Employee.findAll({
      where: { id: { [Op.in]: uniqueIds }, organization_id: organizationId, employment_status: 'active' },
      include: [{ model: User, as: 'user', attributes: ['id', 'name', 'email'] }],
      transaction,
    });
    if (emps.length !== uniqueIds.length) {
      throw new BadRequestError('One or more recipient employees were not found or are inactive');
    }
    return emps;
  }

  if (payload.requestType === 'department') {
    if (!payload.targetDepartmentId) {
      throw new BadRequestError('Target department is required for department requests');
    }
    const dept = await Department.findOne({
      where: { id: payload.targetDepartmentId, organization_id: organizationId, status: 'active' },
      transaction,
    });
    if (!dept) {
      throw new BadRequestError('Target department not found or inactive');
    }

    const where = {
      organization_id: organizationId,
      employment_status: 'active',
    };

    if (payload.recipientEmployeeIds?.length) {
      where.id = { [Op.in]: [...new Set(payload.recipientEmployeeIds)] };
    } else {
      const orClauses = [{ department_id: dept.id }];
      if (dept.manager_employee_id) {
        orClauses.push({ id: dept.manager_employee_id });
      }
      where[Op.or] = orClauses;
    }

    const emps = await Employee.findAll({
      where,
      include: [{ model: User, as: 'user', attributes: ['id', 'name', 'email'] }],
      transaction,
    });

    if (emps.length === 0) {
      throw new BadRequestError(
        'Target department has no active employees to receive this requirement',
        [],
        'DEPARTMENT_HAS_NO_RECIPIENTS'
      );
    }
    return emps;
  }

  // requestType === 'manager'
  const candidateIds = new Set(payload.recipientEmployeeIds || []);
  if (candidateIds.size === 0) {
    if (requesterEmp.manager_id) candidateIds.add(requesterEmp.manager_id);
    if (task?.created_by && task.created_by !== requesterEmp.id) candidateIds.add(task.created_by);
  }
  if (candidateIds.size === 0) {
    const managerMembers = await OrganizationMember.findAll({
      where: {
        organization_id: organizationId,
        status: 'active',
        role: { [Op.in]: ['organization_owner', 'organization_admin', 'department_manager', 'line_manager'] },
      },
      attributes: ['user_id'],
      transaction,
    });
    const managerUserIds = managerMembers.map((m) => m.user_id).filter(Boolean);
    if (managerUserIds.length > 0) {
      const mgrEmps = await Employee.findAll({
        where: {
          organization_id: organizationId,
          user_id: { [Op.in]: managerUserIds },
          employment_status: 'active',
        },
        attributes: ['id'],
        transaction,
      });
      for (const me of mgrEmps) {
        if (me.id !== requesterEmp.id) candidateIds.add(me.id);
      }
    }
  }
  if (candidateIds.size === 0) {
    throw new BadRequestError('No designated manager found; specify recipientEmployeeIds');
  }

  const emps = await Employee.findAll({
    where: {
      id: { [Op.in]: [...candidateIds] },
      organization_id: organizationId,
      employment_status: 'active',
    },
    include: [{ model: User, as: 'user', attributes: ['id', 'name', 'email'] }],
    transaction,
  });

  if (emps.length === 0) {
    throw new BadRequestError('No active manager recipients found');
  }
  return emps;
}

async function notifyRequirementParties({
  requirement,
  task,
  recipients,
  eventLabel,
  actorEmployeeId = null,
  customSummary = null,
  activityTypeOverride = null,
  metadataExtra = {},
  skipMobileDelivery = false,
  mobileAttachment = null,
}) {
  const emailAddresses = new Set();
  const inAppRecipients = [];
  const seenInAppEmpIds = new Set();
  const mobileRecipientIds = new Set();

  const addInAppRecipient = (userId, employeeId) => {
    if (!employeeId || (actorEmployeeId && employeeId === actorEmployeeId)) return;
    mobileRecipientIds.add(String(employeeId));
    if (!userId || seenInAppEmpIds.has(String(employeeId))) return;
    seenInAppEmpIds.add(String(employeeId));
    inAppRecipients.push({ userId, employeeId, email: null });
  };

  for (const r of recipients || []) {
    const empId = r.recipient_employee_id || r.id;
    if (actorEmployeeId && empId === actorEmployeeId) continue;
    if (r.user?.email) emailAddresses.add(r.user.email);
    if (r.recipient?.user?.email) emailAddresses.add(r.recipient.user.email);
    const uid = r.user?.id || r.recipient?.user?.id;
    addInAppRecipient(uid, empId);
  }
  if (task?.creator?.user?.email && task.created_by !== actorEmployeeId) {
    emailAddresses.add(task.creator.user.email);
  }
  if (task?.created_by && task.created_by !== actorEmployeeId) {
    addInAppRecipient(task?.creator?.user?.id || null, task.created_by);
  }
  if (task?.assigned_to && task.assigned_to !== actorEmployeeId) {
    addInAppRecipient(task?.assignee?.user?.id || null, task.assigned_to);
  }
  if (requirement?.requester?.user?.email && requirement.requested_by !== actorEmployeeId) {
    emailAddresses.add(requirement.requester.user.email);
  }
  if (requirement?.requested_by && requirement.requested_by !== actorEmployeeId) {
    addInAppRecipient(requirement?.requester?.user?.id || null, requirement.requested_by);
  }

  const contextTag = task?.task_number || 'Dependency';
  for (const to of emailAddresses) {
    await enqueueEmail({
      to,
      subject: `[${contextTag}] Requirement ${eventLabel}: ${requirement.title}`,
      text: customSummary || `Requirement "${requirement.title}" status is now ${requirement.status}.`,
      html: `<p>Requirement <strong>${requirement.title}</strong> (${task?.task_number || 'General request'}) is now <code>${requirement.status}</code>.</p>`,
    });
  }

  if (requirement?.organization_id && requirement?.task_id) {
    const actRow = await recordTaskActivity({
      organizationId: requirement.organization_id,
      taskId: requirement.task_id,
      actorEmployeeId: actorEmployeeId || requirement.requested_by || null,
      activityType: activityTypeOverride || `requirement.${String(requirement.status)}`,
      entityType: 'task_requirement',
      entityId: requirement.id,
      summary:
        customSummary ||
        `Requirement "${requirement.title}" ${String(eventLabel).toLowerCase()} (${requirement.status})`,
      metadata: {
        requirementId: requirement.id,
        requirementTitle: requirement.title,
        status: requirement.status,
        ...metadataExtra,
      },
    }).catch(() => null);

    if (actRow) {
      emitTaskActivity(requirement.organization_id, requirement.task_id, {
        id: actRow.id,
        organizationId: actRow.organization_id,
        taskId: actRow.task_id,
        actorEmployeeId: actRow.actor_employee_id,
        activityType: actRow.activity_type,
        entityType: actRow.entity_type,
        entityId: actRow.entity_id,
        summary: actRow.summary,
        metadata: actRow.metadata || {},
        createdAt: actRow.createdAt || actRow.created_at || null,
      });
    }

    getSocketServer()
      ?.to(`org:${requirement.organization_id}:task:${requirement.task_id}`)
      ?.emit('requirement:updated', {
        taskId: requirement.task_id,
        requirementId: requirement.id,
        status: requirement.status,
      });
  }

  const actionUrl = task?.id
    ? `/workflow/tasks/${task.id}?tab=comments&req=${requirement.id}`
    : '/workflow/requirements';

  if (requirement?.organization_id && inAppRecipients.length > 0) {
    await notifyOrganizationUsers({
      organizationId: requirement.organization_id,
      recipients: inAppRecipients,
      eventType: activityTypeOverride || `requirement.${String(requirement.status)}`,
      title: `Dependency ${eventLabel}: ${requirement.title}`,
      body:
        customSummary ||
        (task?.task_number
          ? `Status is now ${requirement.status} on ${task.task_number}.`
          : `${requirement.requester?.user?.name || 'A teammate'} updated dependency request (${requirement.status}).`),
      resourceType: 'task_requirement',
      resourceId: requirement.id,
      actionUrl,
      metadata: {
        requirementId: requirement.id,
        taskId: task?.id || null,
      },
      sendEmail: false,
    });
  }

  if (
    !skipMobileDelivery &&
    requirement?.organization_id &&
    actorEmployeeId &&
    mobileRecipientIds.size > 0
  ) {
    const summaryText =
      String(customSummary || '').trim() ||
      `Status is now ${requirement.status}`;
    const mobileContent = `🔗 Dependency ${eventLabel}: "${requirement.title}"\n${summaryText}`;

    await deliverTaskChatToMobile({
      organizationId: requirement.organization_id,
      taskId: task?.id || null,
      taskNumber: task?.task_number || 'Dependency',
      taskTitle: task?.title || null,
      messageId: metadataExtra?.responseId || metadataExtra?.attachmentId || null,
      senderEmployeeId: actorEmployeeId,
      senderName: null,
      recipientEmployeeIds: [...mobileRecipientIds],
      content: mobileContent,
      notifBody: `${eventLabel}: "${requirement.title}" — ${summaryText}`.slice(0, 160),
      attachment: mobileAttachment,
      createdAt: new Date(),
    });
  }
}

export async function createRequirement(tenant, auth, taskIdInput, payload, meta = {}) {
  if (!tenant.employeeId) {
    throw new ForbiddenError('Employee profile required to raise requirements');
  }

  const taskId = taskIdInput || payload.taskId || null;

  const result = await withTenantTransaction(tenant.organizationId, async (transaction) => {
    const task = taskId
      ? await getAuthorizedTask(tenant.organizationId, taskId, tenant, transaction, false)
      : null;
    const requesterEmp = await Employee.findOne({
      where: { id: tenant.employeeId, organization_id: tenant.organizationId },
      transaction,
    });

    const resolvedEmployees = await resolveRecipientsForRequirement(
      tenant.organizationId,
      payload,
      requesterEmp,
      task,
      transaction
    );

    const reqRow = await TaskRequirement.create(
      {
        organization_id: tenant.organizationId,
        task_id: task ? task.id : null,
        requested_by: tenant.employeeId,
        title: payload.title,
        description: payload.description || null,
        request_type: payload.requestType || 'employee',
        target_department_id: payload.targetDepartmentId || null,
        status: 'pending',
        priority: payload.priority || 'medium',
        is_blocking: task ? (payload.isBlocking ?? true) : false,
        response_due_at: payload.responseDueAt || null,
      },
      { transaction }
    );

    const primaryId = payload.primaryRecipientId || resolvedEmployees[0].id;
    await RequirementRecipient.bulkCreate(
      resolvedEmployees.map((emp) => ({
        organization_id: tenant.organizationId,
        requirement_id: reqRow.id,
        recipient_employee_id: emp.id,
        is_primary: emp.id === primaryId,
        status: 'pending',
      })),
      { transaction }
    );

    if (task && reqRow.is_blocking) {
      await TaskWaitingPeriod.create(
        {
          organization_id: tenant.organizationId,
          task_id: task.id,
          requirement_id: reqRow.id,
          started_at: new Date(),
          reason: `Waiting on requirement: ${reqRow.title}`,
        },
        { transaction }
      );
    }

    await AuditLog.create(
      {
        organization_id: tenant.organizationId,
        actor_user_id: auth.userId,
        action: 'REQUIREMENT_CREATED',
        resource_type: 'task_requirement',
        resource_id: reqRow.id,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
        metadata: {
          taskId: task?.id || null,
          requestType: payload.requestType || 'employee',
          recipientCount: resolvedEmployees.length,
        },
      },
      { transaction }
    );

    const full = await getAuthorizedRequirement(tenant.organizationId, reqRow.id, tenant, transaction);
    return { full, task, resolvedEmployees };
  });

  const taggedSummaryNames = result.resolvedEmployees
    .map((e) => e.user?.name)
    .filter(Boolean);

  await notifyRequirementParties({
    requirement: result.full,
    task: result.task,
    recipients: result.resolvedEmployees,
    eventLabel: 'Raised',
    actorEmployeeId: tenant.employeeId,
    activityTypeOverride: 'requirement.created',
    customSummary: taggedSummaryNames.length
      ? `Requested dependency "${result.full.title}" from ${taggedSummaryNames.map((n) => `@${n}`).join(', ')}`
      : `Requested dependency "${result.full.title}"`,
    metadataExtra: {
      taggedEmployeeIds: result.resolvedEmployees.map((e) => e.id),
      taggedEmployeeNames: taggedSummaryNames,
    },
  });

  return toSafeRequirement(result.full);
}

export async function listRequirements(tenant, query = {}) {
  const { page, limit, offset } = parsePagination(query);

  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    const where = { organization_id: tenant.organizationId };
    if (query.taskId) where.task_id = query.taskId;
    if (query.status) where.status = query.status;
    if (query.priority) where.priority = query.priority;
    if (query.requestType) where.request_type = query.requestType;

    if (query.overdue === 'true') {
      where.response_due_at = { [Op.lt]: new Date() };
      where.status = { [Op.notIn]: [...TERMINAL_REQUIREMENT_STATUSES] };
    }

    const canReadAll = tenant.role === 'organization_owner' || tenant.permissions?.has('task:read_all');
    const empId = tenant.employeeId;

    if (query.scope === 'raised_by_me') {
      where.requested_by = empId;
    } else if (query.scope === 'assigned_to_me' || (!canReadAll && !query.taskId)) {
      const recipientReqs = await RequirementRecipient.findAll({
        where: { organization_id: tenant.organizationId, recipient_employee_id: empId || null },
        attributes: ['requirement_id'],
        transaction,
      });
      const recReqIds = recipientReqs.map((r) => r.requirement_id);

      if (query.scope === 'assigned_to_me') {
        where.id = { [Op.in]: recReqIds.length ? recReqIds : ['00000000-0000-0000-0000-000000000000'] };
      } else {
        const myTasks = await Task.findAll({
          where: {
            organization_id: tenant.organizationId,
            [Op.or]: [{ assigned_to: empId || null }, { created_by: empId || null }],
          },
          attributes: ['id'],
          transaction,
        });
        const myTaskIds = myTasks.map((t) => t.id);

        where[Op.or] = [
          { requested_by: empId || null },
          ...(recReqIds.length ? [{ id: { [Op.in]: recReqIds } }] : []),
          ...(myTaskIds.length ? [{ task_id: { [Op.in]: myTaskIds } }] : []),
        ];
      }
    } else if (!canReadAll && query.taskId) {
      // If querying a specific task without task:read_all, filter to authorized requirements only
      const recipientReqs = await RequirementRecipient.findAll({
        where: { organization_id: tenant.organizationId, recipient_employee_id: empId || null },
        attributes: ['requirement_id'],
        transaction,
      });
      const recReqIds = recipientReqs.map((r) => r.requirement_id);
      const taskRow = await Task.findOne({
        where: { id: query.taskId, organization_id: tenant.organizationId },
        attributes: ['id', 'assigned_to', 'created_by'],
        transaction,
      });
      const isTaskMember = taskRow && (taskRow.assigned_to === empId || taskRow.created_by === empId);
      if (!isTaskMember) {
        where[Op.or] = [
          { requested_by: empId || null },
          { id: { [Op.in]: recReqIds.length ? recReqIds : ['00000000-0000-0000-0000-000000000000'] } },
        ];
      }
    }

    const { rows, count } = await TaskRequirement.findAndCountAll({
      where,
      include: [
        { model: Task, as: 'task', attributes: ['id', 'task_number', 'title', 'status'] },
        EMP_USER_INCLUDE('requester'),
        { model: Department, as: 'targetDepartment', attributes: ['id', 'name'] },
      ],
      order: [['created_at', 'DESC']],
      limit,
      offset,
      transaction,
    });

    const reqIds = rows.map((r) => r.id);
    const recipientsByReq = new Map();
    const responsesByReq = new Map();
    const attachmentsByReq = new Map();
    const waitingByReq = new Map();

    if (reqIds.length > 0) {
      const recs = await RequirementRecipient.findAll({
        where: { organization_id: tenant.organizationId, requirement_id: { [Op.in]: reqIds } },
        include: [EMP_USER_INCLUDE('recipient')],
        transaction,
      });
      for (const r of recs) {
        if (!recipientsByReq.has(r.requirement_id)) recipientsByReq.set(r.requirement_id, []);
        recipientsByReq.get(r.requirement_id).push(r);
      }

      const resps = await RequirementResponse.findAll({
        where: { organization_id: tenant.organizationId, requirement_id: { [Op.in]: reqIds } },
        include: [EMP_USER_INCLUDE('responder')],
        order: [['created_at', 'ASC']],
        transaction,
      });
      for (const resp of resps) {
        if (!responsesByReq.has(resp.requirement_id)) responsesByReq.set(resp.requirement_id, []);
        responsesByReq.get(resp.requirement_id).push(resp);
      }

      const atts = await RequirementAttachment.findAll({
        where: { organization_id: tenant.organizationId, requirement_id: { [Op.in]: reqIds } },
        include: [EMP_USER_INCLUDE('uploader')],
        order: [['created_at', 'DESC']],
        transaction,
      });
      for (const att of atts) {
        if (!attachmentsByReq.has(att.requirement_id)) attachmentsByReq.set(att.requirement_id, []);
        attachmentsByReq.get(att.requirement_id).push(att);
      }

      const waits = await TaskWaitingPeriod.findAll({
        where: { organization_id: tenant.organizationId, requirement_id: { [Op.in]: reqIds } },
        transaction,
      });
      for (const w of waits) {
        if (!waitingByReq.has(w.requirement_id)) waitingByReq.set(w.requirement_id, []);
        waitingByReq.get(w.requirement_id).push(w);
      }
    }

    const items = rows.map((r) => {
      r.recipients = recipientsByReq.get(r.id) || [];
      r.responses = responsesByReq.get(r.id) || [];
      r.attachments = attachmentsByReq.get(r.id) || [];
      r.waitingPeriods = waitingByReq.get(r.id) || [];
      return toSafeRequirement(r);
    });

    return {
      items,
      meta: buildPaginationMeta({ total: count, page, limit }),
    };
  });
}

export async function getRequirementDetails(tenant, requirementId) {
  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    const reqRow = await getAuthorizedRequirement(tenant.organizationId, requirementId, tenant, transaction);
    return toSafeRequirement(reqRow);
  });
}

export async function respondToRequirement(tenant, auth, requirementId, payload, meta = {}) {
  const mentionIds = [...new Set(payload.mentionEmployeeIds || [])].filter(Boolean);

  const result = await withTenantTransaction(tenant.organizationId, async (transaction) => {
    const reqRow = await getAuthorizedRequirement(tenant.organizationId, requirementId, tenant, transaction);
    if (TERMINAL_REQUIREMENT_STATUSES.has(reqRow.status)) {
      throw new BadRequestError(`Cannot respond to a ${reqRow.status} requirement`);
    }

    const empId = tenant.employeeId;
    const recipientRow = (reqRow.recipients || []).find((r) => r.recipient_employee_id === empId);
    const isManager = tenant.role === 'organization_owner' || tenant.permissions?.has('task:manage');
    const isRequester = reqRow.requested_by === empId;

    const statusMap = {
      accept: 'accepted',
      reject: 'rejected',
      clarification_request: 'clarification_requested',
      fulfill: 'fulfilled',
    };

    const nextStatus = statusMap[payload.responseType];

    if (nextStatus && !recipientRow && !isManager) {
      throw new ForbiddenError('Only a designated recipient or manager can change requirement status');
    }
    if (payload.responseType === 'clarification_reply' && !isRequester && !isManager) {
      throw new ForbiddenError('Only the requester or manager can reply to a clarification request');
    }

    let mentionedEmployees = [];
    if (mentionIds.length > 0) {
      mentionedEmployees = await Employee.findAll({
        where: {
          id: { [Op.in]: mentionIds },
          organization_id: tenant.organizationId,
          employment_status: 'active',
        },
        include: [{ model: User, as: 'user', attributes: ['id', 'name', 'email'] }],
        transaction,
      });
      if (mentionedEmployees.length !== mentionIds.length) {
        throw new BadRequestError(
          'One or more tagged employees were not found or are inactive',
          [],
          'INVALID_MENTION_EMPLOYEE'
        );
      }

      const existingRecSet = new Set(
        (reqRow.recipients || []).map((r) => r.recipient_employee_id)
      );
      const newlyAddedRecipients = mentionedEmployees.filter((m) => !existingRecSet.has(m.id));
      if (newlyAddedRecipients.length > 0) {
        await RequirementRecipient.bulkCreate(
          newlyAddedRecipients.map((emp) => ({
            organization_id: tenant.organizationId,
            requirement_id: reqRow.id,
            recipient_employee_id: emp.id,
            is_primary: false,
            status: 'pending',
          })),
          { transaction }
        );
      }
    }

    if (payload.transferToEmployeeId) {
      if (!recipientRow) {
        throw new ForbiddenError('Only the tagged recipient can transfer this requirement');
      }
      if (payload.transferToEmployeeId === empId) {
        throw new BadRequestError('Cannot transfer a requirement to yourself');
      }
      const targetEmp = await Employee.findOne({
        where: {
          id: payload.transferToEmployeeId,
          organization_id: tenant.organizationId,
          employment_status: 'active',
        },
        include: [{ model: User, as: 'user', attributes: ['id', 'name', 'email'] }],
        transaction,
      });
      if (!targetEmp) {
        throw new BadRequestError('Target employee for transfer was not found or is inactive');
      }

      const existingTargetRec = (reqRow.recipients || []).find(
        (r) => r.recipient_employee_id === targetEmp.id
      );
      if (!existingTargetRec) {
        await RequirementRecipient.create(
          {
            organization_id: tenant.organizationId,
            requirement_id: reqRow.id,
            recipient_employee_id: targetEmp.id,
            is_primary: Boolean(recipientRow.is_primary),
            status: 'pending',
          },
          { transaction }
        );
      } else if (recipientRow.is_primary && !existingTargetRec.is_primary) {
        await existingTargetRec.update({ is_primary: true }, { transaction });
      }
      await recipientRow.destroy({ transaction });
      if (!mentionedEmployees.some((m) => m.id === targetEmp.id)) {
        mentionedEmployees.push(targetEmp);
      }
    }

    const now = new Date();
    const responseRow = await RequirementResponse.create(
      {
        organization_id: tenant.organizationId,
        requirement_id: reqRow.id,
        recipient_employee_id: empId,
        response_type: payload.responseType,
        message: payload.message,
      },
      { transaction }
    );

    if (nextStatus) {
      await reqRow.update(
        {
          status: nextStatus,
          ...(nextStatus === 'fulfilled' ? { fulfilled_at: now } : {}),
        },
        { transaction }
      );

      if (recipientRow) {
        await recipientRow.update({ status: nextStatus, responded_at: now }, { transaction });
      }

      if (TERMINAL_REQUIREMENT_STATUSES.has(nextStatus)) {
        await TaskWaitingPeriod.update(
          { ended_at: now },
          {
            where: {
              organization_id: tenant.organizationId,
              requirement_id: reqRow.id,
              ended_at: null,
            },
            transaction,
          }
        );
      }
    }

    await AuditLog.create(
      {
        organization_id: tenant.organizationId,
        actor_user_id: auth.userId,
        action: `REQUIREMENT_${payload.responseType.toUpperCase()}`,
        resource_type: 'task_requirement',
        resource_id: reqRow.id,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
        metadata: {
          status: nextStatus || reqRow.status,
          mentionEmployeeIds: mentionIds,
        },
      },
      { transaction }
    );

    const full = await getAuthorizedRequirement(tenant.organizationId, reqRow.id, tenant, transaction);
    return { full, responseId: responseRow.id, mentionedEmployees };
  });

  const actionLabels = {
    fulfill: 'Fulfilled',
    reject: 'Declined',
    accept: 'Accepted',
    clarification_request: 'Requested Clarification',
    clarification_reply: 'Clarification Replied',
    comment: 'Replied',
  };
  const taggedNames = result.mentionedEmployees.map((e) => e.user?.name).filter(Boolean);
  const tagNote = taggedNames.length > 0 ? ` (tagged ${taggedNames.map((n) => `@${n}`).join(', ')})` : '';

  await notifyRequirementParties({
    requirement: result.full,
    task: result.full.task,
    recipients: [...(result.full.recipients || []), ...result.mentionedEmployees],
    eventLabel: actionLabels[payload.responseType] || result.full.status,
    actorEmployeeId: tenant.employeeId,
    activityTypeOverride: `requirement.${payload.responseType}`,
    customSummary: `${payload.message}${tagNote}`,
    metadataExtra: {
      responseId: result.responseId,
      responseType: payload.responseType,
      responseMessage: payload.message,
      taggedEmployeeIds: mentionIds,
      taggedEmployeeNames: taggedNames,
    },
    skipMobileDelivery: Boolean(payload.sendToChat),
  });

  if (payload.sendToChat && tenant.employeeId) {
    await sendRequirementReminderToChat({
      organizationId: tenant.organizationId,
      senderEmployeeId: tenant.employeeId,
      senderUserId: auth.userId,
      requirement: result.full,
      recipients: result.full.recipients || [],
      mentionedEmployees: result.mentionedEmployees || [],
      message: payload.message,
    });
  }

  return toSafeRequirement(result.full);
}

async function sendRequirementReminderToChat({
  organizationId,
  senderEmployeeId,
  senderUserId,
  requirement,
  recipients,
  mentionedEmployees,
  message,
}) {
  const targetByEmpId = new Map();
  for (const rec of recipients || []) {
    const empId = rec.recipient_employee_id;
    const userId = rec.employee?.user?.id || rec.employee?.user_id || null;
    if (empId && empId !== senderEmployeeId) {
      targetByEmpId.set(empId, userId);
    }
  }
  for (const emp of mentionedEmployees || []) {
    if (emp.id && emp.id !== senderEmployeeId && !targetByEmpId.has(emp.id)) {
      targetByEmpId.set(emp.id, emp.user?.id || emp.user_id || null);
    }
  }

  if (targetByEmpId.size === 0) return;

  const senderEmp = await Employee.findOne({
    where: { id: senderEmployeeId, organization_id: organizationId },
    include: [{ model: User, as: 'user', attributes: ['id', 'name'] }],
  });
  const senderName = senderEmp?.user?.name || requirement.requester?.user?.name || 'Teammate';
  const descLine = requirement.description ? `\n${requirement.description}` : '';
  const chatBody = `🔔 Reminder: "${requirement.title}"${descLine}\n${message}`;
  const io = getSocketServer();

  for (const [recipientEmployeeId, recipientUserId] of targetByEmpId.entries()) {
    let createdMsg = null;
    try {
      createdMsg = await withTenantTransaction(organizationId, async (transaction) =>
        OrgMessage.create(
          {
            organization_id: organizationId,
            channel_type: 'direct',
            sender_employee_id: senderEmployeeId,
            recipient_employee_id: recipientEmployeeId,
            body: chatBody,
          },
          { transaction }
        )
      );

      if (io && createdMsg) {
        const socketPayload = {
          id: createdMsg.id,
          organizationId,
          channelType: 'direct',
          senderEmployeeId,
          recipientEmployeeId,
          body: chatBody,
          createdAt: createdMsg.createdAt || createdMsg.created_at || new Date(),
        };
        if (senderUserId) {
          io.to(`org:${organizationId}:user:${senderUserId}`).emit('chat:message', socketPayload);
        }
        if (recipientUserId) {
          io.to(`org:${organizationId}:user:${recipientUserId}`).emit('chat:message', socketPayload);
        }
      }
    } catch (err) {
      console.warn('[RequirementReminderChat] Failed to save OrgMessage:', err?.message);
    }

    try {
      await deliverDirectChatToMobile({
        organizationId,
        messageId: createdMsg?.id || null,
        senderEmployeeId,
        senderName,
        recipientEmployeeId,
        content: chatBody,
        pushTitle: `Reminder from ${senderName}`,
        notifBody: `Reminder: ${requirement.title}`,
        createdAt: new Date(),
      });
    } catch (err) {
      console.warn('[RequirementReminderChat] Failed mobile delivery:', err?.message);
    }
  }
}

export async function fulfilRequirement(
  tenant,
  auth,
  requirementId,
  message,
  meta = {},
  mentionEmployeeIds = []
) {
  return respondToRequirement(
    tenant,
    auth,
    requirementId,
    {
      responseType: 'fulfill',
      message: message || 'Requirement fulfilled',
      mentionEmployeeIds,
    },
    meta
  );
}

export async function cancelRequirement(tenant, auth, requirementId, reason, meta = {}) {
  const result = await withTenantTransaction(tenant.organizationId, async (transaction) => {
    const reqRow = await getAuthorizedRequirement(tenant.organizationId, requirementId, tenant, transaction);
    const isManager = tenant.role === 'organization_owner' || tenant.permissions?.has('task:manage');
    if (reqRow.requested_by !== tenant.employeeId && !isManager) {
      throw new ForbiddenError('Only the requester or an authorized manager can cancel this requirement');
    }
    if (TERMINAL_REQUIREMENT_STATUSES.has(reqRow.status)) {
      throw new BadRequestError(`Cannot cancel a ${reqRow.status} requirement`);
    }

    const now = new Date();
    await reqRow.update({ status: 'cancelled' }, { transaction });
    await RequirementRecipient.update(
      { status: 'cancelled' },
      { where: { organization_id: tenant.organizationId, requirement_id: reqRow.id }, transaction }
    );
    await TaskWaitingPeriod.update(
      { ended_at: now },
      {
        where: {
          organization_id: tenant.organizationId,
          requirement_id: reqRow.id,
          ended_at: null,
        },
        transaction,
      }
    );

    if (reason) {
      await RequirementResponse.create(
        {
          organization_id: tenant.organizationId,
          requirement_id: reqRow.id,
          recipient_employee_id: tenant.employeeId,
          response_type: 'comment',
          message: `Cancelled: ${reason}`,
        },
        { transaction }
      );
    }

    await AuditLog.create(
      {
        organization_id: tenant.organizationId,
        actor_user_id: auth.userId,
        action: 'REQUIREMENT_CANCELLED',
        resource_type: 'task_requirement',
        resource_id: reqRow.id,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
      },
      { transaction }
    );

    return getAuthorizedRequirement(tenant.organizationId, reqRow.id, tenant, transaction);
  });

  return toSafeRequirement(result);
}

export async function initiateAttachmentUpload(tenant, requirementId, payload) {
  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    await getAuthorizedRequirement(tenant.organizationId, requirementId, tenant, transaction);

    const settings = await OrganizationSettings.findOne({
      where: { organization_id: tenant.organizationId },
      transaction,
    });
    const maxBytes = Number(settings?.max_file_size_bytes || env.MAX_FILE_SIZE_BYTES);
    if (payload.fileSize > maxBytes) {
      throw new BadRequestError(`File size exceeds organization limit of ${maxBytes} bytes`, [], 'FILE_TOO_LARGE');
    }

    const safeName = sanitizeFilename(payload.filename);
    const storageKey = `orgs/${tenant.organizationId}/requirements/${requirementId}/${crypto.randomUUID()}_${safeName}`;

    const uploadUrl =
      env.STORAGE_DRIVER === 'local'
        ? `/api/workflow/v1/local-storage/upload?key=${encodeURIComponent(storageKey)}`
        : await getSignedUrl(
            s3PublicClient,
            new PutObjectCommand({
              Bucket: env.S3_BUCKET,
              Key: storageKey,
              ContentType: payload.mimeType,
            }),
            { expiresIn: 300 }
          );
    return {
      storageKey,
      uploadUrl,
      expiresInSeconds: 300,
    };
  });
}

export async function confirmAttachmentUpload(tenant, auth, requirementId, payload, meta = {}) {
  const expectedPrefix = `orgs/${tenant.organizationId}/requirements/${requirementId}/`;
  if (!payload.storageKey.startsWith(expectedPrefix)) {
    throw new ForbiddenError('Invalid storage key for this organization and requirement');
  }

  // Fetch uploaded object from local storage or S3/MinIO to verify integrity, signature, and malware safety
  let buffer;
  try {
    if (env.STORAGE_DRIVER === 'local') {
      buffer = await readLocalFile(payload.storageKey);
    } else {
      const obj = await s3InternalClient.send(
        new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: payload.storageKey })
      );
      const chunks = [];
      for await (const chunk of obj.Body) {
        chunks.push(chunk);
      }
      buffer = Buffer.concat(chunks);
    }
  } catch {
    throw new BadRequestError('Uploaded object was not found in storage', [], 'UPLOAD_OBJECT_MISSING');
  }

  const removeUploadedObject = async () => {
    if (env.STORAGE_DRIVER === 'local') {
      await deleteLocalFile(payload.storageKey);
    } else {
      await s3InternalClient.send(
        new DeleteObjectCommand({ Bucket: env.S3_BUCKET, Key: payload.storageKey })
      );
    }
  };

  const sha256Hash = crypto.createHash('sha256').update(buffer).digest('hex');
  if (payload.expectedSha256 && payload.expectedSha256.toLowerCase() !== sha256Hash) {
    await removeUploadedObject();
    throw new BadRequestError('SHA-256 checksum verification failed', [], 'CHECKSUM_MISMATCH');
  }

  let validated;
  try {
    validated = await validateUploadedFileSignature(buffer, payload.filename, payload.mimeType);
  } catch (err) {
    await removeUploadedObject();
    throw err;
  }

  const scanResult = await scanBufferForMalware(buffer);
  if (scanResult.status !== 'clean') {
    await removeUploadedObject();
    throw new BadRequestError(
      `File rejected by malware scanner (${scanResult.detail})`,
      [],
      'MALWARE_DETECTED'
    );
  }

  const outcome = await withTenantTransaction(tenant.organizationId, async (transaction) => {
    const reqRow = await getAuthorizedRequirement(tenant.organizationId, requirementId, tenant, transaction);

    const attachment = await RequirementAttachment.create(
      {
        organization_id: tenant.organizationId,
        requirement_id: requirementId,
        uploaded_by: tenant.employeeId,
        storage_key: payload.storageKey,
        filename: sanitizeFilename(payload.filename),
        mime_type: validated.detectedMime,
        file_size: buffer.length,
        sha256_hash: sha256Hash,
        scan_status: 'clean',
      },
      { transaction }
    );

    await AuditLog.create(
      {
        organization_id: tenant.organizationId,
        actor_user_id: auth.userId,
        action: 'REQUIREMENT_ATTACHMENT_UPLOADED',
        resource_type: 'requirement_attachment',
        resource_id: attachment.id,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
        metadata: { requirementId, sha256Hash, fileSize: buffer.length },
      },
      { transaction }
    );

    return {
      attachment: {
        id: attachment.id,
        filename: attachment.filename,
        mimeType: attachment.mime_type,
        fileSize: Number(attachment.file_size),
        sha256Hash: attachment.sha256_hash,
        scanStatus: attachment.scan_status,
        createdAt: attachment.createdAt || attachment.created_at || null,
      },
      reqRow,
    };
  });

  await notifyRequirementParties({
    requirement: outcome.reqRow,
    task: outcome.reqRow.task,
    recipients: outcome.reqRow.recipients,
    eventLabel: `File Attached (${outcome.attachment.filename})`,
    actorEmployeeId: tenant.employeeId,
    activityTypeOverride: 'requirement.attachment_uploaded',
    customSummary: `Attached file "${outcome.attachment.filename}" to dependency "${outcome.reqRow.title}"`,
    metadataExtra: {
      attachmentId: outcome.attachment.id,
      filename: outcome.attachment.filename,
    },
    mobileAttachment: {
      storageKey: payload.storageKey,
      filename: outcome.attachment.filename,
      mimeType: outcome.attachment.mimeType,
      fileSize: outcome.attachment.fileSize,
    },
  }).catch(() => {});

  return outcome.attachment;
}

export async function getAttachmentDownloadUrl(tenant, requirementId, attachmentId) {
  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    await getAuthorizedRequirement(tenant.organizationId, requirementId, tenant, transaction);
    const attachment = await RequirementAttachment.findOne({
      where: {
        id: attachmentId,
        organization_id: tenant.organizationId,
        requirement_id: requirementId,
      },
      transaction,
    });
    if (!attachment) {
      throw new NotFoundError('Attachment not found');
    }
    if (attachment.scan_status !== 'clean') {
      throw new ForbiddenError('Attachment has not passed security scanning');
    }

    const downloadUrl =
      env.STORAGE_DRIVER === 'local'
        ? `/api/workflow/v1/local-storage/download?key=${encodeURIComponent(attachment.storage_key)}&filename=${encodeURIComponent(sanitizeFilename(attachment.filename))}`
        : await getSignedUrl(
            s3PublicClient,
            new GetObjectCommand({
              Bucket: env.S3_BUCKET,
              Key: attachment.storage_key,
              ResponseContentDisposition: `attachment; filename="${sanitizeFilename(attachment.filename)}"`,
            }),
            { expiresIn: 120 }
          );
    return {
      downloadUrl,
      filename: attachment.filename,
      expiresInSeconds: 120,
    };
  });
}

export async function markTaskRequirementsSeen(tenant, taskId) {
  if (!tenant.employeeId || !taskId) {
    return { updatedCount: 0 };
  }

  const updatedIds = await withTenantTransaction(tenant.organizationId, async (transaction) => {
    const reqRows = await TaskRequirement.findAll({
      attributes: ['id'],
      where: {
        organization_id: tenant.organizationId,
        task_id: taskId,
        requested_by: { [Op.ne]: tenant.employeeId },
      },
      transaction,
    });
    const reqIds = reqRows.map((r) => r.id);
    if (reqIds.length === 0) return [];

    const recipients = await RequirementRecipient.findAll({
      where: {
        organization_id: tenant.organizationId,
        requirement_id: { [Op.in]: reqIds },
        recipient_employee_id: tenant.employeeId,
        seen_at: null,
      },
      transaction,
    });

    const now = new Date();
    const touched = [];
    for (const rec of recipients) {
      await rec.update({ seen_at: now }, { transaction });
      touched.push(rec.requirement_id);
    }
    return [...new Set(touched)];
  });

  if (updatedIds.length > 0) {
    const io = getSocketServer();
    if (io) {
      io.to(`org:${tenant.organizationId}:task:${taskId}`).emit('requirement:seen', {
        taskId,
        employeeId: tenant.employeeId,
        requirementIds: updatedIds,
      });
    }
  }

  return { updatedCount: updatedIds.length };
}
