import { sendSuccess } from '../../utils/apiResponse.js';
import * as organizationsService from './organizations.service.js';

function getMeta(req) {
  return { ip: req.ip, userAgent: req.get('user-agent') || null };
}

export async function createOrganization(req, res) {
  const data = await organizationsService.createAdditionalOrganization(req.auth, req.body, getMeta(req));
  return sendSuccess(res, {
    statusCode: 201,
    message: 'Organization created successfully',
    data,
  });
}

export async function getCurrentOrganization(req, res) {
  const data = await organizationsService.getCurrentOrganization(req.tenant);
  return sendSuccess(res, { data });
}

export async function updateCurrentOrganization(req, res) {
  const data = await organizationsService.updateCurrentOrganization(
    req.tenant,
    req.auth,
    req.body,
    getMeta(req)
  );
  return sendSuccess(res, { message: 'Organization updated', data });
}

export async function getCurrentSettings(req, res) {
  const data = await organizationsService.getCurrentSettings(req.tenant.organizationId);
  return sendSuccess(res, { data });
}

export async function updateCurrentSettings(req, res) {
  const data = await organizationsService.updateCurrentSettings(
    req.tenant.organizationId,
    req.auth,
    req.body,
    getMeta(req)
  );
  return sendSuccess(res, { message: 'Organization settings updated', data });
}
