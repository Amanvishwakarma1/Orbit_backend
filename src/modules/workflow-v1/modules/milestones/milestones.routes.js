import { Router } from 'express';
import { requirePermissions } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import * as milestonesController from './milestones.controller.js';
import {
  createMilestoneSchema,
  milestoneParamsSchema,
  replaceMilestonesSchema,
  taskMilestoneTaskParamsSchema,
  updateMilestoneSchema,
} from './milestones.validation.js';

const router = Router({ mergeParams: true });

router.get('/', validate(taskMilestoneTaskParamsSchema), milestonesController.listMilestones);
router.put(
  '/',
  requirePermissions('task:manage'),
  validate(replaceMilestonesSchema),
  milestonesController.replaceMilestones
);
router.post(
  '/',
  requirePermissions('task:manage'),
  validate(createMilestoneSchema),
  milestonesController.createMilestone
);
router.patch(
  '/:milestoneId',
  requirePermissions('task:manage'),
  validate(updateMilestoneSchema),
  milestonesController.updateMilestone
);
router.post(
  '/:milestoneId/complete',
  validate(milestoneParamsSchema),
  milestonesController.completeMilestone
);
router.post(
  '/:milestoneId/reopen',
  validate(milestoneParamsSchema),
  milestonesController.reopenMilestone
);

export default router;
