import crypto from 'node:crypto';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from '#s3-client';
import { getSignedUrl } from '#s3-presigner';
import { Op } from '#sequelize';
import { env } from '../../config/env.js';
import { s3InternalClient, s3PublicClient } from '../../config/s3.js';
import { deleteLocalFile, readLocalFile } from '../../utils/localStorage.js';
import {
  Department,
  Employee,
  OrgChannelRead,
  OrgMessage,
  OrganizationSettings,
  Role,
  User,
} from '../../database/models/index.js';
import { withTenantTransaction } from '../../database/rlsContext.js';
import { getOnlineUserIds, getSocketServer } from '../../sockets/index.js';
import { BadRequestError, ForbiddenError, NotFoundError } from '../../utils/AppError.js';
import { sanitizeFilename, validateUploadedFileSignature } from '../../utils/fileSignature.js';
import { scanBufferForMalware } from '../../utils/malwareScanner.js';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination.js';
import {
  appendDeletedForEmployeeId,
  isHiddenForEmployee,
  normalizeDeleteScope,
  notDeletedForEmployeeLiteral,
} from '../../utils/chatDeletion.js';
import { notifyOrganizationUsers } from '../notifications/notifications.service.js';
import {
  deliverWorkflowMessageToEmployeeDevices,
  syncHydroAppDirectMessages,
} from './hydroChatSync.js';
import { fanoutGroupMessageToMobile } from './groupMobileFanout.js';

const PERSON_INCLUDE = (alias) => ({
  model: Employee,
  as: alias,
  attributes: ['id', 'user_id', 'employee_code', 'designation', 'department_id'],
  include: [
    { model: User, as: 'user', attributes: ['id', 'name', 'email'] },
    { model: Department, as: 'department', attributes: ['id', 'name'] },
    { model: Role, as: 'roles', attributes: ['id', 'name', 'slug'], through: { attributes: [] } },
  ],
});

function assertMessagingEmployee(tenant) {
  if (!tenant?.employeeId) {
    throw new ForbiddenError('Active employee profile required for messaging');
  }
}

function buildChannelKey(channelType, recipientEmployeeId, departmentId) {
  if (channelType === 'organization') return 'org';
  if (channelType === 'department') return `dept:${departmentId}`;
  return `dm:${recipientEmployeeId}`;
}

function getMessageChannelKeyForViewer(msg, viewerEmployeeId) {
  if (msg.channel_type === 'organization') return 'org';
  if (msg.channel_type === 'department') return `dept:${msg.department_id}`;
  return msg.sender_employee_id === viewerEmployeeId
    ? `dm:${msg.recipient_employee_id}`
    : `dm:${msg.sender_employee_id}`;
}

function toSafePerson(emp) {
  if (!emp) return null;
  const roles = (emp.roles || []).map((r) => ({ id: r.id, name: r.name, slug: r.slug }));
  return {
    id: emp.id,
    userId: emp.user?.id || emp.user_id || null,
    name: emp.user?.name || 'Team Member',
    email: emp.user?.email || null,
    designation: emp.designation || null,
    department: emp.department ? { id: emp.department.id, name: emp.department.name } : null,
    roles,
    isManager: roles.some((r) => r.slug !== 'employee'),
  };
}

function toSafeReplyPreview(reply) {
  if (!reply) return null;
  const deleted = Boolean(reply.deletedAt || reply.deleted_at);
  return {
    id: reply.id,
    senderName: reply.sender?.user?.name || 'Team Member',
    body: deleted ? 'This message was deleted' : reply.body,
    attachmentName: deleted ? null : reply.attachment_name || null,
  };
}

export function toSafeOrgMessage(msg) {
  const deletedAt = msg.deletedAt || msg.deleted_at || null;
  const isDeleted = Boolean(deletedAt);
  const createdAt = msg.createdAt || msg.created_at || null;
  const updatedAt = msg.updatedAt || msg.updated_at || null;

  return {
    id: msg.id,
    organizationId: msg.organization_id,
    channelType: msg.channel_type,
    senderEmployeeId: msg.sender_employee_id,
    recipientEmployeeId: msg.recipient_employee_id || null,
    departmentId: msg.department_id || null,
    replyToMessageId: msg.reply_to_message_id || null,
    replyTo: msg.replyTo ? toSafeReplyPreview(msg.replyTo) : null,
    body: isDeleted ? 'This message was deleted' : msg.body,
    attachment:
      !isDeleted && msg.attachment_key
        ? {
            name: msg.attachment_name,
            mimeType: msg.attachment_mime,
            fileSize: Number(msg.attachment_size || 0),
          }
        : null,
    readAt: msg.read_at || null,
    isRead: Boolean(msg.read_at),
    isDeleted,
    deletedAt,
    sender: msg.sender ? toSafePerson(msg.sender) : null,
    createdAt,
    updatedAt,
  };
}

