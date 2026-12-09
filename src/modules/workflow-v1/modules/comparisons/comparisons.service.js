import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GetObjectCommand } from '#s3-client';
import { getSignedUrl } from '#s3-presigner';
import { Op } from '#sequelize';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { s3PublicClient } from '../../config/s3.js';
import {
  AuditLog,
  ComparisonArtifact,
  Employee,
  FileComparison,
  FileVersion,
  OrganizationSettings,
  Task,
  TaskFile,
  User,
} from '../../database/models/index.js';
import { withTenantTransaction } from '../../database/rlsContext.js';
import { enqueueEmail } from '../../queues/emailQueue.js';
import { getQueue } from '../../queues/index.js';
import { QUEUE_NAMES } from '../../queues/queueNames.js';
import { getSocketServer } from '../../sockets/index.js';
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
} from '../../utils/AppError.js';
import { sanitizeFilename } from '../../utils/fileSignature.js';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination.js';
import {
  emitTaskActivity,
  notifyOrganizationUsers,
  recordTaskActivity,
} from '../notifications/notifications.service.js';
import { getAuthorizedTask } from '../tasks/tasks.service.js';

const EXCEL_EXTS = new Set(['.xlsx', '.xlsm']);
const WORD_EXTS = new Set(['.docx']);
const PDF_EXTS = new Set(['.pdf']);
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp']);
const TEXT_EXTS = new Set([
  '.txt',
  '.md',
  '.csv',
  '.json',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.py',
  '.sql',
  '.yaml',
  '.yml',
  '.xml',
  '.html',
  '.css',
]);

const EMPLOYEE_USER_INCLUDE = (alias) => ({
  model: Employee,
  as: alias,
  attributes: ['id', 'employee_code', 'designation'],
  include: [{ model: User, as: 'user', attributes: ['id', 'name', 'email'] }],
});

export function detectComparisonFamily(filename = '', mimeType = '') {
  const ext = path.extname(String(filename)).toLowerCase();
  const mime = String(mimeType).toLowerCase().split(';')[0].trim();

  if (EXCEL_EXTS.has(ext) || mime.includes('spreadsheetml')) return 'excel';
  if (WORD_EXTS.has(ext) || mime.includes('wordprocessingml')) return 'word';
  if (PDF_EXTS.has(ext) || mime === 'application/pdf') return 'pdf';
  if (IMAGE_EXTS.has(ext) || mime.startsWith('image/')) return 'image';
  if (TEXT_EXTS.has(ext) || mime.startsWith('text/') || mime === 'application/json') return 'text';
  return 'unsupported';
}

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

function toSafeVersionBrief(v) {
  if (!v) return null;
  return {
    id: v.id,
    taskFileId: v.task_file_id,
    versionNumber: v.version_number,
    originalFilename: v.original_filename,
    mimeType: v.mime_type,
    fileSize: Number(v.file_size),
    sha256Hash: v.sha256_hash,
    uploadedAt: v.uploaded_at,
  };
}

export function toSafeComparison(comp, includeDetails = false) {
  const base = {
    id: comp.id,
    organizationId: comp.organization_id,
    taskId: comp.task_id,
    taskFileId: comp.task_file_id,
    comparisonType: comp.comparison_type,
    sourceVersionId: comp.source_version_id,
    targetVersionId: comp.target_version_id,
    requestedById: comp.requested_by,
    requestedBy: comp.requestedBy ? toSafeEmployeeSummary(comp.requestedBy) : null,
    engineUsed: comp.engine_used,
    status: comp.status,
    addedCount: comp.added_count,
    removedCount: comp.removed_count,
    modifiedCount: comp.modified_count,
    summary: comp.summary,
    errorMessage: comp.error_message,
    startedAt: comp.started_at,
    completedAt: comp.completed_at,
    createdAt: comp.createdAt || comp.created_at || null,
    updatedAt: comp.updatedAt || comp.updated_at || null,
    taskFile: comp.taskFile
      ? {
          id: comp.taskFile.id,
          title: comp.taskFile.title,
          category: comp.taskFile.category,
        }
      : null,
    sourceVersion: toSafeVersionBrief(comp.sourceVersion),
    targetVersion: toSafeVersionBrief(comp.targetVersion),
    artifacts: (comp.artifacts || []).map((a) => ({
      id: a.id,
      artifactType: a.artifact_type,
      mimeType: a.mime_type,
      fileSize: Number(a.file_size || 0),
      metadata: a.metadata || null,
      createdAt: a.createdAt || a.created_at || null,
    })),
  };

  if (includeDetails) {
    base.resultJson = comp.result_json || null;
  }

  return base;
}

