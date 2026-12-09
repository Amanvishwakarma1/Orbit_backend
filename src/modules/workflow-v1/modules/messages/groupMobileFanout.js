import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { Op } from '#sequelize';
import { env } from '../../config/env.js';
import { Employee, OrgMessage, User } from '../../database/models/index.js';
import { withTenantTransaction } from '../../database/rlsContext.js';
import { getSocketServer } from '../../sockets/index.js';
import { sanitizeFilename } from '../../utils/fileSignature.js';
import { readLocalFile } from '../../utils/localStorage.js';
import { classifyPublicFileType, dispatchToHrmsSocketAndPush } from './hydroChatSync.js';

const require = createRequire(import.meta.url);
const HrmsEmployee = require('../../../../shared/models/Employee');
const HrmsChat = require('../../../../shared/models/Chat');
const HrmsChatMember = require('../../../../shared/models/ChatMember');
const HrmsMessage = require('../../../../shared/models/Message');
const HrmsAttachment = require('../../../../shared/models/Attachment');
const { Op: HrmsOp } = require('../../../../core/database/mongoOperators');
const { isCloudinaryConfigured, uploadBufferToCloudinary } = require('../../../../shared/services/cloudinaryService');

function resolveHydroEmployeeId(wfEmp, hydroEmployees) {
  if (!wfEmp) return null;
  const code = String(wfEmp.employee_code || '').trim().toLowerCase();
  const email = String(wfEmp.user?.email || '').trim().toLowerCase();

  const match = hydroEmployees.find(
    (h) =>
      (code && (String(h.emp_code || '').trim().toLowerCase() === code || String(h.id || '').trim().toLowerCase() === code)) ||
      (email && h.email && String(h.email).trim().toLowerCase() === email)
  );
  return match ? String(match.id) : null;
}

async function loadActiveHydroEmployees() {
  const rows = await HrmsEmployee.findAll({
    where: { status: { [HrmsOp.notIn]: ['PAST', 'past'] } },
    attributes: ['id', 'empCode', 'email', 'name'],
    raw: true,
  });
  return rows.map((r) => ({
    id: String(r.id),
    emp_code: r.empCode || r.emp_code || null,
    email: r.email || null,
    name: r.name || '',
  }));
}

async function findOrCreateDirectChat(senderId, recipientId, previewText, now) {
  const senderMemberships = await HrmsChatMember.findAll({
    where: { employeeId: senderId },
    attributes: ['chatId'],
    raw: true,
  });
  const candidateChatIds = senderMemberships.map((m) => m.chatId);

  if (candidateChatIds.length > 0) {
    const directChats = await HrmsChat.findAll({
      where: { id: { [HrmsOp.in]: candidateChatIds }, type: 'DIRECT' },
      attributes: ['id'],
      raw: true,
    });
    const directIds = directChats.map((c) => c.id);
    if (directIds.length > 0) {
      const peerMatch = await HrmsChatMember.findOne({
        where: { chatId: { [HrmsOp.in]: directIds }, employeeId: recipientId },
        attributes: ['chatId'],
        raw: true,
      });
      if (peerMatch) return peerMatch.chatId;
    }
  }

  const chatId = crypto.randomUUID();
  await HrmsChat.create({
    id: chatId,
    type: 'DIRECT',
    lastMessageText: previewText,
    lastMessageAt: now,
  });
  await HrmsChatMember.bulkCreate([
    { id: crypto.randomUUID(), chatId, employeeId: senderId, role: 'MEMBER' },
    { id: crypto.randomUUID(), chatId, employeeId: recipientId, role: 'MEMBER' },
  ]);
  return chatId;
}

/**
 * Separates an optional leading `> Author: snippet` quote prefix from message/caption text.
 */
export function parseQuotedChatText(rawValue) {
  const raw = String(rawValue || '').trim();
  if (!raw.startsWith('> ')) {
    return { hasQuote: false, quoteLine: '', cleanText: raw };
  }
  const nl = raw.indexOf('\n');
  const firstLine = (nl >= 0 ? raw.slice(0, nl) : raw).slice(2).trim().replace(/@{2,}/g, '@');
  const cleanText = nl >= 0 ? raw.slice(nl + 1).trim() : '';
  return {
    hasQuote: Boolean(firstLine),
    quoteLine: firstLine,
    cleanText,
  };
}