function emitChatEvent(organizationId, channelType, eventName, payload, directUserIds = []) {
  const io = getSocketServer();
  if (!io) return;

  if (channelType === 'direct') {
    const targets = [...new Set(directUserIds.filter(Boolean))];
    for (const userId of targets) {
      io.to(`org:${organizationId}:user:${userId}`).emit(eventName, payload);
    }
    return;
  }

  io.to(`org:${organizationId}`).emit(eventName, payload);
}

async function upsertChannelRead(organizationId, employeeId, channelKey, timestamp, transaction) {
  await OrgChannelRead.upsert(
    {
      organization_id: organizationId,
      employee_id: employeeId,
      channel_key: channelKey,
      last_read_at: timestamp,
    },
    {
      transaction,
      conflictFields: ['organization_id', 'employee_id', 'channel_key'],
    }
  );
}

async function verifyAndScanUploadedAttachment(organizationId, payload) {
  const expectedPrefix = `orgs/${organizationId}/messages/`;
  if (!payload.attachmentKey.startsWith(expectedPrefix)) {
    throw new ForbiddenError('Invalid attachment storage key for this organization');
  }

  let buffer;
  try {
    if (env.STORAGE_DRIVER === 'local') {
      buffer = await readLocalFile(payload.attachmentKey);
    } else {
      const obj = await s3InternalClient.send(
        new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: payload.attachmentKey })
      );
      const chunks = [];
      for await (const chunk of obj.Body) {
        chunks.push(chunk);
      }
      buffer = Buffer.concat(chunks);
    }
  } catch {
    throw new BadRequestError('Uploaded attachment was not found in storage', [], 'UPLOAD_OBJECT_MISSING');
  }

  const removeUploadedObject = async () => {
    if (env.STORAGE_DRIVER === 'local') {
      await deleteLocalFile(payload.attachmentKey);
    } else {
      await s3InternalClient.send(new DeleteObjectCommand({ Bucket: env.S3_BUCKET, Key: payload.attachmentKey }));
    }
  };

  const sha256Hash = crypto.createHash('sha256').update(buffer).digest('hex');
  if (payload.expectedSha256 && payload.expectedSha256.toLowerCase() !== sha256Hash) {
    await removeUploadedObject();
    throw new BadRequestError('SHA-256 checksum verification failed', [], 'CHECKSUM_MISMATCH');
  }

  let validated;
  try {
    validated = await validateUploadedFileSignature(
      buffer,
      payload.attachmentName,
      payload.attachmentMime || 'application/octet-stream'
    );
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

  return {
    attachment_key: payload.attachmentKey,
    attachment_name: sanitizeFilename(payload.attachmentName),
    attachment_mime: validated.detectedMime,
    attachment_size: buffer.length,
  };
}

