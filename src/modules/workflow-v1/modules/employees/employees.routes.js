import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePermissions } from '../../middleware/authorize.js';
import { resolveOrganization } from '../../middleware/resolveOrganization.js';
import { validate } from '../../middleware/validate.js';
import * as employeesController from './employees.controller.js';
import {
  assignDepartmentSchema,
  assignEmployeeRolesSchema,
  assignManagerSchema,
  createEmployeeSchema,
  employeeIdParamsSchema,
  listEmployeesSchema,
  updateEmployeeSchema,
} from './employees.validation.js';

const router = Router();

router.use(authenticate, resolveOrganization);

router.get('/me', employeesController.getMe);
router.get('/hierarchy', requirePermissions('employee:read'), employeesController.getHierarchy);
router.get('/assignable', requirePermissions('task:create'), employeesController.getAssignableEmployees);
router.get('/', requirePermissions('employee:read'), validate(listEmployeesSchema), employeesController.listEmployees);
router.get('/:employeeId', requirePermissions('employee:read'), validate(employeeIdParamsSchema), employeesController.getEmployee);
router.post('/', requirePermissions('employee:manage'), validate(createEmployeeSchema), employeesController.createEmployee);
router.patch('/:employeeId', requirePermissions('employee:manage'), validate(updateEmployeeSchema), employeesController.updateEmployee);
router.patch('/:employeeId/department', requirePermissions('employee:manage'), validate(assignDepartmentSchema), employeesController.assignDepartment);
router.patch('/:employeeId/manager', requirePermissions('employee:manage'), validate(assignManagerSchema), employeesController.assignManager);
router.put('/:employeeId/roles', requirePermissions('role:manage'), validate(assignEmployeeRolesSchema), employeesController.assignRoles);

export default router;
