import crypto from 'node:crypto';
import path from 'node:path';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from '#s3-client';
import { getSignedUrl } from '#s3-presigner';
import { Op } from '#sequelize';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { s3InternalClient, s3PublicClient } from '../../config/s3.js';
import { deleteLocalFile, readLocalFile } from '../../utils/localStorage.js';
import {
  AuditLog,
  Department,
  Employee,
  FileComparison,
  FileVersion,
  OrganizationSettings,
  OrgMessage,
  RequirementAttachment,
  RequirementRecipient,
  Task,
  TaskFile,
  TaskRequirement,
  User,
} from '../../database/models/index.js';
import { withTenantTransaction } from '../../database/rlsContext.js';
import { getQueue } from '../../queues/index.js';
import { QUEUE_NAMES } from '../../queues/queueNames.js';
import { getSocketServer } from '../../sockets/index.js';
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
} from '../../utils/AppError.js';
import { sanitizeFilename, validateUploadedFileSignature } from '../../utils/fileSignature.js';
import { scanBufferForMalware } from '../../utils/malwareScanner.js';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination.js';
import { scheduleAutomaticComparisonsForVersion } from '../comparisons/comparisons.service.js';
import {
  emitTaskActivity,
  notifyOrganizationUsers,
  recordTaskActivity,
} from '../notifications/notifications.service.js';
import { deliverTaskChatToMobile, parseQuotedChatText } from '../messages/groupMobileFanout.js';
import {
  getAuthorizedTask,
  hasTaskCollaborationAccess,
  listCollaboratedTaskIds,
} from '../tasks/tasks.service.js';
import {
  ASYNC_SCAN_THRESHOLD_BYTES,
  BLOCKED_FILE_EXTENSIONS,
  TEXT_COMPATIBLE_MIMES,
} from './files.constants.js';

const EXTENSION_CANONICAL_MIME = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.txt': 'text/plain',
  '.md': 'text/plain',
  '.csv': 'text/plain',
  '.json': 'text/plain',
  '.js': 'text/plain',
  '.jsx': 'text/plain',
  '.mjs': 'text/plain',
  '.cjs': 'text/plain',
  '.py': 'text/plain',
  '.sql': 'text/plain',
  '.yaml': 'text/plain',
  '.yml': 'text/plain',
  '.xml': 'text/plain',
  '.html': 'text/plain',
  '.css': 'text/plain',
};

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

export function toSafeFileVersion(version, referenceVersionId = null) {
  return {
    id: version.id,
    organizationId: version.organization_id,
    taskFileId: version.task_file_id,
    versionNumber: version.version_number,
    originalFilename: version.original_filename,
    mimeType: version.mime_type,
    fileSize: Number(version.file_size),
    sha256Hash: version.sha256_hash,
    scanStatus: version.scan_status,
    scanDetail: version.scan_detail,
    uploadedById: version.uploaded_by,
    uploader: version.uploader ? toSafeEmployeeSummary(version.uploader) : null,
    uploadedAt: version.uploaded_at,
    changeDescription: version.change_description,
    sourceFolderPath: version.source_folder_path || null,
    seenByEmployeeIds: Array.isArray(version.seen_by_employee_ids) ? version.seen_by_employee_ids : [],
    isReferenceVersion: Boolean(referenceVersionId && version.id === referenceVersionId),
  };
}

export function toSafeTaskFile(taskFile, versions = []) {
  const safeVersions = versions.map((v) =>
    toSafeFileVersion(v, taskFile.reference_version_id)
  );
  const latestVersion = safeVersions[0] || null;

  return {
    id: taskFile.id,
    organizationId: taskFile.organization_id,
    taskId: taskFile.task_id,
    title: taskFile.title,
    category: taskFile.category,
    referenceVersionId: taskFile.reference_version_id,
    referenceVersion: taskFile.referenceVersion
      ? toSafeFileVersion(taskFile.referenceVersion, taskFile.reference_version_id)
      : null,
    latestVersion,
    versionCount: safeVersions.length,
    versions: safeVersions,
    createdById: taskFile.created_by,
    creator: taskFile.creator ? toSafeEmployeeSummary(taskFile.creator) : null,
    createdAt: taskFile.createdAt || taskFile.created_at || null,
    updatedAt: taskFile.updatedAt || taskFile.updated_at || null,
  };
}

function hasManagerReferencePermission(tenant) {
  return (
    tenant.role === 'organization_owner' ||
    Boolean(tenant.permissions?.has('file:designate_reference'))
  );
}

async function assertCanUploadToTask(task, tenant, transaction = null) {
  if (task.status === 'cancelled') {
    throw new BadRequestError('Cannot upload documents to a cancelled task', [], 'TASK_CANCELLED');
  }

  const isPrivileged =
    tenant.role === 'organization_owner' ||
    tenant.permissions?.has('task:manage') ||
    tenant.permissions?.has('file:designate_reference');

  const isParticipant =
    task.assigned_to === tenant.employeeId || task.created_by === tenant.employeeId;

  if (!isPrivileged && !isParticipant) {
    const isCollab = await hasTaskCollaborationAccess(
      tenant.organizationId,
      task.id,
      tenant.employeeId,
      transaction
    );
    if (!isCollab) {
      throw new ForbiddenError(
        'Only the assigned employee, task creator, tagged collaborators, or authorized managers can upload files to this task'
      );
    }
  }
}