async function stageTaskAttachmentForHydro(attachment) {
  if (!attachment || (!attachment.buffer && !attachment.storageKey)) {
    return null;
  }

  try {
    const buffer = attachment.buffer || (await readLocalFile(attachment.storageKey));
    const safeName = sanitizeFilename(attachment.filename || 'attachment');
    const fileType = classifyPublicFileType(attachment.mimeType, safeName);
    let fileUrl = attachment.storageKey
      ? `/api/workflow/v1/local-storage/download?key=${encodeURIComponent(attachment.storageKey)}&filename=${encodeURIComponent(safeName)}&inline=1`
      : '';

    if (isCloudinaryConfigured()) {
      const uploaded = await uploadBufferToCloudinary(buffer, {
        folder: 'orbit-chat',
        mimeType: attachment.mimeType || 'application/octet-stream',
        originalName: safeName,
        resourceType: fileType === 'IMAGE' ? 'image' : 'raw',
      }).catch(() => null);
      if (uploaded?.secure_url && !uploaded.isFallback) {
        fileUrl = uploaded.secure_url;
      }
    }

    if (!fileUrl) return null;

    return {
      fileName: safeName,
      fileUrl,
      fileType,
      fileSize: Number(attachment.fileSize || buffer.length || 0),
      mimeType: attachment.mimeType || 'application/octet-stream',
    };
  } catch (err) {
    console.warn('[TaskMobileSync] Failed staging attachment for mobile:', err?.message);
    return null;
  }
}

