import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import {
  Notification,
  NotificationPreference,
  TaskActivity,
} from '../../database/models/index.js';
import { withTenantTransaction } from '../../database/rlsContext.js';
import { enqueueEmail } from '../../queues/emailQueue.js';
import { getSocketServer } from '../../sockets/index.js';
import { NotFoundError } from '../../utils/AppError.js';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination.js';

export function toSafeNotification(n) {
  return {
    id: n.id,
    organizationId: n.organization_id,
    recipientUserId: n.recipient_user_id,
    recipientEmployeeId: n.recipient_employee_id,
    eventType: n.event_type,
    title: n.title,
    body: n.body,
    resourceType: n.resource_type,
    resourceId: n.resource_id,
    actionUrl: n.action_url,
    metadata: n.metadata || {},
    readAt: n.read_at,
    isRead: Boolean(n.read_at),
    createdAt: n.createdAt || n.created_at || null,
  };
}

export async function recordTaskActivity({
  organizationId,
  taskId,
  actorEmployeeId = null,
  activityType,
  entityType = null,
  entityId = null,
  summary,
  metadata = {},
  transaction = null,
}) {
  const exec = async (tx) =>
    TaskActivity.create(
      {
        organization_id: organizationId,
        task_id: taskId,
        actor_employee_id: actorEmployeeId,
        activity_type: activityType,
        entity_type: entityType,
        entity_id: entityId,
        summary,
        metadata,
      },
      { transaction: tx }
    );

  const row = transaction
    ? await exec(transaction)
    : await withTenantTransaction(organizationId, exec);

  return row;
}

export function emitTaskActivity(organizationId, taskId, activityPayload) {
  getSocketServer()
    ?.to(`org:${organizationId}:task:${taskId}`)
    ?.emit('activity:created', activityPayload);
}

export async function notifyOrganizationUsers({
  organizationId,
  recipients = [],
  eventType,
  title,
  body,
  resourceType = null,
  resourceId = null,
  actionUrl = null,
  metadata = {},
  sendEmail = false,
}) {
  const uniqueRecipients = [];
  const seenUserIds = new Set();
  for (const r of recipients) {
    if (!r?.userId || seenUserIds.has(r.userId)) continue;
    seenUserIds.add(r.userId);
    uniqueRecipients.push(r);
  }
  if (uniqueRecipients.length === 0) return [];

  const result = await withTenantTransaction(organizationId, async (transaction) => {
    const prefs = await NotificationPreference.findAll({
      where: {
        organization_id: organizationId,
        user_id: [...seenUserIds],
      },
      transaction,
    });
    const prefByUser = new Map(prefs.map((p) => [p.user_id, p]));

    const createdNotifications = [];
    const emailTargets = [];

    for (const recipient of uniqueRecipients) {
      const pref = prefByUser.get(recipient.userId);
      const inAppEnabled = pref ? pref.in_app_enabled : true;
      const emailEnabled = pref ? pref.email_enabled : true;
      const mutedEvents = Array.isArray(pref?.muted_event_types)
        ? pref.muted_event_types
        : [];
      const isMuted = mutedEvents.includes(eventType);

      if (inAppEnabled && !isMuted) {
        const row = await Notification.create(
          {
            organization_id: organizationId,
            recipient_user_id: recipient.userId,
            recipient_employee_id: recipient.employeeId || null,
            event_type: eventType,
            title,
            body,
            resource_type: resourceType,
            resource_id: resourceId,
            action_url: actionUrl,
            metadata,
          },
          { transaction }
        );
        createdNotifications.push(row);
      }

      if (sendEmail && recipient.email && emailEnabled && !isMuted) {
        emailTargets.push(recipient.email);
      }
    }

    return { createdNotifications, emailTargets };
  }).catch((err) => {
    logger.warn({ err, organizationId, eventType }, 'Failed persisting notifications');
    return { createdNotifications: [], emailTargets: [] };
  });

  const io = getSocketServer();
  const safeList = result.createdNotifications.map(toSafeNotification);
  for (const notif of safeList) {
    io?.to(`org:${organizationId}:user:${notif.recipientUserId}`)?.emit('notification:new', notif);
  }

  for (const email of result.emailTargets) {
    const fullUrl = actionUrl ? `${env.APP_URL}${actionUrl}` : env.APP_URL;
    await enqueueEmail({
      to: email,
      subject: title,
      text: `${body}\n\nOpen workspace: ${fullUrl}`,
    }).catch((err) => logger.warn({ email, err }, 'Failed enqueuing notification email'));
  }

  return safeList;
}

