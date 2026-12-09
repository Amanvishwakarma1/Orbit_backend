import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import mongoose from 'mongoose';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { Department, Employee, OrgMessage, User } from '../../database/models/index.js';
import { sanitizeFilename } from '../../utils/fileSignature.js';
import { readLocalFile } from '../../utils/localStorage.js';

const require = createRequire(import.meta.url);
const HrmsEmployee = require('../../../../shared/models/Employee');
const HrmsChat = require('../../../../shared/models/Chat');
const HrmsChatMember = require('../../../../shared/models/ChatMember');
const HrmsMessage = require('../../../../shared/models/Message');
const HrmsAttachment = require('../../../../shared/models/Attachment');
const { Op: HrmsOp } = require('../../../../core/database/mongoOperators');
const { isCloudinaryConfigured, uploadBufferToCloudinary } = require('../../../../shared/services/cloudinaryService');

const mirroredChannelSchema = new mongoose.Schema(
  {
    public_message_id: { type: String, required: true, unique: true },
    source_message_id: { type: String, required: true },
    channel_type: { type: String, required: true },
    recipient_hydro_id: { type: String, required: true },
  },
  { timestamps: { createdAt: 'created_at', updatedAt: false }, versionKey: false, collection: 'workflow_mirrored_channel_messages' }
);

const WorkflowMirroredChannelMessage =
  mongoose.models.workflow_MirroredChannelMessage ||
  mongoose.model(
    'workflow_MirroredChannelMessage',
    mirroredChannelSchema,
    'workflow_mirrored_channel_messages'
  );

export function classifyPublicFileType(mimeType, fileName) {
  const mime = String(mimeType || '').toLowerCase();
  const ext = path.extname(String(fileName || '')).toLowerCase();
  if (mime.startsWith('image/') || ['.jpg', '.jpeg', '.png', '.gif', '.webp'].includes(ext)) {
    return 'IMAGE';
  }
  if (ext === '.pdf' || mime === 'application/pdf') return 'PDF';
  if (['.xlsx', '.xls', '.csv'].includes(ext)) return 'EXCEL';
  if (['.doc', '.docx'].includes(ext)) return 'WORD';
  if (['.zip', '.rar', '.7z'].includes(ext)) return 'ZIP';
  return 'DOCUMENT';
}

export async function dispatchToHrmsSocketAndPush(dispatches) {
  if (!Array.isArray(dispatches) || dispatches.length === 0) return;
  try {
    const { getIO } = require('../../../../sockets/socketGateway');
    const NotificationService = require('../../../hrms/notification/services/NotificationService');
    const io = getIO();

    for (const item of dispatches) {
      if (!item?.chatId || !item?.messageId || !item?.recipientId || !item?.senderId) continue;
      const recipientLookup = String(item.recipientId).trim();
      const targetEmp = await HrmsEmployee.findOne({
        where: {
          [HrmsOp.or]: [{ id: recipientLookup }, { empCode: recipientLookup }],
        },
        attributes: ['id', 'empCode', 'name'],
        raw: true,
      });

      const resolvedRecipientId = targetEmp ? String(targetEmp.id) : recipientLookup;
      const roomIds = Array.from(
        new Set([recipientLookup, resolvedRecipientId, targetEmp?.empCode ? String(targetEmp.empCode) : null].filter(Boolean))
      );

      const createdIso = item.createdAt ? new Date(item.createdAt).toISOString() : new Date().toISOString();
      const fullMsg = {
        id: String(item.messageId),
        chatId: String(item.chatId),
        senderId: String(item.senderId),
        content: item.content || '',
        type: item.type || 'TEXT',
        parentMessageId: item.parentMessageId || null,
        status: 'SENT',
        attachments: Array.isArray(item.attachments) ? item.attachments : [],
        createdAt: createdIso,
        updatedAt: createdIso,
      };

      if (io) {
        let broadcast = io.to(`chat:${item.chatId}`);
        for (const rId of roomIds) {
          broadcast = broadcast.to(`user:${rId}`).to(`employee:${rId}`);
        }
        broadcast.emit('receive_message', fullMsg);
        for (const rId of roomIds) {
          io.to(`user:${rId}`).to(`employee:${rId}`).emit('chat_updated', {
            chatId: item.chatId,
            lastMessageText: item.content,
            lastMessageAt: createdIso,
          });
        }
      }

      if (NotificationService?.sendToEmployee) {
        const pushTitle = item.pushTitle || item.senderName || 'Team Message';
        const pushBody = item.notifBody || item.content || 'Sent a message';
        await NotificationService.sendToEmployee(
          resolvedRecipientId,
          pushTitle,
          pushBody,
          { type: 'CHAT', chatId: String(item.chatId), messageId: String(item.messageId) },
          String(item.senderId)
        ).catch(() => {});
      }
    }
  } catch (err) {
    logger.warn({ err: err?.message }, 'Non-fatal in-process HRMS chat dispatch warning');
  }
}