export async function listConversations(tenant) {
  assertMessagingEmployee(tenant);
  const onlineUserIds = new Set(getOnlineUserIds(tenant.organizationId));

  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    await syncHydroAppDirectMessages({
      organizationId: tenant.organizationId,
      currentEmployeeId: tenant.employeeId,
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
        { model: Role, as: 'roles', attributes: ['id', 'name', 'slug'], through: { attributes: [] } },
      ],
      order: [['created_at', 'ASC']],
      transaction,
    });

    const departments = await Department.findAll({
      where: {
        organization_id: tenant.organizationId,
        status: 'active',
      },
      order: [['name', 'ASC']],
      transaction,
    });

    const readCursors = await OrgChannelRead.findAll({
      where: {
        organization_id: tenant.organizationId,
        employee_id: tenant.employeeId,
      },
      transaction,
    });

    const recentMessages = await OrgMessage.findAll({
      where: {
        organization_id: tenant.organizationId,
        [Op.or]: [
          { channel_type: { [Op.in]: ['organization', 'department'] } },
          {
            channel_type: 'direct',
            [Op.or]: [
              { sender_employee_id: tenant.employeeId },
              { recipient_employee_id: tenant.employeeId },
            ],
          },
        ],
      },
      include: [PERSON_INCLUDE('sender')],
      order: [['created_at', 'DESC']],
      limit: 1500,
      transaction,
    });

    const readMap = new Map(
      readCursors.map((rc) => [rc.channel_key, new Date(rc.last_read_at).getTime()])
    );
    const statsByChannel = new Map();

    for (const msg of recentMessages) {
      if (isHiddenForEmployee(msg, tenant.employeeId)) continue;
      const key = getMessageChannelKeyForViewer(msg, tenant.employeeId);
      const createdTs = new Date(msg.createdAt || msg.created_at).getTime();

      if (!statsByChannel.has(key)) {
        statsByChannel.set(key, {
          lastMessage: {
            id: msg.id,
            body: msg.body,
            attachmentName: msg.attachment_name || null,
            senderEmployeeId: msg.sender_employee_id,
            senderName: msg.sender?.user?.name || 'Team Member',
            createdAt: msg.createdAt || msg.created_at || null,
            isRead: Boolean(msg.read_at),
          },
          unreadCount: 0,
        });
      }

      if (msg.sender_employee_id !== tenant.employeeId) {
        const lastReadTs = readMap.get(key) || 0;
        if (createdTs > lastReadTs) {
          statsByChannel.get(key).unreadCount += 1;
        }
      }
    }

    const deptMemberCount = new Map();
    for (const emp of employees) {
      if (emp.department_id) {
        deptMemberCount.set(emp.department_id, (deptMemberCount.get(emp.department_id) || 0) + 1);
      }
    }

    const orgStats = statsByChannel.get('org') || { lastMessage: null, unreadCount: 0 };
    const organizationChannel = {
      key: 'org',
      channelType: 'organization',
      title: 'All Team',
      subtitle: `${employees.length} organization members`,
      memberCount: employees.length,
      lastMessage: orgStats.lastMessage,
      unreadCount: orgStats.unreadCount,
    };

    const departmentChannels = departments.map((dept) => {
      const key = `dept:${dept.id}`;
      const st = statsByChannel.get(key) || { lastMessage: null, unreadCount: 0 };
      const count = deptMemberCount.get(dept.id) || 0;
      return {
        key,
        channelType: 'department',
        departmentId: dept.id,
        title: dept.name,
        subtitle: `${count} ${count === 1 ? 'member' : 'members'}`,
        memberCount: count,
        lastMessage: st.lastMessage,
        unreadCount: st.unreadCount,
      };
    });

    const directChats = employees
      .filter((emp) => emp.id !== tenant.employeeId)
      .map((emp) => {
        const key = `dm:${emp.id}`;
        const st = statsByChannel.get(key) || { lastMessage: null, unreadCount: 0 };
        const person = toSafePerson(emp);
        return {
          key,
          channelType: 'direct',
          recipientEmployeeId: emp.id,
          title: person.name,
          person,
          isOnline: Boolean(person.userId && onlineUserIds.has(person.userId)),
          lastMessage: st.lastMessage,
          unreadCount: st.unreadCount,
        };
      })
      .sort((a, b) => {
        const aTs = a.lastMessage?.createdAt ? new Date(a.lastMessage.createdAt).getTime() : 0;
        const bTs = b.lastMessage?.createdAt ? new Date(b.lastMessage.createdAt).getTime() : 0;
        if (bTs !== aTs) return bTs - aTs;
        return a.title.localeCompare(b.title);
      });

    const totalUnread =
      organizationChannel.unreadCount +
      departmentChannels.reduce((acc, c) => acc + c.unreadCount, 0) +
      directChats.reduce((acc, c) => acc + c.unreadCount, 0);

    return {
      currentEmployeeId: tenant.employeeId,
      organizationChannel,
      departmentChannels,
      directChats,
      totalUnread,
    };
  });
}

async function resolveChannelTargets(tenant, params, transaction) {
  if (params.channelType === 'direct') {
    const peer = await Employee.findOne({
      where: {
        id: params.recipientEmployeeId,
        organization_id: tenant.organizationId,
      },
      include: [{ model: User, as: 'user', attributes: ['id', 'name', 'email'] }],
      transaction,
    });
    if (!peer) {
      throw new NotFoundError('Recipient employee not found in this organization');
    }
    return { peer, department: null };
  }

  if (params.channelType === 'department') {
    const department = await Department.findOne({
      where: {
        id: params.departmentId,
        organization_id: tenant.organizationId,
      },
      transaction,
    });
    if (!department) {
      throw new NotFoundError('Department not found in this organization');
    }
    return { peer: null, department };
  }

  return { peer: null, department: null };
}