export async function deliverTaskChatToMobile({
  organizationId,
  taskId = null,
  taskNumber = null,
  taskTitle = null,
  messageId = null,
  fileVersionId = null,
  senderEmployeeId,
  senderUserId = null,
  senderName = 'Team Member',
  recipientEmployeeIds = [],
  content = '',
  orgMessageBody = null,
  pushTitle = null,
  notifBody = null,
  attachment = null,
  createdAt = new Date(),
}) {
  if (env.isTest || !organizationId || !senderEmployeeId) return;

  const uniqueRecipientIds = Array.from(
    new Set(
      (recipientEmployeeIds || [])
        .map((id) => (id ? String(id) : null))
        .filter((id) => id && id !== String(senderEmployeeId))
    )
  );
  if (uniqueRecipientIds.length === 0) return;

  try {
    const involvedEmployees = await Employee.findAll({
      where: {
        id: { [Op.in]: [String(senderEmployeeId), ...uniqueRecipientIds] },
        organization_id: organizationId,
      },
      include: [{ model: User, as: 'user', attributes: ['id', 'name', 'email'] }],
    });

    const empById = new Map(involvedEmployees.map((emp) => [String(emp.id), emp]));
    const senderEmp = empById.get(String(senderEmployeeId)) || null;
    const effectiveSenderName = senderName || senderEmp?.user?.name || 'Team Member';
    const effectiveSenderUserId = senderUserId || senderEmp?.user?.id || null;

    const stagedAttachment = await stageTaskAttachmentForHydro(attachment);
    const storedContent = String(content || '').trim();
    if (!storedContent && !stagedAttachment) return;

    const publicMsgType = stagedAttachment
      ? stagedAttachment.fileType === 'IMAGE'
        ? 'IMAGE'
        : 'DOCUMENT'
      : 'TEXT';
    const resolvedNotifBody =
      String(notifBody || '').trim() ||
      storedContent ||
      (stagedAttachment ? stagedAttachment.fileName : 'Sent a message');

    const hydroEmployees = await loadActiveHydroEmployees();
    const hydroSenderId = resolveHydroEmployeeId(senderEmp, hydroEmployees) || 'admin';
    const now = createdAt ? new Date(createdAt) : new Date();
    const createdIso = now.toISOString();
    const dispatches = [];

    if (taskId) {
      const displayTaskTitle =
        taskTitle && taskNumber && !taskTitle.toLowerCase().includes(String(taskNumber).toLowerCase())
          ? `${taskTitle} (${taskNumber})`
          : taskTitle || taskNumber || 'Task Chat';
      const incomingBubbleText = storedContent
        ? `~ ${effectiveSenderName}\n${storedContent}`
        : `~ ${effectiveSenderName}`;
      const sharedAttachments = stagedAttachment
        ? [
            {
              id: String(fileVersionId || messageId || crypto.randomUUID()),
              messageId: String(messageId || fileVersionId || crypto.randomUUID()),
              fileName: stagedAttachment.fileName,
              fileUrl: stagedAttachment.fileUrl,
              fileType: stagedAttachment.fileType,
              fileSize: stagedAttachment.fileSize,
              mimeType: stagedAttachment.mimeType,
            },
          ]
        : [];
      const eventMsgId = String(messageId || fileVersionId || crypto.randomUUID());

      for (const recipientId of uniqueRecipientIds) {
        const recipientEmp = empById.get(recipientId);
        const hydroRecipientId = resolveHydroEmployeeId(recipientEmp, hydroEmployees);
        if (!hydroRecipientId || hydroRecipientId === hydroSenderId) continue;

        dispatches.push({
          chatId: String(taskId),
          messageId: eventMsgId,
          senderId: `task_peer:${hydroSenderId}`,
          senderName: effectiveSenderName,
          pushTitle: pushTitle || displayTaskTitle,
          recipientId: hydroRecipientId,
          content: incomingBubbleText,
          notifBody: `${effectiveSenderName}: ${resolvedNotifBody}`,
          type: publicMsgType,
          channelType: 'task',
          channelName: displayTaskTitle,
          attachments: sharedAttachments,
          createdAt: createdIso,
        });
      }

      if (hydroSenderId && hydroSenderId !== 'admin') {
        dispatches.push({
          chatId: String(taskId),
          messageId: eventMsgId,
          senderId: hydroSenderId,
          senderName: effectiveSenderName,
          recipientId: hydroSenderId,
          content: storedContent || stagedAttachment?.fileName || 'File',
          type: publicMsgType,
          channelType: 'task',
          channelName: displayTaskTitle,
          attachments: sharedAttachments,
          createdAt: createdIso,
        });
      }

      await dispatchToHrmsSocketAndPush(dispatches);
      return;
    }

    const orgBody = String(
      orgMessageBody || storedContent || (stagedAttachment ? stagedAttachment.fileName : '')
    ).trim();
    const previewText = storedContent || stagedAttachment?.fileName || '[TEXT]';
    const resolvedPushTitle = pushTitle || effectiveSenderName;
    const io = getSocketServer();

    for (const recipientId of uniqueRecipientIds) {
      const recipientEmp = empById.get(recipientId);
      if (!recipientEmp) continue;

      let orgMsgId = null;
      try {
        const createdOrgMsg = await withTenantTransaction(organizationId, (transaction) =>
          OrgMessage.create(
            {
              organization_id: organizationId,
              channel_type: 'direct',
              sender_employee_id: senderEmployeeId,
              recipient_employee_id: recipientId,
              body: orgBody,
              ...(attachment?.storageKey && attachment?.filename
                ? {
                    attachment_key: attachment.storageKey,
                    attachment_name: attachment.filename,
                    attachment_mime: attachment.mimeType || 'application/octet-stream',
                    attachment_size: Number(attachment.fileSize || stagedAttachment?.fileSize || 0),
                  }
                : {}),
            },
            { transaction }
          )
        );
        orgMsgId = createdOrgMsg.id;

        if (io && recipientEmp.user?.id) {
          const chatPayload = {
            id: createdOrgMsg.id,
            organizationId,
            channelType: 'direct',
            senderEmployeeId,
            recipientEmployeeId: recipientId,
            departmentId: null,
            body: createdOrgMsg.body,
            replyToMessageId: null,
            replyTo: null,
            attachment: createdOrgMsg.attachment_key
              ? {
                  name: createdOrgMsg.attachment_name,
                  mimeType: createdOrgMsg.attachment_mime,
                  size: createdOrgMsg.attachment_size,
                }
              : null,
            sender: {
              id: senderEmployeeId,
              userId: effectiveSenderUserId,
              name: effectiveSenderName,
              email: senderEmp?.user?.email || null,
            },
            createdAt: createdOrgMsg.created_at,
          };
          io.to(`org:${organizationId}:user:${recipientEmp.user.id}`).emit('chat:message', chatPayload);
          if (effectiveSenderUserId) {
            io.to(`org:${organizationId}:user:${effectiveSenderUserId}`).emit('chat:message', chatPayload);
          }
        }
      } catch (err) {
        console.warn('[TaskChatSync] OrgMessage mirror warning:', err?.message);
      }

      const hydroRecipientId = resolveHydroEmployeeId(recipientEmp, hydroEmployees);
      if (!hydroRecipientId || hydroRecipientId === hydroSenderId) continue;

      const chatId = await findOrCreateDirectChat(hydroSenderId, hydroRecipientId, previewText, now);
      const publicMsgId = orgMsgId || crypto.randomUUID();
      await HrmsMessage.create({
        id: publicMsgId,
        chatId,
        senderId: hydroSenderId,
        content: storedContent,
        type: publicMsgType,
        status: 'SENT',
      });
      await HrmsChat.update(
        { lastMessageText: previewText, lastMessageAt: now },
        { where: { id: chatId } }
      );

      const publicAttachments = [];
      if (stagedAttachment) {
        const attId = crypto.randomUUID();
        await HrmsAttachment.create({
          id: attId,
          messageId: publicMsgId,
          fileName: stagedAttachment.fileName,
          fileUrl: stagedAttachment.fileUrl,
          fileType: stagedAttachment.fileType,
          fileSize: stagedAttachment.fileSize,
          mimeType: stagedAttachment.mimeType,
        });
        publicAttachments.push({ ...stagedAttachment, id: attId, messageId: publicMsgId });
      }

      dispatches.push({
        chatId,
        messageId: publicMsgId,
        senderId: hydroSenderId,
        senderName: effectiveSenderName,
        pushTitle: resolvedPushTitle,
        recipientId: hydroRecipientId,
        content: storedContent,
        notifBody: resolvedNotifBody,
        type: publicMsgType,
        channelType: 'direct',
        attachments: publicAttachments,
        createdAt: createdIso,
      });
    }

    await dispatchToHrmsSocketAndPush(dispatches);
  } catch (err) {
    console.warn('[TaskMobileSync] Failed:', err?.message);
  }
}