function assertAllowedExtensionAndMime(filename, mimeType, settings) {
  const ext = path.extname(String(filename || '')).toLowerCase();
  if (BLOCKED_FILE_EXTENSIONS.has(ext)) {
    throw new BadRequestError(
      `Files with extension '${ext}' are blocked by security policy`,
      [],
      'BLOCKED_FILE_TYPE'
    );
  }

  const allowedMimes = Array.isArray(settings?.allowed_mime_types)
    ? settings.allowed_mime_types.map((m) => String(m).toLowerCase())
    : [];

  if (allowedMimes.length === 0) {
    return;
  }

  const normalizedMime = String(mimeType || '').toLowerCase().split(';')[0].trim();
  const canonicalMime = EXTENSION_CANONICAL_MIME[ext] || null;

  if (canonicalMime && !allowedMimes.includes(canonicalMime)) {
    throw new BadRequestError(
      `File type '${ext}' (${canonicalMime}) is not enabled in organization file settings`,
      [],
      'DISALLOWED_FILE_TYPE'
    );
  }

  const directMatch = allowedMimes.includes(normalizedMime);
  const textCompatibleMatch =
    allowedMimes.includes('text/plain') &&
    (TEXT_COMPATIBLE_MIMES.has(normalizedMime) ||
      (ext === '.csv' && normalizedMime === 'application/vnd.ms-excel'));
  const genericBinaryWithAllowedExt =
    normalizedMime === 'application/octet-stream' &&
    Boolean(canonicalMime && allowedMimes.includes(canonicalMime));

  if (!directMatch && !textCompatibleMatch && !genericBinaryWithAllowedExt) {
    throw new BadRequestError(
      `MIME type '${normalizedMime}' is not permitted by organization file settings`,
      [],
      'DISALLOWED_FILE_TYPE'
    );
  }
}

async function readObjectBuffer(storageKey) {
  if (env.STORAGE_DRIVER === 'local') {
    try {
      return await readLocalFile(storageKey);
    } catch {
      throw new BadRequestError(
        'Uploaded object was not found in local storage',
        [],
        'UPLOAD_OBJECT_MISSING'
      );
    }
  }
  try {
    const obj = await s3InternalClient.send(
      new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: storageKey })
    );
    const chunks = [];
    for await (const chunk of obj.Body) {
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  } catch {
    throw new BadRequestError(
      'Uploaded object was not found in object storage',
      [],
      'UPLOAD_OBJECT_MISSING'
    );
  }
}

async function safeDeleteObject(storageKey) {
  if (env.STORAGE_DRIVER === 'local') {
    await deleteLocalFile(storageKey);
    return;
  }
  await s3InternalClient
    .send(new DeleteObjectCommand({ Bucket: env.S3_BUCKET, Key: storageKey }))
    .catch((err) => logger.warn({ storageKey, err }, 'Failed deleting rejected S3 object'));
}

export async function initiateTaskFileUpload(tenant, taskId, payload) {
  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    const task = await getAuthorizedTask(tenant.organizationId, taskId, tenant, transaction, false);
    await assertCanUploadToTask(task, tenant, transaction);

    let effectiveCategory = payload.category || 'employee_working';
    if (payload.taskFileId) {
      const existingFile = await TaskFile.findOne({
        where: {
          id: payload.taskFileId,
          organization_id: tenant.organizationId,
          task_id: taskId,
        },
        transaction,
      });
      if (!existingFile) {
        throw new NotFoundError('Task file not found');
      }
      effectiveCategory = existingFile.category;
    }

    if (effectiveCategory === 'manager_reference' && !hasManagerReferencePermission(tenant)) {
      throw new ForbiddenError(
        'Only authorized managers can upload manager reference documents'
      );
    }

    const settings = await OrganizationSettings.findOne({
      where: { organization_id: tenant.organizationId },
      transaction,
    });
    const maxBytes = Number(settings?.max_file_size_bytes || env.MAX_FILE_SIZE_BYTES);
    if (payload.fileSize > maxBytes) {
      throw new BadRequestError(
        `File size exceeds organization limit of ${maxBytes} bytes`,
        [],
        'FILE_TOO_LARGE'
      );
    }

    assertAllowedExtensionAndMime(payload.filename, payload.mimeType, settings);

    const safeName = sanitizeFilename(payload.filename);
    const scopeFolder = payload.taskFileId || 'new';
    const storageKey = `orgs/${tenant.organizationId}/tasks/${taskId}/files/${scopeFolder}/${crypto.randomUUID()}_${safeName}`;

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
      maxFileSizeBytes: maxBytes,
    };
  });
}