export async function listMessages(tenant, query) {
  assertMessagingEmployee(tenant);
  const { page, limit, offset } = parsePagination({ page: query.page, limit: query.limit || 50 });

  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    await resolveChannelTargets(tenant, query, transaction);

    if (query.channelType === 'direct' && query.recipientEmployeeId) {
      await syncHydroAppDirectMessages({
        organizationId: tenant.organizationId,
        currentEmployeeId: tenant.employeeId,
        peerEmployeeId: query.recipientEmployeeId,
        transaction,
      });
    }

    const where = {
      organization_id: tenant.organizationId,
      channel_type: query.channelType,
      [Op.and]: [
        notDeletedForEmployeeLiteral('OrgMessage', tenant.employeeId, OrgMessage.sequelize),
      ],
    };

    if (query.channelType === 'department') {
      where.department_id = query.departmentId;
    } else if (query.channelType === 'direct') {
      where[Op.or] = [
        {
          sender_employee_id: tenant.employeeId,
          recipient_employee_id: query.recipientEmployeeId,
        },
        {
          sender_employee_id: query.recipientEmployeeId,
          recipient_employee_id: tenant.employeeId,
        },
      ];
    }

    if (query.search) {
      where.body = { [Op.iLike]: `%${query.search}%` };
      where.deleted_at = null;
    }

    const { rows, count } = await OrgMessage.findAndCountAll({
      where,
      paranoid: false,
      include: [
        PERSON_INCLUDE('sender'),
        {
          model: OrgMessage,
          as: 'replyTo',
          paranoid: false,
          include: [
            {
              model: Employee,
              as: 'sender',
              attributes: ['id'],
              include: [{ model: User, as: 'user', attributes: ['id', 'name'] }],
            },
          ],
        },
      ],
      order: [['created_at', 'DESC']],
      limit,
      offset,
      transaction,
    });

    const items = rows.reverse().map(toSafeOrgMessage);
    return { items, meta: buildPaginationMeta(count, page, limit) };
  });
}