export async function deliverDirectChatToMobile({
  organizationId,
  messageId: providedMessageId = null,
  senderEmployeeId,
  senderName = 'Team Member',
  recipientEmployeeId,
  content,
  pushTitle = null,
  notifBody = null,
  createdAt = new Date(),
}) {
  if (env.isTest || !senderEmployeeId || !recipientEmployeeId || !content) return;
  try {
    const [senderEmp, recipientEmp] = await Promise.all([
      Employee.findOne({
        where: { id: senderEmployeeId, organization_id: organizationId },
        include: [{ model: User, as: 'user', attributes: ['id', 'name', 'email'] }],
      }),
      Employee.findOne({
        where: { id: recipientEmployeeId, organization_id: organizationId },
        include: [{ model: User, as: 'user', attributes: ['id', 'name', 'email'] }],
      }),
    ]);

    if (!recipientEmp) return;

    const hydroEmployees = await loadActiveHydroEmployees();
    const hydroSenderId = resolveHydroEmployeeId(senderEmp, hydroEmployees) || 'admin';
    const hydroRecipientId = resolveHydroEmployeeId(recipientEmp, hydroEmployees);
    if (!hydroRecipientId || hydroRecipientId === hydroSenderId) return;

    const now = createdAt ? new Date(createdAt) : new Date();
    const createdIso = now.toISOString();
    const messageId = providedMessageId || crypto.randomUUID();
    const chatId = await findOrCreateDirectChat(hydroSenderId, hydroRecipientId, content, now);

    await HrmsMessage.create({
      id: messageId,
      chatId,
      senderId: hydroSenderId,
      content,
      type: 'TEXT',
      status: 'SENT',
    });
    await HrmsChat.update(
      { lastMessageText: content, lastMessageAt: now },
      { where: { id: chatId } }
    );

    await dispatchToHrmsSocketAndPush([
      {
        chatId,
        messageId,
        senderId: hydroSenderId,
        senderName,
        pushTitle: pushTitle || senderName,
        recipientId: hydroRecipientId,
        content,
        notifBody: notifBody || content,
        type: 'TEXT',
        channelType: 'direct',
        attachments: [],
        createdAt: createdIso,
      },
    ]);
  } catch (err) {
    console.warn('[DirectMobileDeliver] Failed:', err?.message);
  }
}

