import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePermissions } from '../../middleware/authorize.js';
import { resolveOrganization } from '../../middleware/resolveOrganization.js';
import { validate } from '../../middleware/validate.js';
import * as departmentsController from './departments.controller.js';
import {
  createDepartmentSchema,
  deleteDepartmentSchema,
  departmentIdParamsSchema,
  listDepartmentsSchema,
  updateDepartmentSchema,
} from './departments.validation.js';

const router = Router();

router.use(authenticate, resolveOrganization);

router.get('/', requirePermissions('department:read'), validate(listDepartmentsSchema), departmentsController.listDepartments);
router.get('/:departmentId', requirePermissions('department:read'), validate(departmentIdParamsSchema), departmentsController.getDepartment);
router.post('/', requirePermissions('department:manage'), validate(createDepartmentSchema), departmentsController.createDepartment);
router.patch('/:departmentId', requirePermissions('department:manage'), validate(updateDepartmentSchema), departmentsController.updateDepartment);
router.delete('/:departmentId', requirePermissions('department:manage'), validate(deleteDepartmentSchema), departmentsController.deleteDepartment);

export default router;