async function buildEmployeeMapping(organizationId, transaction) {
  const wfEmployees = await Employee.findAll({
    where: { organization_id: organizationId },
    include: [{ model: User, as: 'user', attributes: ['id', 'email', 'name'] }],
    transaction,
  });

  const rawHydro = await HrmsEmployee.findAll({ raw: true });

  const hydroById = new Map();
  const hydroByEmail = new Map();
  const hydroByCode = new Map();
  const hydroEmps = rawHydro.map((r) => ({
    hydro_id: String(r.id),
    emp_code: r.empCode || r.emp_code || null,
    email: String(r.email || '').trim().toLowerCase(),
    department: String(r.department || '').trim().toLowerCase(),
    status: String(r.status || 'ACTIVE').toUpperCase(),
  }));

  for (const h of hydroEmps) {
    hydroById.set(h.hydro_id, h);
    if (h.email) hydroByEmail.set(h.email, h.hydro_id);
    if (h.emp_code) hydroByCode.set(String(h.emp_code).trim().toLowerCase(), h.hydro_id);
    hydroByCode.set(h.hydro_id.trim().toLowerCase(), h.hydro_id);
  }

  const wfToHydro = new Map();
  const hydroToWf = new Map();
  const wfEmps = wfEmployees.map((e) => ({
    wf_id: String(e.id),
    department_id: e.department_id,
    employee_code: e.employee_code,
    employment_status: e.employment_status,
    email: String(e.user?.email || '').trim().toLowerCase(),
  }));

  for (const w of wfEmps) {
    const hId =
      (w.email && hydroByEmail.get(w.email)) ||
      (w.employee_code && hydroByCode.get(String(w.employee_code).trim().toLowerCase())) ||
      null;
    if (hId) {
      wfToHydro.set(w.wf_id, hId);
      hydroToWf.set(hId, w.wf_id);
    }
  }

  return { wfToHydro, hydroToWf, wfEmps, hydroEmps, hydroById };
}

async function stageAttachmentForHydroDevices(attachmentFields) {
  if (!attachmentFields?.attachment_key) return null;
  try {
    const buffer = await readLocalFile(attachmentFields.attachment_key);
    const safeName = sanitizeFilename(attachmentFields.attachment_name || 'attachment');
    const fileType = classifyPublicFileType(attachmentFields.attachment_mime, safeName);
    let fileUrl = `/api/workflow/v1/local-storage/download?key=${encodeURIComponent(attachmentFields.attachment_key)}&filename=${encodeURIComponent(safeName)}&inline=1`;

    if (isCloudinaryConfigured()) {
      const uploaded = await uploadBufferToCloudinary(buffer, {
        folder: 'orbit-chat',
        mimeType: attachmentFields.attachment_mime || 'application/octet-stream',
        originalName: safeName,
        resourceType: fileType === 'IMAGE' ? 'image' : 'raw',
      }).catch(() => null);
      if (uploaded?.secure_url && !uploaded.isFallback) {
        fileUrl = uploaded.secure_url;
      }
    }

    return {
      fileName: safeName,
      fileUrl,
      fileType,
      fileSize: Number(attachmentFields.attachment_size || buffer.length || 0),
      mimeType: attachmentFields.attachment_mime || 'application/octet-stream',
    };
  } catch (err) {
    logger.warn({ err: err?.message }, 'Non-fatal chat attachment staging failed');
    return null;
  }
}

async function ensureDirectChatInPublic(senderHydroId, recipientHydroId, previewText, now) {
  const senderMemberships = await HrmsChatMember.findAll({
    where: { employeeId: senderHydroId },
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
        where: { chatId: { [HrmsOp.in]: directIds }, employeeId: recipientHydroId },
        attributes: ['chatId'],
        raw: true,
      });
      if (peerMatch) {
        await HrmsChat.update(
          { lastMessageText: previewText, lastMessageAt: now },
          { where: { id: peerMatch.chatId } }
        );
        return peerMatch.chatId;
      }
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
    { id: crypto.randomUUID(), chatId, employeeId: senderHydroId, role: 'MEMBER' },
    { id: crypto.randomUUID(), chatId, employeeId: recipientHydroId, role: 'MEMBER' },
  ]);
  return chatId;
}