export async function fanoutGroupMessageToMobile({
  organizationId,
  channelType,
  departmentId = null,
  departmentName = null,
  senderEmployeeId,
  senderName = 'Team Member',
  body = '',
  attachment = null,
  createdAt = new Date(),
}) {
  if (env.isTest || (channelType !== 'department' && channelType !== 'organization')) {
    return;
  }

  const groupLabel = channelType === 'organization' ? 'All Team' : (departmentName || 'Group');
  const trimmedBody = String(body || '').trim();
  const attachmentSuffix = attachment?.name ? `Attachment: ${attachment.name}` : '';
  const bodyWithAttachment = [trimmedBody, attachmentSuffix].filter(Boolean).join('\n');
  const labeledContent = bodyWithAttachment ? `[${groupLabel}] ${bodyWithAttachment}` : `[${groupLabel}]`;

  try {
    const [senderEmp, targetEmployees] = await Promise.all([
      Employee.findOne({
        where: { id: senderEmployeeId, organization_id: organizationId },
        include: [{ model: User, as: 'user', attributes: ['id', 'name', 'email'] }],
      }),
      Employee.findAll({
        where: {
          organization_id: organizationId,
          employment_status: 'active',
          id: { [Op.ne]: senderEmployeeId },
          ...(channelType === 'department' && departmentId ? { department_id: departmentId } : {}),
        },
        include: [{ model: User, as: 'user', attributes: ['id', 'name', 'email'] }],
      }),
    ]);

    if (!targetEmployees.length) return;

    const hydroEmployees = await loadActiveHydroEmployees();
    const hydroSenderId = resolveHydroEmployeeId(senderEmp, hydroEmployees) || 'admin';
    const now = createdAt ? new Date(createdAt) : new Date();
    const createdIso = now.toISOString();
    const dispatches = [];

    for (const recipientEmp of targetEmployees) {
      const hydroRecipientId = resolveHydroEmployeeId(recipientEmp, hydroEmployees);
      if (!hydroRecipientId || hydroRecipientId === hydroSenderId) continue;

      const chatId = await findOrCreateDirectChat(hydroSenderId, hydroRecipientId, labeledContent, now);
      const messageId = crypto.randomUUID();

      await HrmsMessage.create({
        id: messageId,
        chatId,
        senderId: hydroSenderId,
        content: labeledContent,
        type: 'TEXT',
        status: 'SENT',
      });
      await HrmsChat.update(
        { lastMessageText: labeledContent, lastMessageAt: now },
        { where: { id: chatId } }
      );

      dispatches.push({
        chatId,
        messageId,
        senderId: hydroSenderId,
        senderName,
        pushTitle: `${senderName} (${groupLabel})`,
        recipientId: hydroRecipientId,
        content: labeledContent,
        notifBody: labeledContent,
        type: 'TEXT',
        channelType: 'direct',
        channelName: groupLabel,
        attachments: [],
        createdAt: createdIso,
      });
    }

    await dispatchToHrmsSocketAndPush(dispatches);
  } catch (err) {
    console.warn('[GroupMobileFanout] Failed:', err?.message, { channelType, departmentId });
  }
}