export async function sendMessage(tenant, auth, payload) {
  assertMessagingEmployee(tenant);

  let attachmentFields = {};
  if (payload.attachmentKey) {
    attachmentFields = await verifyAndScanUploadedAttachment(tenant.organizationId, payload);
  }

  const outcome = await withTenantTransaction(tenant.organizationId, async (transaction) => {
    const { peer, department } = await resolveChannelTargets(tenant, payload, transaction);

    if (payload.replyToMessageId) {
      const targetReply = await OrgMessage.findOne({
        where: {
          id: payload.replyToMessageId,
          organization_id: tenant.organizationId,
          channel_type: payload.channelType,
        },
        transaction,
      });
      if (!targetReply) {
        throw new NotFoundError('Referenced message not found in this conversation');
      }
    }

    const created = await OrgMessage.create(
      {
        organization_id: tenant.organizationId,
        channel_type: payload.channelType,
        sender_employee_id: tenant.employeeId,
        recipient_employee_id:
          payload.channelType === 'direct' ? payload.recipientEmployeeId : null,
        department_id: payload.channelType === 'department' ? payload.departmentId : null,
        reply_to_message_id: payload.replyToMessageId || null,
        body: payload.body || '',
        ...attachmentFields,
      },
      { transaction }
    );

    const channelKey = buildChannelKey(
      payload.channelType,
      payload.recipientEmployeeId,
      payload.departmentId
    );
    await upsertChannelRead(
      tenant.organizationId,
      tenant.employeeId,
      channelKey,
      created.createdAt || created.created_at || new Date(),
      transaction
    );

    const hydrated = await OrgMessage.findOne({
      where: { id: created.id, organization_id: tenant.organizationId },
      include: [
        PERSON_INCLUDE('sender'),
        {
          model: OrgMessage,
          as: 'replyTo',
          paranoid: false,
          include: [
            {
              model: Employee,
              as: 'sender',
              attributes: ['id'],
              include: [{ model: User, as: 'user', attributes: ['id', 'name'] }],
            },
          ],
        },
      ],
      transaction,
    });

    const safe = toSafeOrgMessage(hydrated);
    return {
      safe,
      peerUserId: peer?.user?.id || null,
      peerEmail: peer?.user?.email || null,
      departmentName: department?.name || null,
    };
  });

  emitChatEvent(
    tenant.organizationId,
    payload.channelType,
    'chat:message',
    outcome.safe,
    [auth.userId, outcome.peerUserId]
  );

  if (payload.channelType === 'direct') {
    await deliverWorkflowMessageToEmployeeDevices({
      organizationId: tenant.organizationId,
      channelType: payload.channelType,
      messageId: outcome.safe.id,
      senderEmployeeId: tenant.employeeId,
      senderName: outcome.safe.sender?.name || 'Team Member',
      recipientEmployeeId: payload.recipientEmployeeId || null,
      departmentId: payload.departmentId || null,
      body: outcome.safe.body,
      replyToMessageId: payload.replyToMessageId || null,
      attachmentFields: Object.keys(attachmentFields).length > 0 ? attachmentFields : null,
      createdAt: outcome.safe.createdAt,
    });
  } else {
    await fanoutGroupMessageToMobile({
      organizationId: tenant.organizationId,
      channelType: payload.channelType,
      departmentId: payload.departmentId || null,
      departmentName: outcome.departmentName || null,
      senderEmployeeId: tenant.employeeId,
      senderName: outcome.safe.sender?.name || 'Team Member',
      body: outcome.safe.body,
      attachment: outcome.safe.attachment || null,
      createdAt: outcome.safe.createdAt,
    });
  }

  if (
    payload.channelType === 'direct' &&
    outcome.peerUserId &&
    outcome.peerUserId !== auth.userId
  ) {
    const preview =
      outcome.safe.body ||
      (outcome.safe.attachment ? `Sent attachment: ${outcome.safe.attachment.name}` : 'New message');

    await notifyOrganizationUsers({
      organizationId: tenant.organizationId,
      recipients: [
        {
          userId: outcome.peerUserId,
          employeeId: payload.recipientEmployeeId,
          email: outcome.peerEmail,
        },
      ],
      eventType: 'chat.direct_message',
      title: `Message from ${outcome.safe.sender?.name || 'Teammate'}`,
      body: preview.slice(0, 140),
      resourceType: 'org_message',
      resourceId: outcome.safe.id,
      actionUrl: `/workflow/messages?dm=${tenant.employeeId}`,
      metadata: {
        channelType: 'direct',
        senderEmployeeId: tenant.employeeId,
        messageId: outcome.safe.id,
      },
      sendEmail: false,
    });
  }

  return outcome.safe;
}

export async function markChannelRead(tenant, payload) {
  assertMessagingEmployee(tenant);
  const now = new Date();

  const outcome = await withTenantTransaction(tenant.organizationId, async (transaction) => {
    const { peer, department } = await resolveChannelTargets(tenant, payload, transaction);
    const channelKey = buildChannelKey(
      payload.channelType,
      payload.recipientEmployeeId,
      payload.departmentId
    );
    await upsertChannelRead(tenant.organizationId, tenant.employeeId, channelKey, now, transaction);

    let markedDirectCount = 0;
    if (payload.channelType === 'direct') {
      const [updatedCount] = await OrgMessage.update(
        { read_at: now },
        {
          where: {
            organization_id: tenant.organizationId,
            channel_type: 'direct',
            sender_employee_id: payload.recipientEmployeeId,
            recipient_employee_id: tenant.employeeId,
            read_at: null,
          },
          transaction,
        }
      );
      markedDirectCount = updatedCount;
    }

    return { peerUserId: peer?.user?.id || null, markedDirectCount };
  });

  if (payload.channelType === 'direct' && outcome.markedDirectCount > 0 && outcome.peerUserId) {
    getSocketServer()
      ?.to(`org:${tenant.organizationId}:user:${outcome.peerUserId}`)
      ?.emit('chat:read', {
        readerEmployeeId: tenant.employeeId,
        peerEmployeeId: payload.recipientEmployeeId,
        readAt: now.toISOString(),
      });
  }

  return {
    channelType: payload.channelType,
    readAt: now.toISOString(),
    markedDirectCount: outcome.markedDirectCount,
  };
}

