import { Router } from 'express';
import { testDbConnection } from './config/database.js';
import analyticsRoutes from './modules/analytics/analytics.routes.js';
import authRoutes from './modules/auth/auth.routes.js';
import departmentsRoutes from './modules/departments/departments.routes.js';
import employeesRoutes from './modules/employees/employees.routes.js';
import { globalFilesRoutes } from './modules/files/files.routes.js';
import membershipsRoutes from './modules/memberships/memberships.routes.js';
import messagesRoutes from './modules/messages/messages.routes.js';
import notificationsRoutes from './modules/notifications/notifications.routes.js';
import organizationsRoutes from './modules/organizations/organizations.routes.js';
import requirementsRoutes from './modules/requirements/requirements.routes.js';
import rolesRoutes from './modules/roles/roles.routes.js';
import tasksRoutes from './modules/tasks/tasks.routes.js';
import { globalTimeTrackingRoutes } from './modules/time-tracking/timeTracking.routes.js';
import { sendSuccess } from './utils/apiResponse.js';

export function createApiRouter({
  checkDb = testDbConnection,
} = {}) {
  const router = Router();

  router.get('/health', async (req, res) => {
    const shallow = req.query.shallow === 'true';
    if (shallow) {
      return sendSuccess(res, {
        statusCode: 200,
        message: 'Service alive',
        data: {
          status: 'ok',
          uptimeSeconds: Math.round(process.uptime()),
          timestamp: new Date().toISOString(),
        },
      });
    }

    let dbStatus = { status: 'up' };
    try {
      await checkDb();
    } catch (err) {
      dbStatus = { status: 'down', error: err?.message || 'Unavailable' };
    }

    const dependencies = {
      mongodb: dbStatus,
      redis: { status: 'up', mode: 'disabled' },
      storage: { status: 'up', mode: 'cloudinary-mongo' },
    };

    const allHealthy = dbStatus.status === 'up';

    return res.status(allHealthy ? 200 : 503).json({
      success: allHealthy,
      message: allHealthy ? 'All dependencies healthy' : 'One or more dependencies unavailable',
      data: {
        status: allHealthy ? 'ok' : 'degraded',
        uptimeSeconds: Math.round(process.uptime()),
        timestamp: new Date().toISOString(),
        dependencies,
      },
    });
  });

  router.use('/auth', authRoutes);
  router.use('/organizations', organizationsRoutes);
  router.use('/memberships', membershipsRoutes);
  router.use('/departments', departmentsRoutes);
  router.use('/employees', employeesRoutes);
  router.use('/roles', rolesRoutes);
  router.use('/tasks', tasksRoutes);
  router.use('/files', globalFilesRoutes);
  router.use('/requirements', requirementsRoutes);
  router.use('/time-entries', globalTimeTrackingRoutes);
  router.use('/messages', messagesRoutes);
  router.use('/notifications', notificationsRoutes);
  router.use('/analytics', analyticsRoutes);

  return router;
}

export default createApiRouter;
