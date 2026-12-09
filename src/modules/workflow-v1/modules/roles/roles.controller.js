import { sendSuccess } from '../../utils/apiResponse.js';
import * as rolesService from './roles.service.js';

function getMeta(req) {
  return { ip: req.ip, userAgent: req.get('user-agent') || null };
}

export async function listPermissions(_req, res) {
  const data = await rolesService.listPermissionCatalog();
  return sendSuccess(res, { data });
}

export async function listRoles(req, res) {
  const data = await rolesService.listRoles(req.tenant.organizationId);
  return sendSuccess(res, { data });
}

export async function getRole(req, res) {
  const data = await rolesService.getRoleById(
    req.tenant.organizationId,
    req.validated.params.roleId
  );
  return sendSuccess(res, { data });
}

export async function createRole(req, res) {
  const data = await rolesService.createRole(req.tenant, req.auth, req.body, getMeta(req));
  return sendSuccess(res, { statusCode: 201, message: 'Role created', data });
}

export async function updateRole(req, res) {
  const data = await rolesService.updateRole(
    req.tenant,
    req.auth,
    req.validated.params.roleId,
    req.body,
    getMeta(req)
  );
  return sendSuccess(res, { message: 'Role updated', data });
}

export async function deleteRole(req, res) {
  const data = await rolesService.deleteRole(
    req.tenant,
    req.auth,
    req.validated.params.roleId,
    getMeta(req)
  );
  return sendSuccess(res, { message: 'Role deleted', data });
}
