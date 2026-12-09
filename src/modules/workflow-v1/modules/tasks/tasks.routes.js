import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePermissions } from '../../middleware/authorize.js';
import { resolveOrganization } from '../../middleware/resolveOrganization.js';
import { validate } from '../../middleware/validate.js';
import { taskActivitiesRoutes, taskCommentsRoutes } from '../comments/comments.routes.js';
import comparisonsRoutes from '../comparisons/comparisons.routes.js';
import filesRoutes from '../files/files.routes.js';
import milestonesRoutes from '../milestones/milestones.routes.js';
import requirementsRoutes from '../requirements/requirements.routes.js';
import timeTrackingRoutes from '../time-tracking/timeTracking.routes.js';
import * as tasksController from './tasks.controller.js';
import {
  assignTaskSchema,
  createTaskSchema,
  listTasksSchema,
  rejectTaskSchema,
  taskActionReasonSchema,
  taskIdParamsSchema,
  updateTaskSchema,
} from './tasks.validation.js';

const router = Router();

router.use(authenticate, resolveOrganization);

router.get('/', validate(listTasksSchema), tasksController.listTasks);
router.post('/', requirePermissions('task:create'), validate(createTaskSchema), tasksController.createTask);
router.get('/:taskId', validate(taskIdParamsSchema), tasksController.getTask);
router.patch('/:taskId', requirePermissions('task:manage'), validate(updateTaskSchema), tasksController.updateTask);
router.delete('/:taskId', requirePermissions('task:manage'), validate(taskIdParamsSchema), tasksController.deleteTask);

router.post('/:taskId/assign', requirePermissions('task:manage'), validate(assignTaskSchema), tasksController.assignTask);
router.post('/:taskId/accept', validate(taskActionReasonSchema), tasksController.createLifecycleHandler('accept', 'Task accepted'));
router.post('/:taskId/start', validate(taskActionReasonSchema), tasksController.createLifecycleHandler('start', 'Task started'));
router.post('/:taskId/block', validate(taskActionReasonSchema), tasksController.createLifecycleHandler('block', 'Task marked as blocked'));
router.post('/:taskId/unblock', validate(taskActionReasonSchema), tasksController.createLifecycleHandler('unblock', 'Task resumed'));
router.post('/:taskId/submit', validate(taskActionReasonSchema), tasksController.createLifecycleHandler('submit', 'Task submitted for review'));
router.post('/:taskId/review', requirePermissions('task:approve'), validate(taskActionReasonSchema), tasksController.createLifecycleHandler('review', 'Task moved to under review'));
router.post('/:taskId/approve', requirePermissions('task:approve'), validate(taskActionReasonSchema), tasksController.createLifecycleHandler('approve', 'Task approved and completed'));
router.post('/:taskId/reject', requirePermissions('task:approve'), validate(rejectTaskSchema), tasksController.createLifecycleHandler('reject', 'Revision requested'));
router.post('/:taskId/cancel', requirePermissions('task:manage'), validate(taskActionReasonSchema), tasksController.createLifecycleHandler('cancel', 'Task cancelled'));

router.use('/:taskId/milestones', milestonesRoutes);
router.use('/:taskId/requirements', requirementsRoutes);
router.use('/:taskId/files', filesRoutes);
router.use('/:taskId/comparisons', comparisonsRoutes);
router.use('/:taskId/time-entries', timeTrackingRoutes);
router.use('/:taskId/comments', taskCommentsRoutes);
router.use('/:taskId/activities', taskActivitiesRoutes);

export default router;
