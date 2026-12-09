import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePermissions } from '../../middleware/authorize.js';
import { resolveOrganization } from '../../middleware/resolveOrganization.js';
import { validate } from '../../middleware/validate.js';
import * as analyticsController from './analytics.controller.js';
import {
  employeeAnalyticsSchema,
  listAuditLogsSchema,
  managerAnalyticsSchema,
} from './analytics.validation.js';

const router = Router();

router.use(authenticate, resolveOrganization);

/**
 * @openapi
 * /analytics/manager:
 *   get:
 *     summary: Management productivity, workload, bottleneck, and variance analytics
 *     tags: [Analytics]
 *     responses:
 *       200:
 *         description: Analytics summary returned
 */
router.get(
  '/manager',
  requirePermissions('report:manager'),
  validate(managerAnalyticsSchema),
  analyticsController.getManagerAnalytics
);

/**
 * @openapi
 * /analytics/employee:
 *   get:
 *     summary: Employee productivity and tracked effort breakdown
 *     tags: [Analytics]
 *     responses:
 *       200:
 *         description: Employee productivity metrics returned
 */
router.get(
  '/employee',
  requirePermissions('report:employee'),
  validate(employeeAnalyticsSchema),
  analyticsController.getEmployeeProductivity
);

/**
 * @openapi
 * /analytics/audit-logs:
 *   get:
 *     summary: Inspect tenant-isolated organization audit logs
 *     tags: [Audit]
 *     responses:
 *       200:
 *         description: Paginated audit log records returned
 */
router.get(
  '/audit-logs',
  requirePermissions('audit:read'),
  validate(listAuditLogsSchema),
  analyticsController.listAuditLogs
);

export default router;
