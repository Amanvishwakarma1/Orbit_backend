import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePermissions } from '../../middleware/authorize.js';
import { resolveOrganization } from '../../middleware/resolveOrganization.js';
import { validate } from '../../middleware/validate.js';
import * as timeTrackingController from './timeTracking.controller.js';
import {
  correctTimeEntrySchema,
  listTimeEntriesSchema,
  manualTimeEntrySchema,
  startTimerSchema,
  startWaitingPeriodSchema,
  stopTimerSchema,
  timeEntryParamsSchema,
  waitingPeriodParamsSchema,
} from './timeTracking.validation.js';

const taskRouter = Router({ mergeParams: true });

taskRouter.use(authenticate, resolveOrganization);

taskRouter.get(
  '/',
  validate(listTimeEntriesSchema),
  timeTrackingController.listTaskTimeOverview
);
taskRouter.post(
  '/timer/start',
  requirePermissions('time:track'),
  validate(startTimerSchema),
  timeTrackingController.startTimer
);
taskRouter.post(
  '/:entryId/stop',
  requirePermissions('time:track'),
  validate(stopTimerSchema),
  timeTrackingController.stopTimer
);
taskRouter.post(
  '/manual',
  requirePermissions('time:track'),
  validate(manualTimeEntrySchema),
  timeTrackingController.createManualEntry
);
taskRouter.patch(
  '/:entryId',
  requirePermissions('time:correct'),
  validate(correctTimeEntrySchema),
  timeTrackingController.correctEntry
);
taskRouter.get(
  '/:entryId/audits',
  validate(timeEntryParamsSchema),
  timeTrackingController.listEntryAudits
);
taskRouter.post(
  '/waiting-periods',
  requirePermissions('time:track'),
  validate(startWaitingPeriodSchema),
  timeTrackingController.startWaitingPeriod
);
taskRouter.post(
  '/waiting-periods/:waitingId/end',
  requirePermissions('time:track'),
  validate(waitingPeriodParamsSchema),
  timeTrackingController.endWaitingPeriod
);

export const globalTimeTrackingRoutes = Router();
globalTimeTrackingRoutes.use(authenticate, resolveOrganization);
globalTimeTrackingRoutes.get(
  '/active',
  requirePermissions('time:track'),
  timeTrackingController.getMyActiveTimers
);

export default taskRouter;