export async function confirmTaskFileUpload(tenant, auth, taskId, payload, meta = {}) {
  const expectedPrefix = `orgs/${tenant.organizationId}/tasks/${taskId}/files/`;
  if (!payload.storageKey.startsWith(expectedPrefix)) {
    throw new ForbiddenError('Invalid storage key for this organization and task');
  }

  const buffer = await readObjectBuffer(payload.storageKey);
  if (buffer.length === 0) {
    await safeDeleteObject(payload.storageKey);
    throw new BadRequestError('Uploaded file is empty', [], 'EMPTY_FILE');
  }

  const sha256Hash = crypto.createHash('sha256').update(buffer).digest('hex');
  if (payload.expectedSha256 && payload.expectedSha256.toLowerCase() !== sha256Hash) {
    await safeDeleteObject(payload.storageKey);
    throw new BadRequestError('SHA-256 checksum verification failed', [], 'CHECKSUM_MISMATCH');
  }

  let validated;
  try {
    validated = await validateUploadedFileSignature(buffer, payload.filename, payload.mimeType);
  } catch (err) {
    await safeDeleteObject(payload.storageKey);
    throw err;
  }

  const useAsyncScan =
    env.REDIS_ENABLED &&
    (payload.asyncScan === true || (!env.isTest && buffer.length > ASYNC_SCAN_THRESHOLD_BYTES));

  let initialScanStatus = 'pending';
  let initialScanDetail = null;

  if (!useAsyncScan) {
    const scanResult = await scanBufferForMalware(buffer);
    if (scanResult.status !== 'clean') {
      await safeDeleteObject(payload.storageKey);
      throw new BadRequestError(
        `File rejected by malware scanner (${scanResult.detail})`,
        [],
        'MALWARE_DETECTED'
      );
    }
    initialScanStatus = 'clean';
    initialScanDetail = scanResult.detail || 'OK';
  }

  const mentionIds = [...new Set(payload.mentionEmployeeIds || [])].filter(Boolean);

  let txResult;
  try {
    txResult = await withTenantTransaction(tenant.organizationId, async (transaction) => {
      const task = await getAuthorizedTask(tenant.organizationId, taskId, tenant, transaction, false);
      await assertCanUploadToTask(task, tenant, transaction);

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
      }

      const settings = await OrganizationSettings.findOne({
        where: { organization_id: tenant.organizationId },
        transaction,
      });
      const maxBytes = Number(settings?.max_file_size_bytes || env.MAX_FILE_SIZE_BYTES);
      if (buffer.length > maxBytes) {
        throw new BadRequestError(
          `File size (${buffer.length} bytes) exceeds organization limit of ${maxBytes} bytes`,
          [],
          'FILE_TOO_LARGE'
        );
      }

      assertAllowedExtensionAndMime(payload.filename, payload.mimeType, settings);

      if (payload.designateAsReference === true && !hasManagerReferencePermission(tenant)) {
        throw new ForbiddenError('Only authorized managers can designate a reference version');
      }

      let taskFile;
      let nextVersionNumber = 1;

      if (payload.taskFileId) {
        taskFile = await TaskFile.findOne({
          where: {
            id: payload.taskFileId,
            organization_id: tenant.organizationId,
            task_id: taskId,
          },
          lock: transaction.LOCK.UPDATE,
          transaction,
        });
        if (!taskFile) {
          throw new NotFoundError('Task file not found');
        }
        if (taskFile.category === 'manager_reference' && !hasManagerReferencePermission(tenant)) {
          throw new ForbiddenError(
            'Only authorized managers can upload versions to manager reference files'
          );
        }

        const currentMax = await FileVersion.max('version_number', {
          where: {
            organization_id: tenant.organizationId,
            task_file_id: taskFile.id,
          },
          transaction,
        });
        nextVersionNumber = Number(currentMax || 0) + 1;
      } else {
        const category = payload.category || 'employee_working';
        if (category === 'manager_reference' && !hasManagerReferencePermission(tenant)) {
          throw new ForbiddenError(
            'Only authorized managers can create manager reference documents'
          );
        }

        taskFile = await TaskFile.create(
          {
            organization_id: tenant.organizationId,
            task_id: taskId,
            title: payload.title,
            category,
            created_by: tenant.employeeId,
          },
          { transaction }
        );
      }

      const version = await FileVersion.create(
        {
          organization_id: tenant.organizationId,
          task_file_id: taskFile.id,
          version_number: nextVersionNumber,
          storage_key: payload.storageKey,
          original_filename: sanitizeFilename(payload.filename),
          mime_type: validated.detectedMime,
          file_size: buffer.length,
          sha256_hash: sha256Hash,
          scan_status: initialScanStatus,
          scan_detail: initialScanDetail,
          uploaded_by: tenant.employeeId,
          uploaded_at: new Date(),
          change_description: payload.changeDescription || null,
          source_folder_path: payload.sourceFolderPath || null,
        },
        { transaction }
      );

      const shouldDesignate =
        payload.designateAsReference === true ||
        (!payload.taskFileId &&
          taskFile.category === 'manager_reference' &&
          payload.designateAsReference !== false &&
          hasManagerReferencePermission(tenant));

      if (shouldDesignate) {
        if (initialScanStatus !== 'clean') {
          throw new BadRequestError(
            'A version cannot be designated as reference until security scanning finishes cleanly',
            [],
            'FILE_NOT_SCANNED_CLEAN'
          );
        }
        await taskFile.update({ reference_version_id: version.id }, { transaction });
      }

      await AuditLog.create(
        {
          organization_id: tenant.organizationId,
          actor_user_id: auth.userId,
          action: 'FILE_VERSION_UPLOADED',
          resource_type: 'file_version',
          resource_id: version.id,
          ip_address: meta.ip || null,
          user_agent: meta.userAgent || null,
          metadata: {
            taskId,
            taskFileId: taskFile.id,
            versionNumber: nextVersionNumber,
            sha256Hash,
            fileSize: buffer.length,
            scanStatus: initialScanStatus,
            designatedAsReference: Boolean(shouldDesignate),
          },
        },
        { transaction }
      );

      const taggedNames = mentionedEmployees.map((e) => e.user?.name).filter(Boolean);
      const tagSummary =
        taggedNames.length > 0 ? ` (tagged ${taggedNames.map((n) => `@${n}`).join(', ')})` : '';

      const activity = await recordTaskActivity({
        organizationId: tenant.organizationId,
        taskId,
        actorEmployeeId: tenant.employeeId,
        activityType: 'file.version_uploaded',
        entityType: 'file_version',
        entityId: version.id,
        summary: `Uploaded v${nextVersionNumber} of "${taskFile.title}" (${version.original_filename})${tagSummary}`,
        metadata: {
          taskFileId: taskFile.id,
          versionNumber: nextVersionNumber,
          designatedAsReference: Boolean(shouldDesignate),
          mentionEmployeeIds: mentionIds,
          taggedEmployeeNames: taggedNames,
        },
        transaction,
      });

      const loadedFile = await TaskFile.findOne({
        where: { id: taskFile.id, organization_id: tenant.organizationId },
        include: [
          EMPLOYEE_USER_INCLUDE('creator'),
          {
            model: FileVersion,
            as: 'referenceVersion',
            include: [EMPLOYEE_USER_INCLUDE('uploader')],
          },
        ],
        transaction,
      });

      const versions = await FileVersion.findAll({
        where: { organization_id: tenant.organizationId, task_file_id: taskFile.id },
        include: [EMPLOYEE_USER_INCLUDE('uploader')],
        order: [['version_number', 'DESC']],
        transaction,
      });

      const participantIds = [task.assigned_to, task.created_by].filter(
        (id) => id && id !== tenant.employeeId
      );
      const participants = participantIds.length
        ? await Employee.findAll({
            where: { id: participantIds, organization_id: tenant.organizationId },
            include: [{ model: User, as: 'user', attributes: ['id', 'name', 'email'] }],
            transaction,
          })
        : [];

      const safeVersion = toSafeFileVersion(
        versions.find((v) => v.id === version.id) || version,
        loadedFile.reference_version_id
      );

      const recipients = [];
      const seenRecipientEmpIds = new Set();
      for (const emp of [...mentionedEmployees, ...participants]) {
        if (!emp?.id || emp.id === tenant.employeeId || !emp.user?.id) continue;
        if (seenRecipientEmpIds.has(emp.id)) continue;
        seenRecipientEmpIds.add(emp.id);
        recipients.push({
          userId: emp.user.id,
          employeeId: emp.id,
          email: null,
        });
      }

      return {
        taskFile: toSafeTaskFile(loadedFile, versions),
        version: safeVersion,
        taskNumber: task.task_number,
        taskTitle: task.title,
        senderUserId: auth.userId,
        uploaderName: safeVersion.uploader?.name || 'Teammate',
        taggedNames,
        recipients,
        activity: {
          id: activity.id,
          organizationId: tenant.organizationId,
          taskId,
          actorEmployeeId: tenant.employeeId,
          actor: safeVersion.uploader || null,
          activityType: activity.activity_type,
          entityType: activity.entity_type,
          entityId: activity.entity_id,
          summary: activity.summary,
          metadata: activity.metadata || {},
          createdAt: activity.createdAt || activity.created_at || null,
        },
        queuedForMalwareScan: useAsyncScan,
        rawIds: {
          taskFileId: taskFile.id,
          fileVersionId: version.id,
        },
      };
    });
  } catch (err) {
    await safeDeleteObject(payload.storageKey);
    throw err;
  }

  if (txResult.queuedForMalwareScan) {
    const queue = getQueue(QUEUE_NAMES.MALWARE_SCANS);
    await queue.add('scan-file-version', {
      organizationId: tenant.organizationId,
      taskId,
      taskFileId: txResult.rawIds.taskFileId,
      fileVersionId: txResult.rawIds.fileVersionId,
      storageKey: payload.storageKey,
      actorUserId: auth.userId,
    });
  }

  emitTaskActivity(tenant.organizationId, taskId, txResult.activity);

  getSocketServer()
    ?.to(`org:${tenant.organizationId}:task:${taskId}`)
    ?.emit('file:version_uploaded', {
      taskId,
      taskFileId: txResult.rawIds.taskFileId,
      version: txResult.version,
    });

  if (txResult.recipients?.length > 0) {
    const tagLine =
      txResult.taggedNames?.length > 0
        ? ` (tagged ${txResult.taggedNames.map((n) => `@${n}`).join(', ')})`
        : '';
    await notifyOrganizationUsers({
      organizationId: tenant.organizationId,
      recipients: txResult.recipients,
      eventType: 'file.version_uploaded',
      title: `File shared on ${txResult.taskNumber}`,
      body: `${txResult.uploaderName} shared ${txResult.version.originalFilename}${tagLine}`,
      resourceType: 'task',
      resourceId: taskId,
      actionUrl: `/workflow/tasks/${taskId}?tab=comments`,
      metadata: {
        taskId,
        versionId: txResult.rawIds.fileVersionId,
        mentionEmployeeIds: mentionIds,
      },
      sendEmail: false,
    }).catch(() => {});

    if (!payload.sourceFolderPath && tenant.employeeId) {
      const parsedCaption = parseQuotedChatText(txResult.version.changeDescription);
      const mobileLines = [];
      if (parsedCaption.hasQuote) {
        mobileLines.push(`↩ ${parsedCaption.quoteLine}`);
      }
      if (parsedCaption.cleanText && parsedCaption.cleanText !== `Uploaded ${txResult.version.originalFilename}`) {
        mobileLines.push(parsedCaption.cleanText);
      } else {
        mobileLines.push(`v${txResult.version.versionNumber} • ${txResult.version.originalFilename}`);
      }

      const isImageFile = String(txResult.version.mimeType || '').startsWith('image/');
      const notifSummary =
        parsedCaption.cleanText ||
        (isImageFile
          ? `📷 ${txResult.version.originalFilename}`
          : `📄 ${txResult.version.originalFilename}`);

      await deliverTaskChatToMobile({
        organizationId: tenant.organizationId,
        taskId,
        taskNumber: txResult.taskNumber,
        taskTitle: txResult.taskTitle,
        fileVersionId: txResult.rawIds.fileVersionId,
        messageId: txResult.rawIds.fileVersionId,
        senderEmployeeId: tenant.employeeId,
        senderUserId: txResult.senderUserId,
        senderName: txResult.uploaderName,
        recipientEmployeeIds: txResult.recipients.map((r) => r.employeeId),
        content: mobileLines.join('\n'),
        notifBody: notifSummary.slice(0, 160),
        attachment: {
          storageKey: payload.storageKey,
          filename: txResult.version.originalFilename,
          mimeType: txResult.version.mimeType,
          fileSize: txResult.version.fileSize,
        },
        createdAt: txResult.version.uploadedAt || new Date(),
      });
    }
  }

  let comparisonsTriggered = [];
  if (!txResult.queuedForMalwareScan) {
    comparisonsTriggered = await scheduleAutomaticComparisonsForVersion({
      organizationId: tenant.organizationId,
      taskId,
      taskFileId: txResult.rawIds.taskFileId,
      targetVersionId: txResult.rawIds.fileVersionId,
      requestedByEmployeeId: tenant.employeeId,
      actorUserId: auth.userId,
    }).catch((err) => {
      logger.warn({ err, taskId }, 'Failed scheduling automatic file comparisons');
      return [];
    });
  }

  return {
    taskFile: txResult.taskFile,
    version: txResult.version,
    queuedForMalwareScan: txResult.queuedForMalwareScan,
    comparisonsTriggered,
  };
}