function buildComparisonJobPayload({ comparison, sourceVersion, targetVersion }) {
  return {
    comparisonId: comparison.id,
    organizationId: comparison.organization_id,
    taskId: comparison.task_id,
    taskFileId: comparison.task_file_id,
    comparisonType: comparison.comparison_type,
    artifactPrefix: `orgs/${comparison.organization_id}/tasks/${comparison.task_id}/comparisons/${comparison.id}/`,
    source: {
      versionId: sourceVersion.id,
      storageKey: sourceVersion.storage_key,
      filename: sourceVersion.original_filename,
      mimeType: sourceVersion.mime_type,
      versionNumber: sourceVersion.version_number,
      sha256Hash: sourceVersion.sha256_hash,
    },
    target: {
      versionId: targetVersion.id,
      storageKey: targetVersion.storage_key,
      filename: targetVersion.original_filename,
      mimeType: targetVersion.mime_type,
      versionNumber: targetVersion.version_number,
      sha256Hash: targetVersion.sha256_hash,
    },
  };
}

const WORKER_ROOT_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../comparison-worker'
);

function runLocalPythonComparison(jobPayload) {
  return new Promise((resolve) => {
    const workerDir = WORKER_ROOT_DIR;
    const pythonExe = path.join(workerDir, '.venv', 'Scripts', 'python.exe');
    const child = spawn(pythonExe, ['-m', 'src.run_local'], {
      cwd: workerDir,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => {
      logger.error({ err, comparisonId: jobPayload.comparisonId }, 'Failed to spawn local comparison python');
      resolve({
        comparisonId: jobPayload.comparisonId,
        organizationId: jobPayload.organizationId,
        taskId: jobPayload.taskId,
        status: 'failed',
        engineUsed: 'error',
        addedCount: 0,
        removedCount: 0,
        modifiedCount: 0,
        summary: err.message,
        errorMessage: err.message,
      });
    });
    child.on('close', (code) => {
      try {
        const parsed = JSON.parse(stdout.trim());
        resolve(parsed);
      } catch (parseErr) {
        logger.error(
          { code, stderr, stdout: stdout.slice(0, 300), parseErr },
          'Local comparison worker output parse error'
        );
        resolve({
          comparisonId: jobPayload.comparisonId,
          organizationId: jobPayload.organizationId,
          taskId: jobPayload.taskId,
          status: 'failed',
          engineUsed: 'error',
          addedCount: 0,
          removedCount: 0,
          modifiedCount: 0,
          summary: stderr || 'Local comparison worker failed',
          errorMessage: stderr || `Exit code ${code}`,
        });
      }
    });

    child.stdin.write(
      JSON.stringify({
        ...jobPayload,
        localStorageDir: env.LOCAL_STORAGE_DIR,
      })
    );
    child.stdin.end();
  });
}

async function enqueueComparisonJobs(jobs) {
  if (!jobs || jobs.length === 0) return;
  if (!env.REDIS_ENABLED && env.STORAGE_DRIVER === 'local') {
    for (const jobPayload of jobs) {
      setImmediate(async () => {
        try {
          const result = await runLocalPythonComparison(jobPayload);
          await ingestComparisonResult(result);
        } catch (err) {
          logger.error({ err, comparisonId: jobPayload.comparisonId }, 'Local comparison execution failed');
        }
      });
    }
    return;
  }
  const queue = getQueue(QUEUE_NAMES.FILE_COMPARISONS);
  for (const jobPayload of jobs) {
    await queue.add('compare-file-versions', jobPayload, {
      jobId: `cmp_${jobPayload.comparisonId}`,
    });
  }
}

export async function scheduleAutomaticComparisonsForVersion({
  organizationId,
  taskId,
  taskFileId,
  targetVersionId,
  requestedByEmployeeId = null,
  actorUserId = null,
}) {
  const scheduled = await withTenantTransaction(organizationId, async (transaction) => {
    const settings = await OrganizationSettings.findOne({
      where: { organization_id: organizationId },
      transaction,
    });
    if (settings && settings.auto_run_comparisons === false) {
      return [];
    }

    const taskFile = await TaskFile.findOne({
      where: { id: taskFileId, organization_id: organizationId, task_id: taskId },
      include: [
        {
          model: FileVersion,
          as: 'referenceVersion',
        },
      ],
      transaction,
    });
    if (!taskFile || taskFile.category === 'manager_reference') {
      return [];
    }

    const targetVersion = await FileVersion.findOne({
      where: {
        id: targetVersionId,
        organization_id: organizationId,
        task_file_id: taskFileId,
      },
      transaction,
    });
    if (!targetVersion || targetVersion.scan_status !== 'clean') {
      return [];
    }

    const targetFamily = detectComparisonFamily(
      targetVersion.original_filename,
      targetVersion.mime_type
    );
    if (targetFamily === 'unsupported') {
      return [];
    }

    // 1. Identify Designated Reference Version (same TaskFile or matching Task manager_reference)
    let referenceVersion = null;
    if (
      taskFile.referenceVersion &&
      taskFile.referenceVersion.id !== targetVersion.id &&
      taskFile.referenceVersion.scan_status === 'clean'
    ) {
      const refFamily = detectComparisonFamily(
        taskFile.referenceVersion.original_filename,
        taskFile.referenceVersion.mime_type
      );
      if (refFamily === targetFamily) {
        referenceVersion = taskFile.referenceVersion;
      }
    }

    if (!referenceVersion) {
      const refContainers = await TaskFile.findAll({
        where: {
          organization_id: organizationId,
          task_id: taskId,
          category: 'manager_reference',
          reference_version_id: { [Op.ne]: null },
        },
        include: [{ model: FileVersion, as: 'referenceVersion' }],
        order: [['updated_at', 'DESC']],
        transaction,
      });

      for (const container of refContainers) {
        const rv = container.referenceVersion;
        if (rv && rv.id !== targetVersion.id && rv.scan_status === 'clean') {
          if (detectComparisonFamily(rv.original_filename, rv.mime_type) === targetFamily) {
            referenceVersion = rv;
            break;
          }
        }
      }
    }

    // 2. Identify Previous Employee Submission on this TaskFile
    const previousVersion = await FileVersion.findOne({
      where: {
        organization_id: organizationId,
        task_file_id: taskFileId,
        scan_status: 'clean',
        version_number: { [Op.lt]: targetVersion.version_number },
      },
      order: [['version_number', 'DESC']],
      transaction,
    });

    const pairs = [];
    if (referenceVersion) {
      pairs.push({
        comparisonType: 'reference_vs_latest',
        sourceVersion: referenceVersion,
      });
    }

    // Skip previous_vs_latest if the only prior version on this TaskFile IS the designated reference
    if (previousVersion && (!referenceVersion || previousVersion.id !== referenceVersion.id)) {
      if (
        detectComparisonFamily(previousVersion.original_filename, previousVersion.mime_type) ===
        targetFamily
      ) {
        pairs.push({
          comparisonType: 'previous_vs_latest',
          sourceVersion: previousVersion,
        });
      }
    }

    const jobsToDispatch = [];
    for (const pair of pairs) {
      const existing = await FileComparison.findOne({
        where: {
          organization_id: organizationId,
          task_file_id: taskFileId,
          comparison_type: pair.comparisonType,
          source_version_id: pair.sourceVersion.id,
          target_version_id: targetVersion.id,
        },
        transaction,
      });
      if (existing) continue;

      const comparison = await FileComparison.create(
        {
          organization_id: organizationId,
          task_id: taskId,
          task_file_id: taskFileId,
          comparison_type: pair.comparisonType,
          source_version_id: pair.sourceVersion.id,
          target_version_id: targetVersion.id,
          requested_by: requestedByEmployeeId,
          status: 'queued',
        },
        { transaction }
      );

      if (actorUserId) {
        await AuditLog.create(
          {
            organization_id: organizationId,
            actor_user_id: actorUserId,
            action: 'FILE_COMPARISON_QUEUED',
            resource_type: 'file_comparison',
            resource_id: comparison.id,
            metadata: {
              taskId,
              taskFileId,
              comparisonType: pair.comparisonType,
              sourceVersionId: pair.sourceVersion.id,
              targetVersionId: targetVersion.id,
              trigger: 'automatic',
            },
          },
          { transaction }
        );
      }

      jobsToDispatch.push({
        comparison,
        jobPayload: buildComparisonJobPayload({
          comparison,
          sourceVersion: pair.sourceVersion,
          targetVersion,
        }),
      });
    }

    return jobsToDispatch;
  });

  if (scheduled.length > 0) {
    await enqueueComparisonJobs(scheduled.map((s) => s.jobPayload));
  }

  return scheduled.map((s) => ({
    id: s.comparison.id,
    comparisonType: s.comparison.comparison_type,
    sourceVersionId: s.comparison.source_version_id,
    targetVersionId: s.comparison.target_version_id,
    status: s.comparison.status,
  }));
}

export async function triggerManualComparison(tenant, auth, taskId, payload, meta = {}) {
  if (tenant.role !== 'organization_owner' && !tenant.permissions?.has('comparison:run')) {
    throw new ForbiddenError('You do not have permission to trigger file comparisons');
  }

  const created = await withTenantTransaction(tenant.organizationId, async (transaction) => {
    await getAuthorizedTask(tenant.organizationId, taskId, tenant, transaction, false);

    const taskFile = await TaskFile.findOne({
      where: {
        id: payload.taskFileId,
        organization_id: tenant.organizationId,
        task_id: taskId,
      },
      transaction,
    });
    if (!taskFile) {
      throw new NotFoundError('Task file not found');
    }

    const sourceVersion = await FileVersion.findOne({
      where: { id: payload.sourceVersionId, organization_id: tenant.organizationId },
      include: [{ model: TaskFile, as: 'taskFile', attributes: ['id', 'task_id', 'category'] }],
      transaction,
    });
    const targetVersion = await FileVersion.findOne({
      where: { id: payload.targetVersionId, organization_id: tenant.organizationId },
      include: [{ model: TaskFile, as: 'taskFile', attributes: ['id', 'task_id', 'category'] }],
      transaction,
    });

    if (
      !sourceVersion ||
      !targetVersion ||
      sourceVersion.taskFile?.task_id !== taskId ||
      targetVersion.task_file_id !== taskFile.id
    ) {
      throw new NotFoundError('Comparison source or target file version not found for this task');
    }

    if (sourceVersion.scan_status !== 'clean' || targetVersion.scan_status !== 'clean') {
      throw new BadRequestError(
        'Both file versions must pass malware scanning before comparison',
        [],
        'FILE_NOT_SCANNED_CLEAN'
      );
    }

    const srcFam = detectComparisonFamily(sourceVersion.original_filename, sourceVersion.mime_type);
    const tgtFam = detectComparisonFamily(targetVersion.original_filename, targetVersion.mime_type);
    if (srcFam === 'unsupported' || tgtFam === 'unsupported' || srcFam !== tgtFam) {
      throw new BadRequestError(
        `Cannot compare incompatible file formats (${srcFam} vs ${tgtFam})`,
        [],
        'FORMAT_MISMATCH'
      );
    }

    const comparison = await FileComparison.create(
      {
        organization_id: tenant.organizationId,
        task_id: taskId,
        task_file_id: taskFile.id,
        comparison_type: payload.comparisonType || 'custom',
        source_version_id: sourceVersion.id,
        target_version_id: targetVersion.id,
        requested_by: tenant.employeeId,
        status: 'queued',
      },
      { transaction }
    );

    await AuditLog.create(
      {
        organization_id: tenant.organizationId,
        actor_user_id: auth.userId,
        action: 'FILE_COMPARISON_QUEUED',
        resource_type: 'file_comparison',
        resource_id: comparison.id,
        ip_address: meta.ip || null,
        user_agent: meta.userAgent || null,
        metadata: {
          taskId,
          taskFileId: taskFile.id,
          comparisonType: comparison.comparison_type,
          sourceVersionId: sourceVersion.id,
          targetVersionId: targetVersion.id,
          trigger: 'manual',
        },
      },
      { transaction }
    );

    const hydrated = await FileComparison.findOne({
      where: { id: comparison.id, organization_id: tenant.organizationId },
      include: [
        { model: TaskFile, as: 'taskFile', attributes: ['id', 'title', 'category'] },
        { model: FileVersion, as: 'sourceVersion' },
        { model: FileVersion, as: 'targetVersion' },
        EMPLOYEE_USER_INCLUDE('requestedBy'),
        { model: ComparisonArtifact, as: 'artifacts' },
      ],
      transaction,
    });

    return {
      safe: toSafeComparison(hydrated, true),
      jobPayload: buildComparisonJobPayload({ comparison, sourceVersion, targetVersion }),
    };
  });

  await enqueueComparisonJobs([created.jobPayload]);
  return created.safe;
}

export async function ingestComparisonResult(resultPayload) {
  const { organizationId, comparisonId } = resultPayload || {};
  if (!organizationId || !comparisonId) {
    logger.warn({ resultPayload }, 'Ignoring comparison result without organizationId or comparisonId');
    return null;
  }

  const outcome = await withTenantTransaction(organizationId, async (transaction) => {
    const comparison = await FileComparison.findOne({
      where: { id: comparisonId, organization_id: organizationId },
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    if (!comparison) {
      logger.warn({ comparisonId, organizationId }, 'Comparison record not found for result ingestion');
      return null;
    }

    const finalStatus = resultPayload.status === 'completed' ? 'completed' : 'failed';
    await comparison.update(
      {
        status: finalStatus,
        engine_used: resultPayload.engineUsed || comparison.engine_used || null,
        added_count: Number(resultPayload.addedCount || 0),
        removed_count: Number(resultPayload.removedCount || 0),
        modified_count: Number(resultPayload.modifiedCount || 0),
        summary: resultPayload.summary || null,
        result_json: resultPayload.resultJson || null,
        error_message: finalStatus === 'failed' ? resultPayload.errorMessage || 'Comparison failed' : null,
        started_at: resultPayload.startedAt ? new Date(resultPayload.startedAt) : comparison.started_at,
        completed_at: resultPayload.completedAt ? new Date(resultPayload.completedAt) : new Date(),
      },
      { transaction }
    );

    const expectedPrefix = `orgs/${organizationId}/tasks/${comparison.task_id}/comparisons/${comparison.id}/`;
    const artifacts = Array.isArray(resultPayload.artifacts) ? resultPayload.artifacts : [];
    for (const art of artifacts) {
      if (!art?.storageKey || !String(art.storageKey).startsWith(expectedPrefix)) {
        continue;
      }
      await ComparisonArtifact.findOrCreate({
        where: {
          organization_id: organizationId,
          storage_key: art.storageKey,
        },
        defaults: {
          organization_id: organizationId,
          comparison_id: comparison.id,
          artifact_type: art.artifactType || 'visual_diff_image',
          storage_key: art.storageKey,
          mime_type: art.mimeType || 'application/octet-stream',
          file_size: Number(art.fileSize || 0),
          metadata: art.metadata || null,
        },
        transaction,
      });
    }

    const task = await Task.findOne({
      where: { id: comparison.task_id, organization_id: organizationId },
      include: [EMPLOYEE_USER_INCLUDE('creator'), EMPLOYEE_USER_INCLUDE('assignee')],
      transaction,
    });

    const targetVersion = await FileVersion.findOne({
      where: { id: comparison.target_version_id, organization_id: organizationId },
      include: [EMPLOYEE_USER_INCLUDE('uploader')],
      transaction,
    });

    const actorUserId =
      targetVersion?.uploader?.user?.id ||
      task?.creator?.user?.id ||
      task?.assignee?.user?.id ||
      null;

    if (actorUserId) {
      await AuditLog.create(
        {
          organization_id: organizationId,
          actor_user_id: actorUserId,
          action: finalStatus === 'completed' ? 'FILE_COMPARISON_COMPLETED' : 'FILE_COMPARISON_FAILED',
          resource_type: 'file_comparison',
          resource_id: comparison.id,
          metadata: {
            taskId: comparison.task_id,
            engineUsed: comparison.engine_used,
            addedCount: comparison.added_count,
            removedCount: comparison.removed_count,
            modifiedCount: comparison.modified_count,
          },
        },
        { transaction }
      );
    }

    const activity = await recordTaskActivity({
      organizationId,
      taskId: comparison.task_id,
      actorEmployeeId: targetVersion?.uploaded_by || null,
      activityType: `comparison.${finalStatus}`,
      entityType: 'file_comparison',
      entityId: comparison.id,
      summary:
        resultPayload.summary ||
        `File comparison ${finalStatus} (${comparison.comparison_type})`,
      metadata: {
        comparisonType: comparison.comparison_type,
        engineUsed: comparison.engine_used,
        addedCount: comparison.added_count,
        removedCount: comparison.removed_count,
        modifiedCount: comparison.modified_count,
      },
      transaction,
    });

    const hydrated = await FileComparison.findOne({
      where: { id: comparison.id, organization_id: organizationId },
      include: [
        { model: TaskFile, as: 'taskFile', attributes: ['id', 'title', 'category'] },
        { model: FileVersion, as: 'sourceVersion' },
        { model: FileVersion, as: 'targetVersion' },
        EMPLOYEE_USER_INCLUDE('requestedBy'),
        { model: ComparisonArtifact, as: 'artifacts' },
      ],
      transaction,
    });

    const recipientMap = new Map();
    for (const party of [task?.assignee, task?.creator, targetVersion?.uploader]) {
      if (party?.user?.id && !recipientMap.has(party.user.id)) {
        recipientMap.set(party.user.id, {
          userId: party.user.id,
          employeeId: party.id,
          email: party.user.email,
        });
      }
    }

    const recipientEmails = new Set(
      [
        task?.assignee?.user?.email,
        task?.creator?.user?.email,
        targetVersion?.uploader?.user?.email,
      ].filter(Boolean)
    );

    return {
      safe: toSafeComparison(hydrated, true),
      activity: {
        id: activity.id,
        taskId: comparison.task_id,
        activityType: activity.activity_type,
        summary: activity.summary,
        createdAt: activity.createdAt || activity.created_at || null,
      },
      taskNumber: task?.task_number || '',
      taskTitle: task?.title || '',
      recipientEmails: [...recipientEmails],
      inAppRecipients: [...recipientMap.values()],
    };
  });

  if (!outcome) return null;

  for (const email of outcome.recipientEmails) {
    await enqueueEmail({
      to: email,
      subject: `File Comparison ${outcome.safe.status === 'completed' ? 'Completed' : 'Failed'}: ${outcome.taskNumber}`,
      text: `${outcome.taskNumber} (${outcome.taskTitle}) — ${outcome.safe.comparisonType}\n${outcome.safe.summary || outcome.safe.errorMessage || ''}\nView comparison in ${env.APP_URL}/workflow/tasks/${outcome.safe.taskId}`,
    }).catch((err) => logger.warn({ email, err }, 'Failed enqueuing comparison notification email'));
  }

  await notifyOrganizationUsers({
    organizationId,
    recipients: outcome.inAppRecipients,
    eventType: `comparison.${outcome.safe.status}`,
    title: `File Comparison ${outcome.safe.status === 'completed' ? 'Completed' : 'Failed'}: ${outcome.taskNumber}`,
    body: outcome.safe.summary || outcome.safe.errorMessage || outcome.safe.comparisonType,
    resourceType: 'file_comparison',
    resourceId: outcome.safe.id,
    actionUrl: `/workflow/tasks/${outcome.safe.taskId}`,
    sendEmail: false,
  });

  emitTaskActivity(organizationId, outcome.safe.taskId, outcome.activity);

  getSocketServer()
    ?.to(`org:${organizationId}:task:${outcome.safe.taskId}`)
    ?.emit('comparison:updated', outcome.safe);
  return outcome.safe;
}

export async function listTaskComparisons(tenant, taskId, query = {}) {
  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    await getAuthorizedTask(tenant.organizationId, taskId, tenant, transaction, false);

    const { page, limit, offset } = parsePagination(query);
    const where = {
      organization_id: tenant.organizationId,
      task_id: taskId,
    };
    if (query.taskFileId) where.task_file_id = query.taskFileId;
    if (query.comparisonType) where.comparison_type = query.comparisonType;
    if (query.status) where.status = query.status;

    const { rows, count } = await FileComparison.findAndCountAll({
      where,
      include: [
        { model: TaskFile, as: 'taskFile', attributes: ['id', 'title', 'category'] },
        { model: FileVersion, as: 'sourceVersion' },
        { model: FileVersion, as: 'targetVersion' },
        EMPLOYEE_USER_INCLUDE('requestedBy'),
      ],
      order: [['created_at', 'DESC']],
      limit,
      offset,
      transaction,
    });

    const compIds = rows.map((r) => r.id);
    const artifactsByCompId = new Map();
    if (compIds.length > 0) {
      const arts = await ComparisonArtifact.findAll({
        where: { organization_id: tenant.organizationId, comparison_id: compIds },
        transaction,
      });
      for (const a of arts) {
        if (!artifactsByCompId.has(a.comparison_id)) {
          artifactsByCompId.set(a.comparison_id, []);
        }
        artifactsByCompId.get(a.comparison_id).push(a);
      }
    }

    return {
      items: rows.map((r) => {
        r.artifacts = artifactsByCompId.get(r.id) || [];
        return toSafeComparison(r, false);
      }),
      meta: buildPaginationMeta({ page, limit, total: count }),
    };
  });
}

export async function getComparisonDetails(tenant, taskId, comparisonId) {
  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    await getAuthorizedTask(tenant.organizationId, taskId, tenant, transaction, false);

    const comp = await FileComparison.findOne({
      where: {
        id: comparisonId,
        organization_id: tenant.organizationId,
        task_id: taskId,
      },
      include: [
        { model: TaskFile, as: 'taskFile', attributes: ['id', 'title', 'category'] },
        { model: FileVersion, as: 'sourceVersion' },
        { model: FileVersion, as: 'targetVersion' },
        EMPLOYEE_USER_INCLUDE('requestedBy'),
        { model: ComparisonArtifact, as: 'artifacts' },
      ],
      transaction,
    });

    if (!comp) {
      throw new NotFoundError('File comparison not found');
    }

    return toSafeComparison(comp, true);
  });
}

