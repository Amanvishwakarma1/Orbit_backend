import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { resolveOrganization } from '../../middleware/resolveOrganization.js';
import { validate } from '../../middleware/validate.js';
import * as notificationsController from './notifications.controller.js';
import {
  listNotificationsSchema,
  notificationIdParamsSchema,
  updateNotificationPreferencesSchema,
} from './notifications.validation.js';

const router = Router();

router.use(authenticate, resolveOrganization);

router.get('/', validate(listNotificationsSchema), notificationsController.listNotifications);
router.post('/read-all', notificationsController.markAllRead);
router.get('/preferences', notificationsController.getPreferences);
router.put(
  '/preferences',
  validate(updateNotificationPreferencesSchema),
  notificationsController.updatePreferences
);
router.patch(
  '/:notificationId/read',
  validate(notificationIdParamsSchema),
  notificationsController.markRead
);

export default router;
