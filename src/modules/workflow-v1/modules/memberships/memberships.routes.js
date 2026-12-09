import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { requireOrganizationRoles } from '../../middleware/authorize.js';
import { resolveOrganization } from '../../middleware/resolveOrganization.js';
import { validate } from '../../middleware/validate.js';
import * as membershipsController from './memberships.controller.js';
import {
  acceptInvitationSchema,
  createInvitationSchema,
  invitationIdParamsSchema,
  listInvitationsSchema,
  listMembersSchema,
  previewInvitationSchema,
  updateMemberSchema,
} from './memberships.validation.js';

const router = Router();

// Public invitation preview & acceptance routes
router.get('/invitations/preview', validate(previewInvitationSchema), membershipsController.previewInvitation);
router.post('/invitations/accept', validate(acceptInvitationSchema), membershipsController.acceptInvitation);

// Organization-scoped authenticated routes
router.use(authenticate, resolveOrganization);

router.get('/', validate(listMembersSchema), membershipsController.listMembers);
router.patch(
  '/:memberId',
  requireOrganizationRoles('organization_owner', 'organization_admin'),
  validate(updateMemberSchema),
  membershipsController.updateMember
);

router.get(
  '/invitations',
  requireOrganizationRoles('organization_owner', 'organization_admin'),
  validate(listInvitationsSchema),
  membershipsController.listInvitations
);
router.post(
  '/invitations',
  requireOrganizationRoles('organization_owner', 'organization_admin'),
  validate(createInvitationSchema),
  membershipsController.createInvitation
);
router.post(
  '/invitations/:invitationId/resend',
  requireOrganizationRoles('organization_owner', 'organization_admin'),
  validate(invitationIdParamsSchema),
  membershipsController.resendInvitation
);
router.delete(
  '/invitations/:invitationId',
  requireOrganizationRoles('organization_owner', 'organization_admin'),
  validate(invitationIdParamsSchema),
  membershipsController.revokeInvitation
);

export default router;