export async function listTaskFiles(tenant, taskId, query = {}) {
  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    await getAuthorizedTask(tenant.organizationId, taskId, tenant, transaction, false);

    const { page, limit, offset } = parsePagination(query);
    const where = {
      organization_id: tenant.organizationId,
      task_id: taskId,
    };
    if (query.category) {
      where.category = query.category;
    }

    const { rows, count } = await TaskFile.findAndCountAll({
      where,
      include: [
        EMPLOYEE_USER_INCLUDE('creator'),
        {
          model: FileVersion,
          as: 'referenceVersion',
          include: [EMPLOYEE_USER_INCLUDE('uploader')],
        },
      ],
      order: [['updated_at', 'DESC']],
      limit,
      offset,
      transaction,
    });

    const fileIds = rows.map((f) => f.id);
    const versionsByFileId = new Map();

    if (fileIds.length > 0) {
      const allVersions = await FileVersion.findAll({
        where: {
          organization_id: tenant.organizationId,
          task_file_id: fileIds,
        },
        include: [EMPLOYEE_USER_INCLUDE('uploader')],
        order: [['version_number', 'DESC']],
        transaction,
      });

      for (const ver of allVersions) {
        if (!versionsByFileId.has(ver.task_file_id)) {
          versionsByFileId.set(ver.task_file_id, []);
        }
        versionsByFileId.get(ver.task_file_id).push(ver);
      }
    }

    return {
      items: rows.map((f) => toSafeTaskFile(f, versionsByFileId.get(f.id) || [])),
      meta: buildPaginationMeta({ page, limit, total: count }),
    };
  });
}

