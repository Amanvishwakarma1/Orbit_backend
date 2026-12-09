import { sendSuccess } from '../../utils/apiResponse.js';
import * as notificationsService from './notifications.service.js';

export async function listNotifications(req, res) {
  const result = await notificationsService.listMyNotifications(
    req.tenant,
    req.auth,
    req.validated.query
  );
  return sendSuccess(res, {
    data: { items: result.items, unreadCount: result.unreadCount },
    meta: result.meta,
  });
}

export async function markRead(req, res) {
  const data = await notificationsService.markNotificationRead(
    req.tenant,
    req.auth,
    req.validated.params.notificationId
  );
  return sendSuccess(res, { message: 'Notification marked as read', data });
}

export async function markAllRead(req, res) {
  const data = await notificationsService.markAllNotificationsRead(req.tenant, req.auth);
  return sendSuccess(res, { message: 'All notifications marked as read', data });
}

export async function getPreferences(req, res) {
  const data = await notificationsService.getMyNotificationPreferences(req.tenant, req.auth);
  return sendSuccess(res, { data });
}

export async function updatePreferences(req, res) {
  const data = await notificationsService.updateMyNotificationPreferences(
    req.tenant,
    req.auth,
    req.body
  );
  return sendSuccess(res, { message: 'Notification preferences updated', data });
}
