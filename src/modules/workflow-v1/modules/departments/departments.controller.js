import { sendSuccess } from '../../utils/apiResponse.js';
import * as departmentsService from './departments.service.js';

function getMeta(req) {
  return { ip: req.ip, userAgent: req.get('user-agent') || null };
}

export async function listDepartments(req, res) {
  const data = await departmentsService.listDepartments(
    req.tenant.organizationId,
    req.validated.query
  );
  return sendSuccess(res, { data });
}

export async function getDepartment(req, res) {
  const data = await departmentsService.getDepartmentById(
    req.tenant.organizationId,
    req.validated.params.departmentId
  );
  return sendSuccess(res, { data });
}

export async function createDepartment(req, res) {
  const data = await departmentsService.createDepartment(
    req.tenant,
    req.auth,
    req.body,
    getMeta(req)
  );
  return sendSuccess(res, { statusCode: 201, message: 'Department created', data });
}

export async function updateDepartment(req, res) {
  const data = await departmentsService.updateDepartment(
    req.tenant,
    req.auth,
    req.validated.params.departmentId,
    req.body,
    getMeta(req)
  );
  return sendSuccess(res, { message: 'Department updated', data });
}

export async function deleteDepartment(req, res) {
  const data = await departmentsService.deleteOrDeactivateDepartment(
    req.tenant,
    req.auth,
    req.validated.params.departmentId,
    req.validated.query,
    getMeta(req)
  );
  return sendSuccess(res, {
    message: data.deleted ? 'Department deleted' : 'Department deactivated',
    data,
  });
}