export async function listFileVersions(tenant, taskId, fileId) {
  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    await getAuthorizedTask(tenant.organizationId, taskId, tenant, transaction, false);

    const taskFile = await TaskFile.findOne({
      where: {
        id: fileId,
        organization_id: tenant.organizationId,
        task_id: taskId,
      },
      include: [
        EMPLOYEE_USER_INCLUDE('creator'),
        {
          model: FileVersion,
          as: 'referenceVersion',
          include: [EMPLOYEE_USER_INCLUDE('uploader')],
        },
      ],
      transaction,
    });

    if (!taskFile) {
      throw new NotFoundError('Task file not found');
    }

    const versions = await FileVersion.findAll({
      where: {
        organization_id: tenant.organizationId,
        task_file_id: taskFile.id,
      },
      include: [EMPLOYEE_USER_INCLUDE('uploader')],
      order: [['version_number', 'DESC']],
      transaction,
    });

    return toSafeTaskFile(taskFile, versions);
  });
}

export async function designateReferenceVersion(tenant, auth, taskId, fileId, versionId, meta = {}) {
  if (!hasManagerReferencePermission(tenant)) {
    throw new ForbiddenError('Only authorized managers can designate a reference version');
  }

  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    await getAuthorizedTask(tenant.organizationId, taskId, tenant, transaction, false);

    const taskFile = await TaskFile.findOne({
      where: {
        id: fileId,
        organization_id: tenant.organizationId,
        task_id: taskId,
      },
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    if (!taskFile) {
      throw new NotFoundError('Task file not found');
    }

    const version = await FileVersion.findOne({
      where: {
        id: versionId,
        organization_id: tenant.organizationId,
        task_file_id: taskFile.id,
      },
      transaction,
    });
    if (!version) {
      throw new NotFoundError('File version not found');
    }
    if (version.scan_status !== 'clean') {
      throw new BadRequestError(
        `Cannot designate version v${version.version_number} with scan status '${version.scan_status}' as reference`,
        [],
        'FILE_NOT_SCANNED_CLEAN'
      );
    }

    await taskFile.update({ reference_version_id: version.id }, { transaction });

    await AuditLog.create(
      {
        organization_id: tenant.organizationId,
        actor_user_id: auth.userId,
        action: 'FILE_REFERENCE_DESIGNATED',
        resource_type: 'task_file',
        resource_id: taskFile.id,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
        metadata: {
          taskId,
          versionId: version.id,
          versionNumber: version.version_number,
        },
      },
      { transaction }
    );

    const refreshed = await TaskFile.findOne({
      where: { id: taskFile.id, organization_id: tenant.organizationId },
      include: [
        EMPLOYEE_USER_INCLUDE('creator'),
        {
          model: FileVersion,
          as: 'referenceVersion',
          include: [EMPLOYEE_USER_INCLUDE('uploader')],
        },
      ],
      transaction,
    });

    const versions = await FileVersion.findAll({
      where: { organization_id: tenant.organizationId, task_file_id: taskFile.id },
      include: [EMPLOYEE_USER_INCLUDE('uploader')],
      order: [['version_number', 'DESC']],
      transaction,
    });

    return toSafeTaskFile(refreshed, versions);
  });
}

