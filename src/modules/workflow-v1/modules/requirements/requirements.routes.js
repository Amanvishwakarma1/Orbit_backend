import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePermissions } from '../../middleware/authorize.js';
import { resolveOrganization } from '../../middleware/resolveOrganization.js';
import { validate } from '../../middleware/validate.js';
import * as requirementsController from './requirements.controller.js';
import {
  cancelRequirementSchema,
  confirmAttachmentUploadSchema,
  createRequirementSchema,
  fulfilRequirementSchema,
  initiateAttachmentUploadSchema,
  listRequirementsSchema,
  requirementAttachmentParamsSchema,
  requirementIdParamsSchema,
  respondRequirementSchema,
} from './requirements.validation.js';

const router = Router({ mergeParams: true });

router.use(authenticate, resolveOrganization);

router.get('/', validate(listRequirementsSchema), requirementsController.listRequirements);
router.post('/mark-seen', requirementsController.markRequirementsSeen);
router.post(
  '/',
  requirePermissions('requirement:create'),
  validate(createRequirementSchema),
  requirementsController.createRequirement
);
router.get('/:requirementId', validate(requirementIdParamsSchema), requirementsController.getRequirement);
router.post(
  '/:requirementId/respond',
  validate(respondRequirementSchema),
  requirementsController.respondRequirement
);
router.post(
  '/:requirementId/fulfil',
  validate(fulfilRequirementSchema),
  requirementsController.fulfilRequirement
);
router.post(
  '/:requirementId/cancel',
  validate(cancelRequirementSchema),
  requirementsController.cancelRequirement
);

router.post(
  '/:requirementId/attachments/initiate-upload',
  validate(initiateAttachmentUploadSchema),
  requirementsController.initiateAttachmentUpload
);
router.post(
  '/:requirementId/attachments/confirm-upload',
  validate(confirmAttachmentUploadSchema),
  requirementsController.confirmAttachmentUpload
);
router.get(
  '/:requirementId/attachments/:attachmentId/download',
  validate(requirementAttachmentParamsSchema),
  requirementsController.downloadAttachment
);

export default router;
