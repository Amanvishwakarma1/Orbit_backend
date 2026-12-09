import { sendSuccess } from '../../utils/apiResponse.js';
import * as employeesService from './employees.service.js';

function getMeta(req) {
  return { ip: req.ip, userAgent: req.get('user-agent') || null };
}

export async function listEmployees(req, res) {
  const result = await employeesService.listEmployees(
    req.tenant.organizationId,
    req.validated.query
  );
  return sendSuccess(res, { data: result.items, meta: result.meta });
}

export async function getHierarchy(req, res) {
  const data = await employeesService.getEmployeeHierarchy(req.tenant.organizationId);
  return sendSuccess(res, { data });
}

export async function getAssignableEmployees(req, res) {
  const data = await employeesService.getAssignableEmployees(req.tenant);
  return sendSuccess(res, { data });
}

export async function getMe(req, res) {
  const data = await employeesService.getMyEmployeeProfile(req.tenant, req.auth.userId);
  return sendSuccess(res, { data });
}

export async function getEmployee(req, res) {
  const data = await employeesService.getEmployeeById(
    req.tenant.organizationId,
    req.validated.params.employeeId
  );
  return sendSuccess(res, { data });
}

export async function createEmployee(req, res) {
  const data = await employeesService.createEmployee(req.tenant, req.auth, req.body, getMeta(req));
  return sendSuccess(res, { statusCode: 201, message: 'Employee created', data });
}

export async function updateEmployee(req, res) {
  const data = await employeesService.updateEmployee(
    req.tenant,
    req.auth,
    req.validated.params.employeeId,
    req.body,
    getMeta(req)
  );
  return sendSuccess(res, { message: 'Employee updated', data });
}

export async function assignDepartment(req, res) {
  const data = await employeesService.updateEmployee(
    req.tenant,
    req.auth,
    req.validated.params.employeeId,
    { departmentId: req.body.departmentId },
    getMeta(req)
  );
  return sendSuccess(res, { message: 'Employee department updated', data });
}

export async function assignManager(req, res) {
  const data = await employeesService.updateEmployee(
    req.tenant,
    req.auth,
    req.validated.params.employeeId,
    { managerId: req.body.managerId },
    getMeta(req)
  );
  return sendSuccess(res, { message: 'Employee reporting manager updated', data });
}

export async function assignRoles(req, res) {
  const data = await employeesService.assignEmployeeRoles(
    req.tenant,
    req.auth,
    req.validated.params.employeeId,
    req.body.roleIds,
    getMeta(req)
  );
  return sendSuccess(res, { message: 'Employee roles updated', data });
}
