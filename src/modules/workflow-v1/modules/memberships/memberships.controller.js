import { sendSuccess } from '../../utils/apiResponse.js';
import * as membershipsService from './memberships.service.js';

function getMeta(req) {
  return { ip: req.ip, userAgent: req.get('user-agent') || null };
}

export async function listMembers(req, res) {
  const result = await membershipsService.listMembers(
    req.tenant.organizationId,
    req.validated.query
  );
  return sendSuccess(res, { data: result.items, meta: result.meta });
}

export async function updateMember(req, res) {
  const data = await membershipsService.updateMember(
    req.tenant,
    req.auth,
    req.validated.params.memberId,
    req.body,
    getMeta(req)
  );
  return sendSuccess(res, { message: 'Member updated', data });
}

export async function createInvitation(req, res) {
  const data = await membershipsService.createInvitation(
    req.tenant,
    req.auth,
    req.body,
    getMeta(req)
  );
  return sendSuccess(res, { statusCode: 201, message: 'Invitation sent', data });
}

export async function listInvitations(req, res) {
  const result = await membershipsService.listInvitations(
    req.tenant.organizationId,
    req.validated.query
  );
  return sendSuccess(res, { data: result.items, meta: result.meta });
}

export async function resendInvitation(req, res) {
  const data = await membershipsService.resendInvitation(
    req.tenant,
    req.auth,
    req.validated.params.invitationId,
    getMeta(req)
  );
  return sendSuccess(res, { message: 'Invitation resent', data });
}

export async function revokeInvitation(req, res) {
  const data = await membershipsService.revokeInvitation(
    req.tenant,
    req.auth,
    req.validated.params.invitationId,
    getMeta(req)
  );
  return sendSuccess(res, { message: 'Invitation revoked', data });
}

export async function previewInvitation(req, res) {
  const data = await membershipsService.previewInvitation(req.validated.query.token);
  return sendSuccess(res, { data });
}

export async function acceptInvitation(req, res) {
  const data = await membershipsService.acceptInvitation(req.body, getMeta(req));
  return sendSuccess(res, { message: 'Invitation accepted', data });
}
