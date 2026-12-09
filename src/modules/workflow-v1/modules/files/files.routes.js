import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePermissions } from '../../middleware/authorize.js';
import { resolveOrganization } from '../../middleware/resolveOrganization.js';
import { validate } from '../../middleware/validate.js';
import * as filesController from './files.controller.js';
import {
  confirmTaskFileUploadSchema,
  designateReferenceSchema,
  fileIdParamsSchema,
  fileVersionParamsSchema,
  initiateTaskFileUploadSchema,
  listOrganizationFilesSchema,
  listTaskFilesSchema,
} from './files.validation.js';

const router = Router({ mergeParams: true });

router.use(authenticate, resolveOrganization);

router.get('/', validate(listTaskFilesSchema), filesController.listTaskFiles);
router.post(
  '/initiate-upload',
  requirePermissions('file:upload'),
  validate(initiateTaskFileUploadSchema),
  filesController.initiateUpload
);
router.post(
  '/confirm-upload',
  requirePermissions('file:upload'),
  validate(confirmTaskFileUploadSchema),
  filesController.confirmUpload
);
router.get(
  '/:fileId/versions',
  validate(fileIdParamsSchema),
  filesController.listFileVersions
);
router.post(
  '/:fileId/reference',
  requirePermissions('file:designate_reference'),
  validate(designateReferenceSchema),
  filesController.designateReference
);
router.get(
  '/:fileId/versions/:versionId/download',
  requirePermissions('file:download'),
  validate(fileVersionParamsSchema),
  filesController.downloadVersion
);

export const globalFilesRoutes = Router();
globalFilesRoutes.use(authenticate, resolveOrganization);
globalFilesRoutes.get('/', validate(listOrganizationFilesSchema), filesController.listOrganizationFiles);

export default router;