export async function syncHydroAppDirectMessages({
  organizationId,
  currentEmployeeId,
  peerEmployeeId = null,
  transaction,
}) {
  if (env.isTest) return;
  try {
    const { wfToHydro, hydroToWf } = await buildEmployeeMapping(organizationId, transaction);
    const currentHydroId = wfToHydro.get(String(currentEmployeeId));
    if (!currentHydroId) return;

    const peerHydroId = peerEmployeeId ? wfToHydro.get(String(peerEmployeeId)) : null;
    if (peerEmployeeId && !peerHydroId) return;

    const myMemberships = await HrmsChatMember.findAll({
      where: { employeeId: currentHydroId },
      attributes: ['chatId'],
      raw: true,
    });
    const myChatIds = myMemberships.map((m) => m.chatId);
    if (myChatIds.length === 0) return;

    const directChats = await HrmsChat.findAll({
      where: { id: { [HrmsOp.in]: myChatIds }, type: 'DIRECT' },
      attributes: ['id'],
      raw: true,
    });
    const directChatIds = directChats.map((c) => c.id);
    if (directChatIds.length === 0) return;

    const peerMembers = await HrmsChatMember.findAll({
      where: {
        chatId: { [HrmsOp.in]: directChatIds },
        employeeId: peerHydroId ? peerHydroId : { [HrmsOp.ne]: currentHydroId },
      },
      attributes: ['chatId', 'employeeId'],
      raw: true,
    });

    for (const pm of peerMembers) {
      const targetWfId = hydroToWf.get(String(pm.employeeId));
      if (!targetWfId) continue;

      const appMsgs = await HrmsMessage.findAll({
        where: { chatId: pm.chatId },
        order: [['createdAt', 'DESC']],
        limit: 100,
        raw: true,
      });

      const validMsgs = appMsgs.filter((m) => m.content && String(m.content).trim().length > 0);
      if (validMsgs.length === 0) continue;

      const mirroredDocs = await WorkflowMirroredChannelMessage.find({
        public_message_id: { $in: validMsgs.map((m) => String(m.id)) },
      }).lean();
      const mirroredSet = new Set(mirroredDocs.map((d) => String(d.public_message_id)));

      for (const m of validMsgs) {
        if (mirroredSet.has(String(m.id))) continue;
        const existingWfMsg = await OrgMessage.findByPk(String(m.id), { transaction });
        if (existingWfMsg) continue;

        const senderIsCurrent = String(m.senderId) === String(currentHydroId);
        const senderWfId = senderIsCurrent ? String(currentEmployeeId) : targetWfId;
        const recipientWfId = senderIsCurrent ? targetWfId : String(currentEmployeeId);

        await OrgMessage.create(
          {
            id: String(m.id),
            organization_id: organizationId,
            channel_type: 'direct',
            sender_employee_id: senderWfId,
            recipient_employee_id: recipientWfId,
            body: m.content,
            created_at: m.createdAt || new Date(),
            updated_at: m.updatedAt || m.createdAt || new Date(),
          },
          { transaction }
        );
      }
    }
  } catch (err) {
    logger.warn({ err: err?.message }, 'Non-fatal Hydro app chat sync error');
  }
}