export async function getVersionDownloadUrl(tenant, auth, taskId, fileId, versionId, meta = {}) {
  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    await getAuthorizedTask(tenant.organizationId, taskId, tenant, transaction, false);

    const taskFile = await TaskFile.findOne({
      where: {
        id: fileId,
        organization_id: tenant.organizationId,
        task_id: taskId,
      },
      transaction,
    });
    if (!taskFile) {
      throw new NotFoundError('Task file not found');
    }

    const version = await FileVersion.findOne({
      where: {
        id: versionId,
        organization_id: tenant.organizationId,
        task_file_id: taskFile.id,
      },
      transaction,
    });
    if (!version) {
      throw new NotFoundError('File version not found');
    }

    if (version.scan_status === 'pending') {
      throw new BadRequestError(
        'File version is still undergoing malware scanning',
        [],
        'FILE_SCAN_PENDING'
      );
    }
    if (version.scan_status !== 'clean') {
      throw new ForbiddenError(
        `File version failed security scanning (${version.scan_status})`,
        'FILE_QUARANTINED'
      );
    }

    const downloadUrl =
      env.STORAGE_DRIVER === 'local'
        ? `/api/workflow/v1/local-storage/download?key=${encodeURIComponent(version.storage_key)}&filename=${encodeURIComponent(sanitizeFilename(version.original_filename))}`
        : await getSignedUrl(
            s3PublicClient,
            new GetObjectCommand({
              Bucket: env.S3_BUCKET,
              Key: version.storage_key,
              ResponseContentDisposition: `attachment; filename="${sanitizeFilename(version.original_filename)}"`,
            }),
            { expiresIn: 120 }
          );

    await AuditLog.create(
      {
        organization_id: tenant.organizationId,
        actor_user_id: auth.userId,
        action: 'FILE_VERSION_DOWNLOADED',
        resource_type: 'file_version',
        resource_id: version.id,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
        metadata: {
          taskId,
          taskFileId: taskFile.id,
          versionNumber: version.version_number,
        },
      },
      { transaction }
    );

    return {
      downloadUrl,
      filename: version.original_filename,
      mimeType: version.mime_type,
      fileSize: Number(version.file_size),
      sha256Hash: version.sha256_hash,
      versionNumber: version.version_number,
      expiresInSeconds: 120,
    };
  });
}

function buildSubfolderSegment(sourceFolderPath, filename) {
  if (!sourceFolderPath) return '';
  const clean = String(sourceFolderPath).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!clean) return '';
  const suffix = `/${filename}`;
  if (clean.endsWith(suffix)) {
    return clean.slice(0, -suffix.length);
  }
  if (clean === filename) return '';
  return clean;
}

