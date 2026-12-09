import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePermissions } from '../../middleware/authorize.js';
import { resolveOrganization } from '../../middleware/resolveOrganization.js';
import { validate } from '../../middleware/validate.js';
import * as comparisonsController from './comparisons.controller.js';
import {
  artifactDownloadParamsSchema,
  comparisonIdParamsSchema,
  listTaskComparisonsSchema,
  triggerComparisonSchema,
} from './comparisons.validation.js';

const router = Router({ mergeParams: true });

router.use(authenticate, resolveOrganization);

router.get(
  '/',
  requirePermissions('comparison:read'),
  validate(listTaskComparisonsSchema),
  comparisonsController.listTaskComparisons
);
router.post(
  '/',
  requirePermissions('comparison:run'),
  validate(triggerComparisonSchema),
  comparisonsController.triggerComparison
);
router.get(
  '/:comparisonId',
  requirePermissions('comparison:read'),
  validate(comparisonIdParamsSchema),
  comparisonsController.getComparison
);
router.get(
  '/:comparisonId/artifacts/:artifactId/download',
  requirePermissions('comparison:read'),
  validate(artifactDownloadParamsSchema),
  comparisonsController.downloadArtifact
);

export default router;