export async function getComparisonArtifactDownloadUrl(
  tenant,
  taskId,
  comparisonId,
  artifactId
) {
  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    await getAuthorizedTask(tenant.organizationId, taskId, tenant, transaction, false);

    const artifact = await ComparisonArtifact.findOne({
      where: {
        id: artifactId,
        organization_id: tenant.organizationId,
        comparison_id: comparisonId,
      },
      include: [
        {
          model: FileComparison,
          as: 'comparison',
          where: { task_id: taskId, organization_id: tenant.organizationId },
          attributes: ['id', 'task_id'],
        },
      ],
      transaction,
    });

    if (!artifact) {
      throw new NotFoundError('Comparison artifact not found');
    }

    const baseName = sanitizeFilename(path.basename(artifact.storage_key));
    const downloadUrl =
      env.STORAGE_DRIVER === 'local'
        ? `/api/workflow/v1/local-storage/download?key=${encodeURIComponent(artifact.storage_key)}&filename=${encodeURIComponent(baseName)}&inline=1`
        : await getSignedUrl(
            s3PublicClient,
            new GetObjectCommand({
              Bucket: env.S3_BUCKET,
              Key: artifact.storage_key,
              ResponseContentDisposition: `inline; filename="${baseName}"`,
            }),
            { expiresIn: 120 }
          );
    return {
      downloadUrl,
      artifactType: artifact.artifact_type,
      mimeType: artifact.mime_type,
      fileSize: Number(artifact.file_size || 0),
      expiresInSeconds: 120,
    };
  });
}
