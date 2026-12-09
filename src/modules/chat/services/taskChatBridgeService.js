const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const NotificationService = require('../../hrms/notification/services/NotificationService');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const WORKFLOW_STORAGE_DIR = path.resolve(
  process.env.WORKFLOW_LOCAL_STORAGE_DIR || 'D:/hydro-copy/Hydro/workflow-backend/storage/files'
);
const HYDRO_CHAT_STORAGE_DIR = path.resolve(
  process.env.HYDRO_CHAT_STORAGE_DIR || 'D:/hydro-copy/Hydro/storage/chat'
);
const HYDRO_CHAT_UPLOAD_DIR = path.resolve(__dirname, '../../../../uploads/chat');
const PUBLIC_APP_URL = (process.env.PUBLIC_APP_URL || process.env.APP_URL || 'https://hydromaterials.in').replace(/\/+$/, '');
const WORKFLOW_INTERNAL_URL = (process.env.WORKFLOW_INTERNAL_URL || 'http://127.0.0.1:4000').replace(/\/+$/, '');
const INTERNAL_SECRET = process.env.INTERNAL_API_SECRET || process.env.JWT_SECRET || 'super_secret_hrms_token_key_2026';

const STATUS_LABELS = {
  assigned: 'Assigned',
  accepted: 'Accepted',
  in_progress: 'In Progress',
  blocked: 'Blocked',
  submitted: 'Ready for Review',
  under_review: 'Under Review',
  revision_requested: 'Revision Requested',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

function isUuid(val) {
  return typeof val === 'string' && UUID_RE.test(val.trim());
}

function deterministicUuid(seed) {
  const bytes = crypto.createHash('sha256').update(String(seed)).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function sanitizeFilename(name) {
  const base = path.basename(String(name || 'file')).replace(/[^a-zA-Z0-9._-]+/g, '_');
  return base || 'file';
}

function classifyMobileFileType(mimeType, fileName) {
  const mime = String(mimeType || '').toLowerCase();
  const ext = path.extname(String(fileName || '')).toLowerCase();
  if (mime.startsWith('image/') || ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.heic', '.bmp', '.svg'].includes(ext)) {
    return 'IMAGE';
  }
  if (ext === '.pdf' || mime === 'application/pdf') return 'PDF';
  if (['.xlsx', '.xls', '.csv'].includes(ext)) return 'EXCEL';
  if (['.doc', '.docx'].includes(ext)) return 'WORD';
  if (['.zip', '.rar', '.7z'].includes(ext)) return 'ZIP';
  return 'DOCUMENT';
}

function cleanBodyText(raw) {
  return String(raw || '').replace(/@{2,}/g, '@').trim();
}

function buildQuotedPreview(raw) {
  const clean = cleanBodyText(raw).replace(/\s+/g, ' ');
  return clean.length > 90 ? `${clean.slice(0, 87)}...` : clean;
}

function firstName(fullName, fallback = 'Teammate') {
  const clean = String(fullName || '').trim();
  if (!clean) return fallback;
  return clean.split(/\s+/)[0] || clean;
}

function formatTaskChatName(task) {
  const title = String(task.title || task.task_number || 'Task').trim();
  const num = String(task.task_number || '').trim();
  if (!num) return title;
  if (title.toLowerCase().includes(num.toLowerCase())) return title;
  return `${title} (${num})`;
}

function ensureStagedWorkflowAttachment(prefix, itemId, storageKey, filename, mimeType, fileSize) {
  if (!storageKey) return null;
  const safeName = sanitizeFilename(filename || path.basename(storageKey));
  const diskFilename = `${prefix}-${itemId}-${safeName}`;
  const destPath = path.join(HYDRO_CHAT_STORAGE_DIR, diskFilename);

  if (!fs.existsSync(destPath)) {
    const normalizedKey = String(storageKey).replace(/^\/+/, '').replace(/\.\./g, '');
    const srcPath = path.resolve(WORKFLOW_STORAGE_DIR, normalizedKey);
    if (!srcPath.startsWith(WORKFLOW_STORAGE_DIR + path.sep) || !fs.existsSync(srcPath)) {
      return null;
    }
    fs.mkdirSync(HYDRO_CHAT_STORAGE_DIR, { recursive: true });
    fs.copyFileSync(srcPath, destPath);
  }

  return {
    id: itemId,
    messageId: itemId,
    fileName: filename || safeName,
    fileUrl: `${PUBLIC_APP_URL}/storage/chat/${encodeURIComponent(diskFilename)}`,
    fileType: classifyMobileFileType(mimeType, safeName),
    fileSize: Number(fileSize || 0),
    mimeType: mimeType || 'application/octet-stream',
  };
}

/**
 * Loads mappings between Hydro location_employees and workflow.employees + workflow.users.
 */
async function loadEmployeeDirectory(sequelize) {
  const [hydroRows] = await sequelize.query(
    `SELECT id, emp_code, name, LOWER(COALESCE(email, '')) AS email, role, designation, department, status
     FROM public.location_employees`
  );
  const [wfRows] = await sequelize.query(
    `SELECT e.id AS wf_id, e.organization_id, e.user_id, e.employee_code, e.employment_status,
            u.name, LOWER(COALESCE(u.email, '')) AS email
     FROM workflow.employees e
     JOIN workflow.users u ON u.id = e.user_id`
  );

  const hydroById = new Map();
  const hydroByEmail = new Map();
  const hydroByCode = new Map();

  for (const h of hydroRows) {
    const id = String(h.id);
    const isPast = String(h.status || '').toUpperCase() === 'PAST';
    hydroById.set(id, h);
    if (!isPast) {
      if (h.email) hydroByEmail.set(h.email.trim(), h);
      if (h.emp_code) hydroByCode.set(String(h.emp_code).trim().toLowerCase(), h);
      hydroByCode.set(id.toLowerCase(), h);
    }
  }

  const wfById = new Map();
  const wfIdsByHydroKey = new Map();
  const hydroIdByWfId = new Map();

  const registerHydroMapping = (key, wfRow) => {
    if (!key) return;
    const norm = String(key).trim().toLowerCase();
    if (!wfIdsByHydroKey.has(norm)) wfIdsByHydroKey.set(norm, []);
    const arr = wfIdsByHydroKey.get(norm);
    if (!arr.includes(wfRow.wf_id)) arr.push(wfRow.wf_id);
  };

  for (const w of wfRows) {
    wfById.set(String(w.wf_id), w);
    const codeKey = String(w.employee_code || '').trim().toLowerCase();
    const emailKey = String(w.email || '').trim().toLowerCase();
    const matchedHydro =
      (codeKey && hydroByCode.get(codeKey)) ||
      (emailKey && hydroByEmail.get(emailKey)) ||
      null;

    if (matchedHydro) {
      const hId = String(matchedHydro.id);
      hydroIdByWfId.set(String(w.wf_id), hId);
      registerHydroMapping(hId, w);
      if (matchedHydro.emp_code) registerHydroMapping(matchedHydro.emp_code, w);
      if (matchedHydro.email) registerHydroMapping(matchedHydro.email, w);
    } else if (codeKey === 'admin') {
      hydroIdByWfId.set(String(w.wf_id), 'admin');
      registerHydroMapping('admin', w);
    }
    if (codeKey) registerHydroMapping(codeKey, w);
    if (emailKey) registerHydroMapping(emailKey, w);
  }

  return { hydroById, wfById, wfIdsByHydroKey, hydroIdByWfId };
}

function resolveUserContext(directory, rawUserOrId) {
  const candidates = [];
  if (typeof rawUserOrId === 'string') {
    candidates.push(rawUserOrId);
  } else if (rawUserOrId && typeof rawUserOrId === 'object') {
    if (rawUserOrId.id) candidates.push(rawUserOrId.id);
    if (rawUserOrId.empCode) candidates.push(rawUserOrId.empCode);
    if (rawUserOrId.email) candidates.push(rawUserOrId.email);
    if (rawUserOrId.userId) candidates.push(rawUserOrId.userId);
  }

  let primaryHydro = null;
  for (const c of candidates) {
    const h = directory.hydroById.get(String(c));
    if (h) {
      primaryHydro = h;
      break;
    }
  }

  const hydroId = primaryHydro
    ? String(primaryHydro.id)
    : candidates[0]
      ? String(candidates[0])
      : 'admin';

  if (primaryHydro) {
    if (primaryHydro.emp_code) candidates.push(primaryHydro.emp_code);
    if (primaryHydro.email) candidates.push(primaryHydro.email);
  }

  const wfIdSet = new Set();
  for (const c of candidates) {
    const arr = directory.wfIdsByHydroKey.get(String(c).trim().toLowerCase());
    if (arr) {
      for (const wfId of arr) wfIdSet.add(String(wfId));
    }
  }

  const wfIds = [...wfIdSet];
  const isAdmin =
    String(rawUserOrId?.role || primaryHydro?.role || '').toUpperCase() === 'ADMIN' ||
    hydroId.toLowerCase() === 'admin';

  return {
    hydroId,
    hydroEmp: primaryHydro,
    wfIds,
    isAdmin,
    senderName: primaryHydro?.name || rawUserOrId?.name || (isAdmin ? 'Admin' : 'Team Member'),
  };
}

async function fetchAuthorizedTaskRow(sequelize, taskId, userCtx) {
  if (!isUuid(taskId)) return null;
  const [rows] = await sequelize.query(
    `SELECT t.id, t.organization_id, t.task_number, t.title, t.description, t.status, t.priority,
            t.assigned_to, t.created_by, t.created_at, t.updated_at, d.name AS department_name
     FROM workflow.tasks t
     LEFT JOIN workflow.departments d ON d.id = t.department_id
     WHERE t.id = :taskId AND t.deleted_at IS NULL
     LIMIT 1`,
    { replacements: { taskId } }
  );
  const task = rows[0];
  if (!task) return null;

  if (userCtx.isAdmin) return task;
  if (userCtx.wfIds.length === 0) return null;

  const wfIdSet = new Set(userCtx.wfIds);
  if (wfIdSet.has(String(task.assigned_to)) || wfIdSet.has(String(task.created_by))) {
    return task;
  }

  const [assoc] = await sequelize.query(
    `SELECT 1 AS ok FROM workflow.task_comments
      WHERE task_id = :taskId AND deleted_at IS NULL
        AND (author_employee_id IN (:wfIds) OR EXISTS (
          SELECT 1 FROM jsonb_array_elements_text(mentions) m WHERE m IN (:wfIds)
        ))
     UNION ALL
     SELECT 1 FROM workflow.file_versions fv
      JOIN workflow.task_files tf ON tf.id = fv.task_file_id
      WHERE tf.task_id = :taskId AND fv.uploaded_by IN (:wfIds)
     UNION ALL
     SELECT 1 FROM workflow.task_requirements tr
      LEFT JOIN workflow.requirement_recipients rr ON rr.requirement_id = tr.id
      WHERE tr.task_id = :taskId AND (tr.requested_by IN (:wfIds) OR rr.recipient_employee_id IN (:wfIds))
     LIMIT 1`,
    { replacements: { taskId, wfIds: userCtx.wfIds } }
  );
  return assoc.length > 0 ? task : null;
}

async function collectTaskParticipantHydroIds(sequelize, directory, task, excludeHydroId = null) {
  const wfIdSet = new Set();
  if (task.assigned_to) wfIdSet.add(String(task.assigned_to));
  if (task.created_by) wfIdSet.add(String(task.created_by));

  const [extras] = await sequelize.query(
    `SELECT author_employee_id AS wf_id FROM workflow.task_comments WHERE task_id = :taskId AND deleted_at IS NULL
     UNION
     SELECT m AS wf_id FROM workflow.task_comments, LATERAL jsonb_array_elements_text(mentions) m WHERE task_id = :taskId AND deleted_at IS NULL
     UNION
     SELECT fv.uploaded_by AS wf_id FROM workflow.file_versions fv JOIN workflow.task_files tf ON tf.id = fv.task_file_id WHERE tf.task_id = :taskId
     UNION
     SELECT requested_by AS wf_id FROM workflow.task_requirements WHERE task_id = :taskId
     UNION
     SELECT rr.recipient_employee_id AS wf_id FROM workflow.requirement_recipients rr JOIN workflow.task_requirements tr ON tr.id = rr.requirement_id WHERE tr.task_id = :taskId`,
    { replacements: { taskId: task.id } }
  );

  for (const row of extras) {
    if (row.wf_id) wfIdSet.add(String(row.wf_id));
  }

  const hydroIds = [];
  const seen = new Set();
  for (const wfId of wfIdSet) {
    const hId = directory.hydroIdByWfId.get(wfId);
    if (!hId || (excludeHydroId && hId === String(excludeHydroId))) continue;
    if (seen.has(hId)) continue;
    seen.add(hId);
    hydroIds.push({ hydroId: hId, wfId });
  }
  return hydroIds;
}

/**
 * Checks whether a chatId corresponds to an existing workflow task.
 */
function isWorkflowBridgeEnabled(sequelize) {
  return process.env.WORKFLOW_ENABLED === 'true' && sequelize?.getDialect?.() === 'postgres';
}

exports.isWorkflowTaskChat = async (sequelize, chatId) => {
  if (!isWorkflowBridgeEnabled(sequelize) || !isUuid(chatId)) return false;
  const [rows] = await sequelize.query(
    `SELECT id FROM workflow.tasks WHERE id = :chatId AND deleted_at IS NULL LIMIT 1`,
    { replacements: { chatId } }
  );
  return rows.length > 0;
};

/**
 * Returns descriptor for a single task chat (used by POST /chat/direct when tapping a task or notification).
 */
exports.getTaskChatDescriptor = async (sequelize, taskId, rawUserOrId) => {
  if (!isWorkflowBridgeEnabled(sequelize) || !isUuid(taskId)) return null;
  const directory = await loadEmployeeDirectory(sequelize);
  const userCtx = resolveUserContext(directory, rawUserOrId);
  const task = await fetchAuthorizedTaskRow(sequelize, taskId, userCtx);
  if (!task) return null;

  const taskChatName = formatTaskChatName(task);
  const statusLabel = STATUS_LABELS[task.status] || task.status || 'Active';
  const assignee = task.assigned_to ? directory.wfById.get(String(task.assigned_to)) : null;

  return {
    chatId: task.id,
    id: task.id,
    type: 'GROUP',
    title: taskChatName,
    otherUser: {
      id: task.id,
      name: taskChatName,
      email: task.task_number,
      role: 'TASK_CHAT',
      designation: assignee ? `${statusLabel} • ${assignee.name}` : statusLabel,
      department: task.department_name ? `${task.task_number} • ${task.department_name}` : task.task_number,
      gender: null,
      avatar: null,
      isOnline: false,
      lastSeen: task.updated_at || task.created_at,
    },
  };
};

/**
 * Lists all workflow tasks accessible to the user, formatted for both /chat/employees and /chat/conversations.
 */
exports.listMobileTaskChats = async (sequelize, rawUserOrId, { search = '', department = 'ALL' } = {}) => {
  if (!isWorkflowBridgeEnabled(sequelize)) return [];
  try {
    const directory = await loadEmployeeDirectory(sequelize);
    const userCtx = resolveUserContext(directory, rawUserOrId);
    if (!userCtx.isAdmin && userCtx.wfIds.length === 0) return [];

    const hasWfIds = userCtx.wfIds.length > 0;
    const wfFilterSql = hasWfIds
      ? `(
          t.assigned_to IN (:wfIds)
          OR t.created_by IN (:wfIds)
          OR EXISTS (
            SELECT 1 FROM workflow.task_comments c
            WHERE c.task_id = t.id AND c.deleted_at IS NULL
              AND (c.author_employee_id IN (:wfIds) OR EXISTS (
                SELECT 1 FROM jsonb_array_elements_text(c.mentions) m WHERE m IN (:wfIds)
              ))
          )
          OR EXISTS (
            SELECT 1 FROM workflow.file_versions fv
            JOIN workflow.task_files tf ON tf.id = fv.task_file_id
            WHERE tf.task_id = t.id AND fv.uploaded_by IN (:wfIds)
          )
          OR EXISTS (
            SELECT 1 FROM workflow.task_requirements tr
            LEFT JOIN workflow.requirement_recipients rr ON rr.requirement_id = tr.id
            WHERE tr.task_id = t.id AND (tr.requested_by IN (:wfIds) OR rr.recipient_employee_id IN (:wfIds))
          )
        )`
      : 'TRUE';

    const [tasks] = await sequelize.query(
      `SELECT t.id, t.organization_id, t.task_number, t.title, t.description, t.status, t.priority,
              t.assigned_to, t.created_by, t.created_at, t.updated_at, d.name AS department_name
       FROM workflow.tasks t
       LEFT JOIN workflow.departments d ON d.id = t.department_id
       WHERE t.deleted_at IS NULL
         AND t.status <> 'cancelled'
         AND ${wfFilterSql}
       ORDER BY t.updated_at DESC
       LIMIT 150`,
      { replacements: hasWfIds ? { wfIds: userCtx.wfIds } : {} }
    );

    if (tasks.length === 0) return [];

    const taskIds = tasks.map((t) => t.id);

    const [comments] = await sequelize.query(
      `SELECT id, task_id, author_employee_id, body, seen_by_employee_ids, deleted_for_employee_ids, created_at
       FROM workflow.task_comments
       WHERE task_id IN (:taskIds) AND deleted_at IS NULL
       ORDER BY created_at DESC`,
      { replacements: { taskIds } }
    );

    const [files] = await sequelize.query(
      `SELECT fv.id, tf.task_id, fv.uploaded_by, fv.original_filename, fv.mime_type,
              fv.change_description, fv.seen_by_employee_ids, fv.uploaded_at
       FROM workflow.file_versions fv
       JOIN workflow.task_files tf ON tf.id = fv.task_file_id
       WHERE tf.task_id IN (:taskIds)
       ORDER BY fv.uploaded_at DESC`,
      { replacements: { taskIds } }
    );

    const [reqs] = await sequelize.query(
      `SELECT id, task_id, requested_by, title, status, created_at
       FROM workflow.task_requirements
       WHERE task_id IN (:taskIds)
       ORDER BY created_at DESC`,
      { replacements: { taskIds } }
    );

    const [reqResps] = await sequelize.query(
      `SELECT rr.id, tr.task_id, rr.recipient_employee_id, rr.response_type, rr.message, rr.created_at
       FROM workflow.requirement_responses rr
       JOIN workflow.task_requirements tr ON tr.id = rr.requirement_id
       WHERE tr.task_id IN (:taskIds)
       ORDER BY rr.created_at DESC`,
      { replacements: { taskIds } }
    );

    const myWfSet = new Set(userCtx.wfIds);
    const latestByTask = new Map();
    const unreadByTask = new Map();

    const considerLatest = (taskId, tsVal, text, senderWfId) => {
      if (!tsVal || !text) return;
      const ms = new Date(tsVal).getTime();
      if (Number.isNaN(ms)) return;
      const prev = latestByTask.get(taskId);
      if (!prev || ms > prev.ms) {
        const senderHydro = senderWfId && myWfSet.has(String(senderWfId))
          ? userCtx.hydroId
          : (senderWfId ? `task_peer:${directory.hydroIdByWfId.get(String(senderWfId)) || senderWfId}` : null);
        latestByTask.set(taskId, {
          ms,
          lastMessageAt: new Date(ms).toISOString(),
          lastMessageText: text,
          lastSenderId: senderHydro,
        });
      }
    };

    for (const c of comments) {
      const hiddenList = Array.isArray(c.deleted_for_employee_ids) ? c.deleted_for_employee_ids : [];
      if (hiddenList.some((id) => myWfSet.has(String(id)))) continue;

      const authorName = directory.wfById.get(String(c.author_employee_id))?.name || 'Teammate';
      const isOwn = myWfSet.has(String(c.author_employee_id));
      const clean = cleanBodyText(c.body).replace(/\s+/g, ' ');
      const preview = isOwn ? clean : `${firstName(authorName)}: ${clean}`;
      considerLatest(c.task_id, c.created_at, preview, c.author_employee_id);

      if (!isOwn && hasWfIds) {
        const seenList = Array.isArray(c.seen_by_employee_ids) ? c.seen_by_employee_ids : [];
        const isSeen = seenList.some((id) => myWfSet.has(String(id)));
        if (!isSeen) {
          unreadByTask.set(c.task_id, (unreadByTask.get(c.task_id) || 0) + 1);
        }
      }
    }

    for (const fv of files) {
      const uploaderName = directory.wfById.get(String(fv.uploaded_by))?.name || 'Teammate';
      const isOwn = myWfSet.has(String(fv.uploaded_by));
      const fileType = classifyMobileFileType(fv.mime_type, fv.original_filename);
      const icon = fileType === 'IMAGE' ? '📷' : '📄';
      const baseLabel = `${icon} ${fv.original_filename}`;
      const preview = isOwn ? baseLabel : `${firstName(uploaderName)}: ${baseLabel}`;
      considerLatest(fv.task_id, fv.uploaded_at, preview, fv.uploaded_by);

      if (!isOwn && hasWfIds) {
        const seenList = Array.isArray(fv.seen_by_employee_ids) ? fv.seen_by_employee_ids : [];
        const isSeen = seenList.some((id) => myWfSet.has(String(id)));
        if (!isSeen) {
          unreadByTask.set(fv.task_id, (unreadByTask.get(fv.task_id) || 0) + 1);
        }
      }
    }

    for (const r of reqs) {
      const reqName = directory.wfById.get(String(r.requested_by))?.name || 'Teammate';
      const isOwn = myWfSet.has(String(r.requested_by));
      const preview = `${isOwn ? '' : `${firstName(reqName)}: `}🔗 Dependency: ${r.title}`;
      considerLatest(r.task_id, r.created_at, preview, r.requested_by);
    }

    for (const rr of reqResps) {
      const respName = directory.wfById.get(String(rr.recipient_employee_id))?.name || 'Teammate';
      const isOwn = myWfSet.has(String(rr.recipient_employee_id));
      const clean = cleanBodyText(rr.message).replace(/\s+/g, ' ');
      const preview = `${isOwn ? '' : `${firstName(respName)}: `}${clean}`;
      considerLatest(rr.task_id, rr.created_at, preview, rr.recipient_employee_id);
    }

    const searchTerm = String(search || '').trim().toLowerCase();
    const deptFilter = String(department || 'ALL').trim();

    const items = [];
    for (const t of tasks) {
      if (deptFilter && deptFilter !== 'ALL') {
        if (String(t.department_name || '').trim().toLowerCase() !== deptFilter.toLowerCase()) {
          continue;
        }
      }

      const taskChatName = formatTaskChatName(t);
      const assigneeName = directory.wfById.get(String(t.assigned_to))?.name || 'Unassigned';
      const creatorName = directory.wfById.get(String(t.created_by))?.name || 'Manager';
      const statusLabel = STATUS_LABELS[t.status] || t.status || 'Active';

      let latest = latestByTask.get(t.id);
      if (!latest) {
        const desc = cleanBodyText(t.description).replace(/\s+/g, ' ');
        const fallbackText = desc
          ? `📋 ${desc}`
          : `📋 Assigned to ${assigneeName}`;
        latest = {
          lastMessageAt: new Date(t.created_at).toISOString(),
          lastMessageText: fallbackText,
          lastSenderId: myWfSet.has(String(t.created_by)) ? userCtx.hydroId : null,
        };
      }

      if (searchTerm) {
        const haystack = `${taskChatName} ${t.task_number} ${assigneeName} ${creatorName} ${t.department_name || ''} ${latest.lastMessageText || ''}`.toLowerCase();
        if (!haystack.includes(searchTerm)) continue;
      }

      const unreadCount = unreadByTask.get(t.id) || 0;

      items.push({
        id: t.id,
        chatId: t.id,
        type: 'GROUP',
        name: taskChatName,
        title: taskChatName,
        email: t.task_number,
        role: 'TASK_CHAT',
        designation: `${statusLabel} • ${assigneeName}`,
        department: t.department_name ? `${t.task_number} • ${t.department_name}` : t.task_number,
        gender: null,
        avatar: null,
        isOnline: false,
        lastSeen: latest.lastMessageAt,
        status: 'ACTIVE',
        lastMessageText: latest.lastMessageText,
        lastMessageAt: latest.lastMessageAt,
        lastSenderId: latest.lastSenderId,
        unreadCount,
        isTaskChat: true,
        taskId: t.id,
        taskNumber: t.task_number,
        otherUser: {
          id: t.id,
          name: taskChatName,
          email: t.task_number,
          designation: `${statusLabel} • ${assigneeName}`,
          department: t.department_name ? `${t.task_number} • ${t.department_name}` : t.task_number,
          gender: null,
          avatar: null,
          isOnline: false,
          lastSeen: latest.lastMessageAt,
        },
      });
    }

    return items;
  } catch (err) {
    console.warn('[TaskChatBridge] Failed listing mobile task chats:', err.message);
    return [];
  }
};

/**
 * Marks comments and file versions in a task chat as seen by the given mobile user.
 * Notifies workflow-backend so web seen receipts stay synced.
 */
exports.markTaskChatSeenByUser = async (sequelize, taskId, rawUserOrId) => {
  if (!isWorkflowBridgeEnabled(sequelize) || !isUuid(taskId)) return { updatedCount: 0 };
  const directory = await loadEmployeeDirectory(sequelize);
  const userCtx = resolveUserContext(directory, rawUserOrId);
  const primaryWfId = userCtx.wfIds[0];
  if (!primaryWfId) return { updatedCount: 0 };

  const task = await fetchAuthorizedTaskRow(sequelize, taskId, userCtx);
  if (!task) return { updatedCount: 0 };

  const [unseenComments] = await sequelize.query(
    `SELECT id, seen_by_employee_ids
     FROM workflow.task_comments
     WHERE task_id = :taskId AND deleted_at IS NULL AND author_employee_id <> :wfId`,
    { replacements: { taskId, wfId: primaryWfId } }
  );

  const commentIds = [];
  for (const row of unseenComments) {
    const arr = Array.isArray(row.seen_by_employee_ids) ? row.seen_by_employee_ids : [];
    if (!arr.includes(primaryWfId)) {
      const next = JSON.stringify([...arr, primaryWfId]);
      await sequelize.query(
        `UPDATE workflow.task_comments SET seen_by_employee_ids = :next::jsonb WHERE id = :id`,
        { replacements: { next, id: row.id } }
      );
      commentIds.push(row.id);
    }
  }

  const [unseenFiles] = await sequelize.query(
    `SELECT fv.id, fv.seen_by_employee_ids
     FROM workflow.file_versions fv
     JOIN workflow.task_files tf ON tf.id = fv.task_file_id
     WHERE tf.task_id = :taskId AND fv.uploaded_by <> :wfId`,
    { replacements: { taskId, wfId: primaryWfId } }
  );

  const fileVersionIds = [];
  for (const fv of unseenFiles) {
    const arr = Array.isArray(fv.seen_by_employee_ids) ? fv.seen_by_employee_ids : [];
    if (!arr.includes(primaryWfId)) {
      const next = JSON.stringify([...arr, primaryWfId]);
      await sequelize.query(
        `UPDATE workflow.file_versions SET seen_by_employee_ids = :next::jsonb WHERE id = :id`,
        { replacements: { next, id: fv.id } }
      );
      fileVersionIds.push(fv.id);
    }
  }

  if (commentIds.length > 0 || fileVersionIds.length > 0) {
    notifyWorkflowBackend({
      type: 'seen',
      organizationId: task.organization_id,
      taskId,
      employeeId: primaryWfId,
      commentIds,
      fileVersionIds,
    }).catch(() => {});
  }

  return { updatedCount: commentIds.length + fileVersionIds.length };
};

/**
 * Returns full chronological message timeline (brief, comments, files/screenshots, dependencies) for ChatRoom.
 */
exports.getTaskMessagesForMobile = async (sequelize, taskId, rawUserOrId, { limit = 100, offset = 0 } = {}) => {
  if (!isWorkflowBridgeEnabled(sequelize)) return null;
  const directory = await loadEmployeeDirectory(sequelize);
  const userCtx = resolveUserContext(directory, rawUserOrId);
  const task = await fetchAuthorizedTaskRow(sequelize, taskId, userCtx);
  if (!task) return null;

  const myWfSet = new Set(userCtx.wfIds);

  const resolveSender = (wfId) => {
    const wf = wfId ? directory.wfById.get(String(wfId)) : null;
    const isMine = wfId && myWfSet.has(String(wfId));
    const hId = wfId ? directory.hydroIdByWfId.get(String(wfId)) : null;
    return {
      isMine,
      name: wf?.name || 'Team Member',
      senderId: isMine ? userCtx.hydroId : `task_peer:${hId || wfId || 'member'}`,
    };
  };

  const timeline = [];

  // 1. Task Brief at start of chat
  const briefText = cleanBodyText(task.description);
  if (briefText) {
    const sender = resolveSender(task.created_by);
    timeline.push({
      id: deterministicUuid(`brief:${task.id}`),
      chatId: task.id,
      senderId: sender.senderId,
      content: sender.isMine
        ? `📋 Task Brief:\n${briefText}`
        : `~ ${sender.name} (Task Brief)\n${briefText}`,
      type: 'TEXT',
      parentMessageId: null,
      status: 'READ',
      attachments: [],
      createdAt: new Date(task.created_at).toISOString(),
      updatedAt: new Date(task.created_at).toISOString(),
    });
  }

  // 2. Task Comments & Replies
  const [comments] = await sequelize.query(
    `SELECT id, author_employee_id, parent_comment_id, body, seen_by_employee_ids,
            deleted_for_employee_ids, edited_at, deleted_at, created_at, updated_at
     FROM workflow.task_comments
     WHERE task_id = :taskId
     ORDER BY created_at ASC`,
    { replacements: { taskId: task.id } }
  );

  const commentById = new Map(comments.map((c) => [String(c.id), c]));

  for (const c of comments) {
    const hiddenList = Array.isArray(c.deleted_for_employee_ids) ? c.deleted_for_employee_ids : [];
    if (hiddenList.some((id) => myWfSet.has(String(id)))) continue;

    const sender = resolveSender(c.author_employee_id);
    const isDeleted = Boolean(c.deleted_at);
    const rawBody = isDeleted ? 'This message was deleted' : cleanBodyText(c.body);

    let parentMessage = null;
    if (c.parent_comment_id) {
      const parent = commentById.get(String(c.parent_comment_id));
      if (parent) {
        const parentSender = resolveSender(parent.author_employee_id);
        parentMessage = {
          id: String(parent.id),
          senderId: parentSender.senderId,
          content: parent.deleted_at ? 'This message was deleted' : `${parentSender.isMine ? '' : `${parentSender.name}: `}${cleanBodyText(parent.body)}`,
          attachments: [],
        };
      }
    }

    const seenArr = Array.isArray(c.seen_by_employee_ids) ? c.seen_by_employee_ids : [];
    const status = seenArr.some((id) => !myWfSet.has(String(id))) ? 'READ' : 'SENT';

    timeline.push({
      id: String(c.id),
      chatId: task.id,
      senderId: sender.senderId,
      content: isDeleted
        ? 'This message was deleted'
        : sender.isMine
          ? rawBody
          : `~ ${sender.name}\n${rawBody}`,
      type: 'TEXT',
      parentMessageId: c.parent_comment_id ? String(c.parent_comment_id) : null,
      ...(parentMessage ? { parentMessage } : {}),
      status,
      isEdited: Boolean(c.edited_at),
      deletedForAll: isDeleted,
      attachments: [],
      createdAt: new Date(c.created_at).toISOString(),
      updatedAt: new Date(c.updated_at || c.created_at).toISOString(),
    });
  }

  // 3. Task Files & Screenshots
  const [fileVersions] = await sequelize.query(
    `SELECT fv.id, fv.version_number, fv.storage_key, fv.original_filename, fv.mime_type,
            fv.file_size, fv.uploaded_by, fv.uploaded_at, fv.change_description,
            fv.seen_by_employee_ids, tf.title AS file_title
     FROM workflow.file_versions fv
     JOIN workflow.task_files tf ON tf.id = fv.task_file_id
     WHERE tf.task_id = :taskId
     ORDER BY fv.uploaded_at ASC`,
    { replacements: { taskId: task.id } }
  );

  for (const fv of fileVersions) {
    const sender = resolveSender(fv.uploaded_by);
    const att = ensureStagedWorkflowAttachment(
      'task',
      fv.id,
      fv.storage_key,
      fv.original_filename,
      fv.mime_type,
      fv.file_size
    );
    const caption = cleanBodyText(fv.change_description);
    const msgLabel = caption && caption !== `Uploaded ${fv.original_filename}`
      ? caption
      : `v${fv.version_number} • ${fv.original_filename}`;
    const msgType = att ? (att.fileType === 'IMAGE' ? 'IMAGE' : 'DOCUMENT') : 'TEXT';
    const seenArr = Array.isArray(fv.seen_by_employee_ids) ? fv.seen_by_employee_ids : [];
    const status = seenArr.some((id) => !myWfSet.has(String(id))) ? 'READ' : 'SENT';

    timeline.push({
      id: String(fv.id),
      chatId: task.id,
      senderId: sender.senderId,
      content: sender.isMine ? msgLabel : `~ ${sender.name}\n${msgLabel}`,
      type: msgType,
      parentMessageId: null,
      status,
      attachments: att ? [att] : [],
      createdAt: new Date(fv.uploaded_at).toISOString(),
      updatedAt: new Date(fv.uploaded_at).toISOString(),
    });
  }

  // 4. Dependencies & Responses
  const [reqs] = await sequelize.query(
    `SELECT id, requested_by, title, description, status, created_at
     FROM workflow.task_requirements
     WHERE task_id = :taskId
     ORDER BY created_at ASC`,
    { replacements: { taskId: task.id } }
  );
  const reqTitleMap = new Map(reqs.map((r) => [String(r.id), r.title]));

  for (const r of reqs) {
    const sender = resolveSender(r.requested_by);
    const desc = cleanBodyText(r.description);
    const text = `🔗 Dependency Request: "${r.title}"${desc ? `\n${desc}` : ''}\nStatus: ${r.status}`;
    timeline.push({
      id: deterministicUuid(`req:${r.id}`),
      chatId: task.id,
      senderId: sender.senderId,
      content: sender.isMine ? text : `~ ${sender.name}\n${text}`,
      type: 'TEXT',
      parentMessageId: null,
      status: 'READ',
      attachments: [],
      createdAt: new Date(r.created_at).toISOString(),
      updatedAt: new Date(r.created_at).toISOString(),
    });
  }

  if (reqs.length > 0) {
    const reqIds = reqs.map((r) => r.id);
    const [resps] = await sequelize.query(
      `SELECT id, requirement_id, recipient_employee_id, response_type, message, created_at
       FROM workflow.requirement_responses
       WHERE requirement_id IN (:reqIds)
       ORDER BY created_at ASC`,
      { replacements: { reqIds } }
    );

    for (const rr of resps) {
      const sender = resolveSender(rr.recipient_employee_id);
      const reqTitle = reqTitleMap.get(String(rr.requirement_id)) || 'Dependency';
      const text = `🔗 Re "${reqTitle}" (${rr.response_type}): ${cleanBodyText(rr.message)}`;
      timeline.push({
        id: deterministicUuid(`reqresp:${rr.id}`),
        chatId: task.id,
        senderId: sender.senderId,
        content: sender.isMine ? text : `~ ${sender.name}\n${text}`,
        type: 'TEXT',
        parentMessageId: null,
        status: 'READ',
        attachments: [],
        createdAt: new Date(rr.created_at).toISOString(),
        updatedAt: new Date(rr.created_at).toISOString(),
      });
    }

    const [reqAtts] = await sequelize.query(
      `SELECT id, requirement_id, uploaded_by, storage_key, filename, mime_type, file_size, created_at
       FROM workflow.requirement_attachments
       WHERE requirement_id IN (:reqIds)
       ORDER BY created_at ASC`,
      { replacements: { reqIds } }
    );

    for (const ra of reqAtts) {
      const sender = resolveSender(ra.uploaded_by);
      const att = ensureStagedWorkflowAttachment(
        'req',
        ra.id,
        ra.storage_key,
        ra.filename,
        ra.mime_type,
        ra.file_size
      );
      const reqTitle = reqTitleMap.get(String(ra.requirement_id)) || 'Dependency';
      const text = `📎 Attachment on "${reqTitle}": ${ra.filename}`;
      timeline.push({
        id: deterministicUuid(`reqatt:${ra.id}`),
        chatId: task.id,
        senderId: sender.senderId,
        content: sender.isMine ? text : `~ ${sender.name}\n${text}`,
        type: att ? (att.fileType === 'IMAGE' ? 'IMAGE' : 'DOCUMENT') : 'TEXT',
        parentMessageId: null,
        status: 'READ',
        attachments: att ? [att] : [],
        createdAt: new Date(ra.created_at).toISOString(),
        updatedAt: new Date(ra.created_at).toISOString(),
      });
    }
  }

  timeline.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

  // Paginate from the end cleanly (matching getMessages descending+reverse behavior)
  const parsedLimit = Math.max(1, Math.min(200, parseInt(limit, 10) || 100));
  const parsedOffset = Math.max(0, parseInt(offset, 10) || 0);
  const endIdx = Math.max(0, timeline.length - parsedOffset);
  const startIdx = Math.max(0, endIdx - parsedLimit);
  const sliced = timeline.slice(startIdx, endIdx);

  // Opening a task chat marks unseen comments and files as seen
  exports.markTaskChatSeenByUser(sequelize, task.id, rawUserOrId).catch(() => {});

  return sliced;
};

/**
 * Handles socket `send_message` when chatId is a Workflow Task ID.
 * Persists the message or file upload directly into workflow tables and broadcasts live to mobile + web.
 */
exports.handleMobileTaskMessageSend = async ({ sequelize, io, employeeId, userCtx, data }) => {
  if (!isWorkflowBridgeEnabled(sequelize)) {
    throw new Error('Workflow task chat is disabled');
  }
  const { chatId, content = '', type = 'TEXT', parentMessageId = null, tempId, attachments = [] } = data;
  const directory = await loadEmployeeDirectory(sequelize);
  const resolvedCtx = resolveUserContext(directory, userCtx || employeeId);
  const task = await fetchAuthorizedTaskRow(sequelize, chatId, resolvedCtx);
  if (!task) {
    throw new Error('Unauthorized or unknown task chat');
  }

  const authorWfId = resolvedCtx.wfIds[0];
  if (!authorWfId) {
    throw new Error('Workflow employee profile not found for sender');
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const trimmedText = cleanBodyText(content);
  let savedMessageId = crypto.randomUUID();
  let savedAttachments = [];
  let savedMsgType = type || 'TEXT';
  let wfEventPayload = null;

  if (Array.isArray(attachments) && attachments.length > 0) {
    const att = attachments[0];
    const urlPath = String(att.fileUrl || '');
    const basename = path.basename(urlPath.split('?')[0]);
    const uploadedDiskPath = path.join(HYDRO_CHAT_UPLOAD_DIR, basename);
    const originalFilename = sanitizeFilename(att.fileName || basename || 'mobile-attachment');
    const storageKey = `orgs/${task.organization_id}/tasks/${task.id}/${crypto.randomUUID()}_${originalFilename}`;
    const wfDestPath = path.resolve(WORKFLOW_STORAGE_DIR, storageKey);

    let fileBuf = Buffer.alloc(0);
    if (fs.existsSync(uploadedDiskPath)) {
      fileBuf = fs.readFileSync(uploadedDiskPath);
      fs.mkdirSync(path.dirname(wfDestPath), { recursive: true });
      fs.writeFileSync(wfDestPath, fileBuf);
    }

    const sha256Hash = crypto.createHash('sha256').update(fileBuf).digest('hex');
    const fileSize = Number(att.fileSize || fileBuf.length || 0);
    const mimeType = att.mimeType || 'application/octet-stream';

    // Reuse or create TaskFile
    const [existingTf] = await sequelize.query(
      `SELECT id FROM workflow.task_files WHERE organization_id = :orgId AND task_id = :taskId AND title = :title LIMIT 1`,
      { replacements: { orgId: task.organization_id, taskId: task.id, title: originalFilename } }
    );
    let taskFileId = existingTf[0]?.id;
    let nextVersionNumber = 1;
    if (!taskFileId) {
      taskFileId = crypto.randomUUID();
      await sequelize.query(
        `INSERT INTO workflow.task_files (id, organization_id, task_id, title, category, created_by, created_at, updated_at)
         VALUES (:id, :orgId, :taskId, :title, 'employee_working', :wfId, :now, :now)`,
        { replacements: { id: taskFileId, orgId: task.organization_id, taskId: task.id, title: originalFilename, wfId: authorWfId, now } }
      );
    } else {
      const [maxRows] = await sequelize.query(
        `SELECT COALESCE(MAX(version_number), 0)::int AS max_ver FROM workflow.file_versions WHERE task_file_id = :taskFileId`,
        { replacements: { taskFileId } }
      );
      nextVersionNumber = Number(maxRows[0]?.max_ver || 0) + 1;
    }

    const versionId = crypto.randomUUID();
    savedMessageId = versionId;
    const isGenericPlaceholder =
      !trimmedText ||
      trimmedText === '📷 Photo' ||
      trimmedText === `📄 ${att.fileName}` ||
      trimmedText === `📄 ${originalFilename}`;
    const changeDescription = isGenericPlaceholder ? null : trimmedText;

    await sequelize.query(
      `INSERT INTO workflow.file_versions (
         id, organization_id, task_file_id, version_number, storage_key, original_filename,
         mime_type, file_size, sha256_hash, scan_status, scan_detail, uploaded_by, uploaded_at, change_description
       ) VALUES (
         :id, :orgId, :taskFileId, :verNum, :storageKey, :origName,
         :mime, :fileSize, :sha, 'clean', 'OK', :wfId, :now, :desc
       )`,
      {
        replacements: {
          id: versionId,
          orgId: task.organization_id,
          taskFileId,
          verNum: nextVersionNumber,
          storageKey,
          origName: originalFilename,
          mime: mimeType,
          fileSize,
          sha: sha256Hash,
          wfId: authorWfId,
          now,
          desc: changeDescription,
        },
      }
    );

    const actId = crypto.randomUUID();
    const actSummary = `Uploaded v${nextVersionNumber} of "${originalFilename}" (${originalFilename})`;
    await sequelize.query(
      `INSERT INTO workflow.task_activities (
         id, organization_id, task_id, actor_employee_id, activity_type, entity_type, entity_id, summary, metadata, created_at
       ) VALUES (:id, :orgId, :taskId, :wfId, 'file.version_uploaded', 'file_version', :verId, :summary, '{}'::jsonb, :now)`,
      {
        replacements: {
          id: actId,
          orgId: task.organization_id,
          taskId: task.id,
          wfId: authorWfId,
          verId: versionId,
          summary: actSummary,
          now,
        },
      }
    );

    const safeFileType = classifyMobileFileType(mimeType, originalFilename);
    savedMsgType = safeFileType === 'IMAGE' ? 'IMAGE' : 'DOCUMENT';
    const httpsFileUrl = urlPath.startsWith('http://')
      ? `${PUBLIC_APP_URL}/static/uploads/chat/${encodeURIComponent(basename)}`
      : urlPath;

    savedAttachments = [
      {
        id: versionId,
        messageId: versionId,
        fileName: att.fileName || originalFilename,
        fileUrl: httpsFileUrl,
        fileType: safeFileType,
        fileSize,
        mimeType,
      },
    ];

    wfEventPayload = {
      type: 'file_uploaded',
      organizationId: task.organization_id,
      taskId: task.id,
      taskFileId,
      versionId,
    };
  } else {
    if (!trimmedText) return;

    let validParentCommentId = null;
    if (isUuid(parentMessageId)) {
      const [pRows] = await sequelize.query(
        `SELECT id FROM workflow.task_comments WHERE id = :pid AND task_id = :taskId LIMIT 1`,
        { replacements: { pid: parentMessageId, taskId: task.id } }
      );
      if (pRows.length > 0) {
        validParentCommentId = parentMessageId;
      }
    }

    await sequelize.query(
      `INSERT INTO workflow.task_comments (
         id, organization_id, task_id, author_employee_id, parent_comment_id, body, mentions, created_at, updated_at
       ) VALUES (
         :id, :orgId, :taskId, :wfId, :parentId, :body, '[]'::jsonb, :now, :now
       )`,
      {
        replacements: {
          id: savedMessageId,
          orgId: task.organization_id,
          taskId: task.id,
          wfId: authorWfId,
          parentId: validParentCommentId,
          body: trimmedText,
          now,
        },
      }
    );

    const actId = crypto.randomUUID();
    await sequelize.query(
      `INSERT INTO workflow.task_activities (
         id, organization_id, task_id, actor_employee_id, activity_type, entity_type, entity_id, summary, metadata, created_at
       ) VALUES (:id, :orgId, :taskId, :wfId, 'comment.created', 'task_comment', :cmtId, :summary, '{}'::jsonb, :now)`,
      {
        replacements: {
          id: actId,
          orgId: task.organization_id,
          taskId: task.id,
          wfId: authorWfId,
          cmtId: savedMessageId,
          summary: trimmedText.slice(0, 140),
          now,
        },
      }
    );

    wfEventPayload = {
      type: 'comment_created',
      organizationId: task.organization_id,
      taskId: task.id,
      commentId: savedMessageId,
    };
  }

  await sequelize.query(
    `UPDATE workflow.tasks SET updated_at = :now WHERE id = :taskId`,
    { replacements: { now, taskId: task.id } }
  );

  // Notify Desktop Web via workflow-backend
  if (wfEventPayload) {
    notifyWorkflowBackend(wfEventPayload).catch(() => {});
  }

  const taskChatName = formatTaskChatName(task);
  const senderLabel = resolvedCtx.senderName;
  const senderHydroId = String(employeeId);

  const ownMsg = {
    id: savedMessageId,
    chatId: String(task.id),
    senderId: senderHydroId,
    content: trimmedText || (savedMsgType === 'IMAGE' ? '📷 Photo' : `📄 ${savedAttachments[0]?.fileName || 'File'}`),
    type: savedMsgType,
    parentMessageId: parentMessageId || null,
    status: 'SENT',
    tempId,
    attachments: savedAttachments,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  io.to(`user:${senderHydroId}`).emit('receive_message', ownMsg);

  const participants = await collectTaskParticipantHydroIds(sequelize, directory, task, senderHydroId);
  const otherHydroIds = participants.map((p) => p.hydroId);

  const rawNotifSnippet =
    savedMsgType === 'IMAGE' && (!trimmedText || trimmedText === '📷 Photo')
      ? '📷 Photo'
      : savedAttachments[0] && (!trimmedText || trimmedText.startsWith('📄'))
        ? `📄 ${savedAttachments[0].fileName}`
        : trimmedText;

  const incomingText = trimmedText
    ? `~ ${senderLabel}\n${trimmedText}`
    : `~ ${senderLabel}`;

  const peerMsg = {
    ...ownMsg,
    senderId: `task_peer:${senderHydroId}`,
    content: incomingText,
    tempId: undefined,
  };

  if (otherHydroIds.length > 0) {
    let receiveBroadcast = io.to(`chat:${task.id}`);
    for (const rId of otherHydroIds) {
      receiveBroadcast = receiveBroadcast.to(`user:${rId}`);
    }
    receiveBroadcast.except(`user:${senderHydroId}`).emit('receive_message', peerMsg);

    const chatPayload = {
      type: 'CHAT',
      click_action: 'FLUTTER_NOTIFICATION_CLICK',
      chatId: String(task.id),
      senderId: String(task.id),
      senderName: taskChatName,
      message: `${senderLabel}: ${rawNotifSnippet}`,
      channelType: 'task',
      channelName: taskChatName,
      timestamp: nowIso,
    };

    for (const part of participants) {
      io.to(`user:${part.hydroId}`).emit('new_message_notification', {
        chatId: String(task.id),
        message: peerMsg,
      });

      // Also save in-app workflow notification for Web Bell
      const wfTarget = directory.wfById.get(part.wfId);
      if (wfTarget?.user_id) {
        sequelize.query(
          `INSERT INTO workflow.notifications (
             id, organization_id, recipient_user_id, recipient_employee_id, event_type,
             title, body, resource_type, resource_id, action_url, metadata, created_at
           ) VALUES (:id, :orgId, :uid, :empId, 'comment.created', :title, :body, 'task', :taskId, :actionUrl, :meta::jsonb, :now)`,
          {
            replacements: {
              id: crypto.randomUUID(),
              orgId: task.organization_id,
              uid: wfTarget.user_id,
              empId: part.wfId,
              title: `New message on ${task.task_number}`,
              body: `${senderLabel}: ${String(rawNotifSnippet).slice(0, 140)}`,
              taskId: task.id,
              actionUrl: `/workflow/tasks/${task.id}?tab=comments`,
              meta: JSON.stringify({ taskId: task.id, taskNumber: task.task_number }),
              now,
            },
          }
        ).catch(() => {});
      }

      NotificationService.sendToEmployee(
        part.hydroId,
        taskChatName,
        `${senderLabel}: ${rawNotifSnippet}`,
        chatPayload,
        senderHydroId
      ).catch((err) => console.warn('[TaskChat Push Error]', err.message));
    }
  }
};

exports.deleteTaskCommentFromMobile = async (sequelize, commentId, { deleteForAll, employeeId, userCtx }) => {
  if (!isWorkflowBridgeEnabled(sequelize) || !isUuid(commentId)) return false;
  const [rows] = await sequelize.query(
    `SELECT id, organization_id, task_id, author_employee_id, deleted_for_employee_ids
     FROM workflow.task_comments WHERE id = :commentId LIMIT 1`,
    { replacements: { commentId } }
  );
  if (rows.length === 0) return false;
  const c = rows[0];

  const directory = await loadEmployeeDirectory(sequelize);
  const resolved = resolveUserContext(directory, userCtx || employeeId);
  const wfId = resolved.wfIds[0];
  if (!wfId) return true;

  if (deleteForAll && String(c.author_employee_id) === String(wfId)) {
    await sequelize.query(
      `UPDATE workflow.task_comments SET deleted_at = NOW(), updated_at = NOW() WHERE id = :commentId`,
      { replacements: { commentId } }
    );
    notifyWorkflowBackend({
      type: 'comment_deleted',
      organizationId: c.organization_id,
      taskId: c.task_id,
      commentId,
    }).catch(() => {});
  } else {
    const existing = Array.isArray(c.deleted_for_employee_ids) ? c.deleted_for_employee_ids : [];
    if (!existing.includes(wfId)) {
      await sequelize.query(
        `UPDATE workflow.task_comments SET deleted_for_employee_ids = :next::jsonb WHERE id = :commentId`,
        { replacements: { next: JSON.stringify([...existing, wfId]), commentId } }
      );
    }
  }
  return true;
};

exports.editTaskCommentFromMobile = async (sequelize, commentId, content, rawUserOrId) => {
  if (!isWorkflowBridgeEnabled(sequelize) || !isUuid(commentId)) return false;
  const [rows] = await sequelize.query(
    `SELECT id, organization_id, task_id, author_employee_id FROM workflow.task_comments WHERE id = :commentId AND deleted_at IS NULL LIMIT 1`,
    { replacements: { commentId } }
  );
  if (rows.length === 0) return false;
  const c = rows[0];

  const directory = await loadEmployeeDirectory(sequelize);
  const resolved = resolveUserContext(directory, rawUserOrId);
  if (!resolved.wfIds.includes(String(c.author_employee_id))) {
    throw new Error('Only the author can edit this message');
  }

  await sequelize.query(
    `UPDATE workflow.task_comments SET body = :body, edited_at = NOW(), updated_at = NOW() WHERE id = :commentId`,
    { replacements: { body: cleanBodyText(content), commentId } }
  );
  notifyWorkflowBackend({
    type: 'comment_updated',
    organizationId: c.organization_id,
    taskId: c.task_id,
    commentId,
  }).catch(() => {});
  return true;
};

async function notifyWorkflowBackend(payload) {
  await fetch(`${WORKFLOW_INTERNAL_URL}/api/v1/internal/task-chat-event`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-internal-key': INTERNAL_SECRET,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(5000),
  });
}
