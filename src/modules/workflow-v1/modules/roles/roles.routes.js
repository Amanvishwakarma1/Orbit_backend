import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePermissions } from '../../middleware/authorize.js';
import { resolveOrganization } from '../../middleware/resolveOrganization.js';
import { validate } from '../../middleware/validate.js';
import * as rolesController from './roles.controller.js';
import { createRoleSchema, roleIdParamsSchema, updateRoleSchema } from './roles.validation.js';

const router = Router();

router.use(authenticate, resolveOrganization);

router.get('/permissions', requirePermissions('role:read'), rolesController.listPermissions);
router.get('/', requirePermissions('role:read'), rolesController.listRoles);
router.get('/:roleId', requirePermissions('role:read'), validate(roleIdParamsSchema), rolesController.getRole);
router.post('/', requirePermissions('role:manage'), validate(createRoleSchema), rolesController.createRole);
router.patch('/:roleId', requirePermissions('role:manage'), validate(updateRoleSchema), rolesController.updateRole);
router.delete('/:roleId', requirePermissions('role:manage'), validate(roleIdParamsSchema), rolesController.deleteRole);

export default router;