export async function deleteMessage(tenant, auth, messageId, rawScope = 'everyone') {
  assertMessagingEmployee(tenant);
  const scope = normalizeDeleteScope(rawScope);

  const outcome = await withTenantTransaction(tenant.organizationId, async (transaction) => {
    const msg = await OrgMessage.findOne({
      where: {
        id: messageId,
        organization_id: tenant.organizationId,
      },
      paranoid: scope !== 'me',
      transaction,
    });
    if (!msg) {
      throw new NotFoundError('Message not found');
    }

    if (scope === 'me') {
      const isDirectPeer =
        msg.channel_type !== 'direct' ||
        msg.sender_employee_id === tenant.employeeId ||
        msg.recipient_employee_id === tenant.employeeId;
      if (!isDirectPeer) {
        throw new ForbiddenError('You do not have access to this message');
      }

      await OrgMessage.update(
        {
          deleted_for_employee_ids: appendDeletedForEmployeeId(
            msg.deleted_for_employee_ids,
            tenant.employeeId
          ),
        },
        {
          where: { id: msg.id, organization_id: tenant.organizationId },
          paranoid: false,
          transaction,
        }
      );

      return {
        id: msg.id,
        scope: 'me',
        channelType: msg.channel_type,
        senderEmployeeId: msg.sender_employee_id,
        recipientEmployeeId: msg.recipient_employee_id || null,
        departmentId: msg.department_id || null,
        peerUserId: null,
      };
    }

    if (msg.sender_employee_id !== tenant.employeeId) {
      throw new ForbiddenError('Only the sender can delete this message for everyone');
    }

    await msg.destroy({ transaction });

    let peerUserId = null;
    if (msg.channel_type === 'direct' && msg.recipient_employee_id) {
      const peer = await Employee.findOne({
        where: {
          id: msg.recipient_employee_id,
          organization_id: tenant.organizationId,
        },
        include: [{ model: User, as: 'user', attributes: ['id'] }],
        transaction,
      });
      peerUserId = peer?.user?.id || null;
    }

    return {
      id: msg.id,
      scope: 'everyone',
      channelType: msg.channel_type,
      senderEmployeeId: msg.sender_employee_id,
      recipientEmployeeId: msg.recipient_employee_id || null,
      departmentId: msg.department_id || null,
      peerUserId,
    };
  });

  if (outcome.scope === 'everyone') {
    emitChatEvent(
      tenant.organizationId,
      outcome.channelType,
      'chat:deleted',
      {
        id: outcome.id,
        channelType: outcome.channelType,
        senderEmployeeId: outcome.senderEmployeeId,
        recipientEmployeeId: outcome.recipientEmployeeId,
        departmentId: outcome.departmentId,
      },
      [auth.userId, outcome.peerUserId]
    );
  }

  return { id: outcome.id, deleted: true, scope: outcome.scope };
}

export async function initiateAttachmentUpload(tenant, payload) {
  assertMessagingEmployee(tenant);

  return withTenantTransaction(tenant.organizationId, async (transaction) => {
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

    const safeName = sanitizeFilename(payload.filename);
    const storageKey = `orgs/${tenant.organizationId}/messages/${tenant.employeeId}/${crypto.randomUUID()}_${safeName}`;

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

export async function getAttachmentDownloadUrl(tenant, messageId) {
  assertMessagingEmployee(tenant);

  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    const msg = await OrgMessage.findOne({
      where: {
        id: messageId,
        organization_id: tenant.organizationId,
      },
      transaction,
    });
    if (!msg || !msg.attachment_key) {
      throw new NotFoundError('Message attachment not found');
    }

    if (
      msg.channel_type === 'direct' &&
      msg.sender_employee_id !== tenant.employeeId &&
      msg.recipient_employee_id !== tenant.employeeId
    ) {
      throw new ForbiddenError('You are not a participant in this conversation');
    }

    const downloadUrl =
      env.STORAGE_DRIVER === 'local'
        ? `/api/workflow/v1/local-storage/download?key=${encodeURIComponent(msg.attachment_key)}&filename=${encodeURIComponent(sanitizeFilename(msg.attachment_name || 'attachment'))}`
        : await getSignedUrl(
            s3PublicClient,
            new GetObjectCommand({
              Bucket: env.S3_BUCKET,
              Key: msg.attachment_key,
              ResponseContentDisposition: `attachment; filename="${sanitizeFilename(msg.attachment_name || 'attachment')}"`,
            }),
            { expiresIn: 120 }
          );
    return {
      downloadUrl,
      filename: msg.attachment_name,
      expiresInSeconds: 120,
    };
  });
}