export async function listOrganizationFiles(tenant, query = {}) {
  const limit = Number(query.limit || 120);
  const sourceFilter = query.source || 'all';
  const canReadAllTasks =
    tenant.role === 'organization_owner' || Boolean(tenant.permissions?.has('task:read_all'));
  const empId = tenant.employeeId;

  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    const taskWhere = { organization_id: tenant.organizationId };
    if (query.taskId) taskWhere.id = query.taskId;
    if (query.departmentId) taskWhere.department_id = query.departmentId;

    if (!canReadAllTasks) {
      const collabTaskIds = empId
        ? await listCollaboratedTaskIds(tenant.organizationId, empId, transaction)
        : [];
      const visOr = [
        { assigned_to: empId || null },
        { created_by: empId || null },
        { visibility: 'organization' },
        ...(collabTaskIds.length ? [{ id: { [Op.in]: collabTaskIds } }] : []),
      ];
      if (tenant.employee?.department_id) {
        visOr.push({ visibility: 'department', department_id: tenant.employee.department_id });
      }
      taskWhere[Op.or] = visOr;
    }

    const authorizedTasks = await Task.findAll({
      where: taskWhere,
      attributes: ['id', 'task_number', 'title', 'status', 'department_id', 'assigned_to', 'created_by'],
      include: [{ model: Department, as: 'department', attributes: ['id', 'name'] }],
      transaction,
    });
    const taskMap = new Map(authorizedTasks.map((t) => [t.id, t]));
    const authorizedTaskIds = [...taskMap.keys()];
    const items = [];

    // 1. Task Deliverables & File Versions
    if ((sourceFilter === 'all' || sourceFilter === 'task') && authorizedTaskIds.length > 0) {
      const taskFiles = await TaskFile.findAll({
        where: {
          organization_id: tenant.organizationId,
          task_id: { [Op.in]: authorizedTaskIds },
        },
        order: [['updated_at', 'DESC']],
        transaction,
      });
      const tfMap = new Map(taskFiles.map((tf) => [tf.id, tf]));
      const tfIds = [...tfMap.keys()];

      if (tfIds.length > 0) {
        const versions = await FileVersion.findAll({
          where: {
            organization_id: tenant.organizationId,
            task_file_id: { [Op.in]: tfIds },
          },
          include: [EMPLOYEE_USER_INCLUDE('uploader')],
          order: [['uploaded_at', 'DESC']],
          limit,
          transaction,
        });

        const latestByFileId = new Map();
        for (const v of versions) {
          const currentMax = latestByFileId.get(v.task_file_id) || 0;
          if (v.version_number > currentMax) {
            latestByFileId.set(v.task_file_id, v.version_number);
          }
        }

        const isManager =
          tenant.role === 'organization_owner' || Boolean(tenant.permissions?.has('comparison:read'));
        const cmpByTargetId = new Map();
        if (isManager && versions.length > 0) {
          const comparisons = await FileComparison.findAll({
            where: {
              organization_id: tenant.organizationId,
              target_version_id: { [Op.in]: versions.map((v) => v.id) },
              status: 'completed',
            },
            attributes: ['id', 'target_version_id', 'comparison_type'],
            transaction,
          });
          for (const cmp of comparisons) {
            const existing = cmpByTargetId.get(cmp.target_version_id);
            if (!existing || cmp.comparison_type === 'previous_vs_latest') {
              cmpByTargetId.set(cmp.target_version_id, cmp.id);
            }
          }
        }

        for (const v of versions) {
          const tf = tfMap.get(v.task_file_id);
          const t = tf ? taskMap.get(tf.task_id) : null;
          if (!tf || !t) continue;
          const deptName = t.department?.name || 'General';
          const sub = buildSubfolderSegment(v.source_folder_path, v.original_filename);
          const logicalPath = [deptName, t.task_number, sub, v.original_filename]
            .filter(Boolean)
            .join('/');

          items.push({
            id: `task_version:${v.id}`,
            sourceType: 'task_version',
            filename: v.original_filename,
            mimeType: v.mime_type,
            fileSize: Number(v.file_size),
            versionNumber: v.version_number,
            isLatestVersion: v.version_number === latestByFileId.get(v.task_file_id),
            scanStatus: v.scan_status,
            changeDescription: v.change_description || null,
            sourceFolderPath: v.source_folder_path || null,
            subfolder: sub || null,
            logicalPath,
            category: tf.category,
            departmentId: t.department_id || null,
            departmentName: deptName,
            taskId: t.id,
            taskNumber: t.task_number,
            taskTitle: t.title,
            taskStatus: t.status,
            taskCreatedById: t.created_by || null,
            taskFileId: tf.id,
            taskFileTitle: tf.title,
            versionId: v.id,
            comparisonId: cmpByTargetId.get(v.id) || null,
            uploader: toSafeEmployeeSummary(v.uploader),
            uploadedAt: v.uploaded_at || v.createdAt || v.created_at || null,
          });
        }
      }
    }

    // 2. Request / Missing Info Attachments (authorized scope)
    if (!query.taskId && (sourceFilter === 'all' || sourceFilter === 'requirement')) {
      const reqWhere = { organization_id: tenant.organizationId };
      if (!canReadAllTasks) {
        const recipientReqs = await RequirementRecipient.findAll({
          where: { organization_id: tenant.organizationId, recipient_employee_id: empId || null },
          attributes: ['requirement_id'],
          transaction,
        });
        const recReqIds = recipientReqs.map((r) => r.requirement_id);
        reqWhere[Op.or] = [
          { requested_by: empId || null },
          ...(recReqIds.length ? [{ id: { [Op.in]: recReqIds } }] : []),
          ...(authorizedTaskIds.length ? [{ task_id: { [Op.in]: authorizedTaskIds } }] : []),
        ];
      }

      const authReqs = await TaskRequirement.findAll({
        where: reqWhere,
        attributes: ['id', 'title', 'task_id', 'target_department_id'],
        include: [
          {
            model: Task,
            as: 'task',
            attributes: ['id', 'task_number', 'title', 'status', 'department_id'],
            include: [{ model: Department, as: 'department', attributes: ['id', 'name'] }],
          },
          { model: Department, as: 'targetDepartment', attributes: ['id', 'name'] },
        ],
        transaction,
      });

      const reqMap = new Map(authReqs.map((r) => [r.id, r]));
      if (reqMap.size > 0) {
        const reqAtts = await RequirementAttachment.findAll({
          where: {
            organization_id: tenant.organizationId,
            requirement_id: { [Op.in]: [...reqMap.keys()] },
          },
          include: [EMPLOYEE_USER_INCLUDE('uploader')],
          order: [['created_at', 'DESC']],
          limit,
          transaction,
        });

        for (const att of reqAtts) {
          const reqRow = reqMap.get(att.requirement_id);
          if (!reqRow) continue;
          const deptId = reqRow.task?.department_id || reqRow.target_department_id || null;
          if (query.departmentId && deptId !== query.departmentId) continue;

          const deptName =
            reqRow.task?.department?.name || reqRow.targetDepartment?.name || 'Requests';
          const folderSegment = reqRow.task?.task_number || 'Standalone Requests';
          const logicalPath = [deptName, folderSegment, 'Requests', att.filename].join('/');

          items.push({
            id: `requirement_attachment:${att.id}`,
            sourceType: 'requirement_attachment',
            filename: att.filename,
            mimeType: att.mime_type,
            fileSize: Number(att.file_size),
            versionNumber: null,
            isLatestVersion: true,
            scanStatus: att.scan_status,
            changeDescription: `Shared in request: ${reqRow.title}`,
            sourceFolderPath: null,
            subfolder: 'Requests',
            logicalPath,
            category: 'supporting',
            departmentId: deptId,
            departmentName: deptName,
            taskId: reqRow.task?.id || null,
            taskNumber: reqRow.task?.task_number || null,
            taskTitle: reqRow.task?.title || null,
            taskStatus: reqRow.task?.status || null,
            requirementId: reqRow.id,
            requirementTitle: reqRow.title,
            attachmentId: att.id,
            uploader: toSafeEmployeeSummary(att.uploader),
            uploadedAt: att.createdAt || att.created_at || null,
          });
        }
      }
    } else if (query.taskId && (sourceFilter === 'all' || sourceFilter === 'requirement')) {
      const taskReqs = await TaskRequirement.findAll({
        where: { organization_id: tenant.organizationId, task_id: query.taskId },
        attributes: ['id', 'title', 'task_id'],
        transaction,
      });
      const t = taskMap.get(query.taskId);
      if (t && taskReqs.length > 0) {
        const reqMap = new Map(taskReqs.map((r) => [r.id, r]));
        const reqAtts = await RequirementAttachment.findAll({
          where: {
            organization_id: tenant.organizationId,
            requirement_id: { [Op.in]: [...reqMap.keys()] },
          },
          include: [EMPLOYEE_USER_INCLUDE('uploader')],
          order: [['created_at', 'DESC']],
          limit,
          transaction,
        });
        const deptName = t.department?.name || 'General';
        for (const att of reqAtts) {
          const reqRow = reqMap.get(att.requirement_id);
          items.push({
            id: `requirement_attachment:${att.id}`,
            sourceType: 'requirement_attachment',
            filename: att.filename,
            mimeType: att.mime_type,
            fileSize: Number(att.file_size),
            versionNumber: null,
            isLatestVersion: true,
            scanStatus: att.scan_status,
            changeDescription: `Shared in request: ${reqRow?.title || ''}`,
            sourceFolderPath: null,
            subfolder: 'Requests',
            logicalPath: [deptName, t.task_number, 'Requests', att.filename].join('/'),
            category: 'supporting',
            departmentId: t.department_id || null,
            departmentName: deptName,
            taskId: t.id,
            taskNumber: t.task_number,
            taskTitle: t.title,
            taskStatus: t.status,
            taskCreatedById: t.created_by || null,
            requirementId: att.requirement_id,
            requirementTitle: reqRow?.title || null,
            attachmentId: att.id,
            uploader: toSafeEmployeeSummary(att.uploader),
            uploadedAt: att.createdAt || att.created_at || null,
          });
        }
      }
    }

    // 3. Organization Chat Shared Attachments (when not filtered to a specific task)
    if (!query.taskId && (sourceFilter === 'all' || sourceFilter === 'message')) {
      const msgWhere = {
        organization_id: tenant.organizationId,
        attachment_key: { [Op.ne]: null },
        [Op.or]: [
          { channel_type: { [Op.in]: ['organization', 'department'] } },
          {
            channel_type: 'direct',
            [Op.or]: [
              { sender_employee_id: empId || null },
              { recipient_employee_id: empId || null },
            ],
          },
        ],
      };
      if (query.departmentId) {
        msgWhere.department_id = query.departmentId;
      }

      const chatAttachments = await OrgMessage.findAll({
        where: msgWhere,
        include: [
          EMPLOYEE_USER_INCLUDE('sender'),
          { model: Department, as: 'department', attributes: ['id', 'name'] },
        ],
        order: [['created_at', 'DESC']],
        limit,
        transaction,
      });

      for (const msg of chatAttachments) {
        const channelFolder =
          msg.channel_type === 'department' && msg.department?.name
            ? msg.department.name
            : msg.channel_type === 'organization'
              ? 'All Team Chat'
              : 'Direct Messages';
        const deptName = msg.department?.name || 'Shared Chat';
        const logicalPath = [deptName, channelFolder, msg.attachment_name].join('/');

        items.push({
          id: `message_attachment:${msg.id}`,
          sourceType: 'message_attachment',
          filename: msg.attachment_name,
          mimeType: msg.attachment_mime,
          fileSize: Number(msg.attachment_size || 0),
          versionNumber: null,
          isLatestVersion: true,
          scanStatus: 'clean',
          changeDescription: msg.body || `Shared in ${channelFolder}`,
          sourceFolderPath: null,
          subfolder: channelFolder,
          logicalPath,
          category: 'supporting',
          departmentId: msg.department_id || null,
          departmentName: deptName,
          taskId: null,
          taskNumber: null,
          taskTitle: null,
          taskStatus: null,
          messageId: msg.id,
          uploader: toSafeEmployeeSummary(msg.sender),
          uploadedAt: msg.createdAt || msg.created_at || null,
        });
      }
    }

    const q = query.search ? query.search.toLowerCase() : '';
    const filtered = (q
      ? items.filter((item) => {
          const hay = [
            item.filename,
            item.logicalPath,
            item.taskNumber,
            item.taskTitle,
            item.departmentName,
            item.uploader?.name,
            item.changeDescription,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          return hay.includes(q);
        })
      : items
    )
      .sort((a, b) => new Date(b.uploadedAt || 0).getTime() - new Date(a.uploadedAt || 0).getTime())
      .slice(0, limit);

    return {
      items: filtered,
      totalCount: filtered.length,
    };
  });
}