export async function deliverWorkflowMessageToEmployeeDevices({
  organizationId,
  channelType,
  messageId,
  senderEmployeeId,
  senderName = 'Team Member',
  recipientEmployeeId = null,
  departmentId = null,
  body = '',
  replyToMessageId = null,
  attachmentFields = null,
  createdAt = null,
}) {
  if (env.isTest) return;
  const trimmedBody = String(body || '').trim();
  if (!trimmedBody && !attachmentFields?.attachment_key) return;

  try {
    const stagedAttachment = await stageAttachmentForHydroDevices(attachmentFields);
    const now = createdAt ? new Date(createdAt) : new Date();
    const nowIso = now.toISOString();
    const publicMsgType = stagedAttachment
      ? stagedAttachment.fileType === 'IMAGE'
        ? 'IMAGE'
        : 'DOCUMENT'
      : 'TEXT';

    const { wfToHydro, wfEmps, hydroEmps } = await buildEmployeeMapping(organizationId);
    const senderHydroId = wfToHydro.get(String(senderEmployeeId)) || 'admin';
    const targetHydroIds = new Set();
    let channelLabel = null;

    if (channelType === 'direct' && recipientEmployeeId) {
      const directTarget = wfToHydro.get(String(recipientEmployeeId));
      if (directTarget && directTarget !== senderHydroId) {
        targetHydroIds.add(directTarget);
      }
    } else if (channelType === 'department' && departmentId) {
      const dept = await Department.findByPk(departmentId);
      channelLabel = dept?.name || 'Department';
      const deptKey = channelLabel.trim().toLowerCase();

      for (const w of wfEmps) {
        if (
          w.department_id === departmentId &&
          w.wf_id !== String(senderEmployeeId) &&
          String(w.employment_status || 'active').toLowerCase() === 'active'
        ) {
          const hId = wfToHydro.get(w.wf_id);
          if (hId && hId !== senderHydroId && hId !== 'admin') targetHydroIds.add(hId);
        }
      }
      for (const h of hydroEmps) {
        if (h.status !== 'PAST' && h.department === deptKey && h.hydro_id !== senderHydroId && h.hydro_id !== 'admin') {
          targetHydroIds.add(h.hydro_id);
        }
      }
    } else if (channelType === 'organization') {
      channelLabel = 'All Team';
      for (const w of wfEmps) {
        if (w.wf_id !== String(senderEmployeeId) && String(w.employment_status || 'active').toLowerCase() === 'active') {
          const hId = wfToHydro.get(w.wf_id);
          if (hId && hId !== senderHydroId && hId !== 'admin') targetHydroIds.add(hId);
        }
      }
      for (const h of hydroEmps) {
        if (h.status !== 'PAST' && h.hydro_id !== senderHydroId && h.hydro_id !== 'admin') {
          targetHydroIds.add(h.hydro_id);
        }
      }
    }

    if (targetHydroIds.size === 0) return;

    const baseContent = trimmedBody || (stagedAttachment ? `[${stagedAttachment.fileName}]` : '');
    const storedContent = channelLabel ? `[${channelLabel}] ${baseContent}`.trim() : baseContent;
    const previewText =
      storedContent ||
      (stagedAttachment
        ? stagedAttachment.fileType === 'IMAGE'
          ? 'Photo'
          : stagedAttachment.fileName
        : '[TEXT]');
    const pushTitle = channelLabel ? `${senderName} (${channelLabel})` : senderName;

    const dispatches = [];
    for (const recipientHydroId of targetHydroIds) {
      const chatId = await ensureDirectChatInPublic(senderHydroId, recipientHydroId, previewText, now);
      const isDirect = channelType === 'direct';
      const publicMessageId = isDirect ? messageId : crypto.randomUUID();

      let resolvedParentId = null;
      if (isDirect && replyToMessageId) {
        const parentMsg = await HrmsMessage.findOne({
          where: { id: replyToMessageId, chatId },
          attributes: ['id'],
          raw: true,
        });
        if (parentMsg) resolvedParentId = replyToMessageId;
      }

      const existingMsg = await HrmsMessage.findByPk(publicMessageId);
      if (!existingMsg) {
        await HrmsMessage.create({
          id: publicMessageId,
          chatId,
          senderId: senderHydroId,
          content: storedContent,
          type: publicMsgType,
          parentMessageId: resolvedParentId,
          status: 'SENT',
        });
      }

      if (!isDirect) {
        await WorkflowMirroredChannelMessage.updateOne(
          { public_message_id: publicMessageId },
          {
            $setOnInsert: {
              public_message_id: publicMessageId,
              source_message_id: messageId,
              channel_type: channelType,
              recipient_hydro_id: recipientHydroId,
            },
          },
          { upsert: true }
        );
      }

      const publicAttachments = [];
      if (stagedAttachment) {
        const attId = crypto.randomUUID();
        await HrmsAttachment.create({
          id: attId,
          messageId: publicMessageId,
          fileName: stagedAttachment.fileName,
          fileUrl: stagedAttachment.fileUrl,
          fileType: stagedAttachment.fileType,
          fileSize: stagedAttachment.fileSize,
          mimeType: stagedAttachment.mimeType,
        });
        publicAttachments.push({
          id: attId,
          messageId: publicMessageId,
          fileName: stagedAttachment.fileName,
          fileUrl: stagedAttachment.fileUrl,
          fileType: stagedAttachment.fileType,
          fileSize: stagedAttachment.fileSize,
          mimeType: stagedAttachment.mimeType,
        });
      }

      dispatches.push({
        chatId,
        messageId: publicMessageId,
        senderId: senderHydroId,
        senderName,
        pushTitle,
        notifBody: trimmedBody || undefined,
        recipientId: recipientHydroId,
        content: storedContent,
        type: publicMsgType,
        parentMessageId: resolvedParentId,
        attachments: publicAttachments,
        createdAt: nowIso,
        channelType,
        channelName: channelLabel,
      });
    }

    await dispatchToHrmsSocketAndPush(dispatches);
  } catch (err) {
    logger.warn({ err: err?.message, channelType, messageId }, 'Non-fatal Hydro device message delivery error');
  }
}

export async function mirrorDirectMessageToHydroApp(params) {
  return deliverWorkflowMessageToEmployeeDevices({
    ...params,
    channelType: 'direct',
  });
}
