import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { requireOrganizationRoles } from '../../middleware/authorize.js';
import { resolveOrganization } from '../../middleware/resolveOrganization.js';
import { validate } from '../../middleware/validate.js';
import * as organizationsController from './organizations.controller.js';
import {
  createOrganizationSchema,
  updateOrganizationSchema,
  updateOrganizationSettingsSchema,
} from './organizations.validation.js';

const router = Router();

router.use(authenticate);

router.post('/', validate(createOrganizationSchema), organizationsController.createOrganization);

router.get('/current', resolveOrganization, organizationsController.getCurrentOrganization);
router.patch(
  '/current',
  resolveOrganization,
  requireOrganizationRoles('organization_owner', 'organization_admin'),
  validate(updateOrganizationSchema),
  organizationsController.updateCurrentOrganization
);

router.get(
  '/current/settings',
  resolveOrganization,
  requireOrganizationRoles('organization_owner', 'organization_admin'),
  organizationsController.getCurrentSettings
);
router.patch(
  '/current/settings',
  resolveOrganization,
  requireOrganizationRoles('organization_owner', 'organization_admin'),
  validate(updateOrganizationSettingsSchema),
  organizationsController.updateCurrentSettings
);

export default router;