export async function listMyNotifications(tenant, auth, query = {}) {
  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    const { page, limit, offset } = parsePagination(query);
    const where = {
      organization_id: tenant.organizationId,
      recipient_user_id: auth.userId,
    };
    if (query.unreadOnly) {
      where.read_at = null;
    }

    const { rows, count } = await Notification.findAndCountAll({
      where,
      order: [['created_at', 'DESC']],
      limit,
      offset,
      transaction,
    });

    const unreadCount = await Notification.count({
      where: {
        organization_id: tenant.organizationId,
        recipient_user_id: auth.userId,
        read_at: null,
      },
      transaction,
    });

    return {
      items: rows.map(toSafeNotification),
      unreadCount,
      meta: buildPaginationMeta({ page, limit, total: count }),
    };
  });
}

export async function markNotificationRead(tenant, auth, notificationId) {
  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    const notif = await Notification.findOne({
      where: {
        id: notificationId,
        organization_id: tenant.organizationId,
        recipient_user_id: auth.userId,
      },
      transaction,
    });
    if (!notif) {
      throw new NotFoundError('Notification not found');
    }
    if (!notif.read_at) {
      await notif.update({ read_at: new Date() }, { transaction });
    }
    return toSafeNotification(notif);
  });
}

export async function markAllNotificationsRead(tenant, auth) {
  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    const [updatedCount] = await Notification.update(
      { read_at: new Date() },
      {
        where: {
          organization_id: tenant.organizationId,
          recipient_user_id: auth.userId,
          read_at: null,
        },
        transaction,
      }
    );
    return { markedReadCount: updatedCount };
  });
}

export async function getMyNotificationPreferences(tenant, auth) {
  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    const [pref] = await NotificationPreference.findOrCreate({
      where: {
        organization_id: tenant.organizationId,
        user_id: auth.userId,
      },
      defaults: {
        organization_id: tenant.organizationId,
        user_id: auth.userId,
        in_app_enabled: true,
        email_enabled: true,
        muted_event_types: [],
      },
      transaction,
    });

    return {
      inAppEnabled: pref.in_app_enabled,
      emailEnabled: pref.email_enabled,
      mutedEventTypes: Array.isArray(pref.muted_event_types) ? pref.muted_event_types : [],
      updatedAt: pref.updated_at,
    };
  });
}

export async function updateMyNotificationPreferences(tenant, auth, payload) {
  return withTenantTransaction(tenant.organizationId, async (transaction) => {
    const [pref] = await NotificationPreference.findOrCreate({
      where: {
        organization_id: tenant.organizationId,
        user_id: auth.userId,
      },
      defaults: {
        organization_id: tenant.organizationId,
        user_id: auth.userId,
        in_app_enabled: true,
        email_enabled: true,
        muted_event_types: [],
      },
      transaction,
    });

    await pref.update(
      {
        ...(payload.inAppEnabled !== undefined ? { in_app_enabled: payload.inAppEnabled } : {}),
        ...(payload.emailEnabled !== undefined ? { email_enabled: payload.emailEnabled } : {}),
        ...(payload.mutedEventTypes !== undefined ? { muted_event_types: payload.mutedEventTypes } : {}),
      },
      { transaction }
    );

    return {
      inAppEnabled: pref.in_app_enabled,
      emailEnabled: pref.email_enabled,
      mutedEventTypes: Array.isArray(pref.muted_event_types) ? pref.muted_event_types : [],
      updatedAt: pref.updated_at,
    };
  });
}
