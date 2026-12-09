import { ForbiddenError } from '../utils/AppError.js';

export function requireOrganizationRoles(...allowedRoles) {
  return (req, _res, next) => {
    if (!req.tenant?.role) {
      return next(new ForbiddenError('Organization role context missing', 'FORBIDDEN'));
    }

    const userRoles = new Set([req.tenant.role, ...(req.tenant.roleSlugs || [])]);
    const hasMatch = allowedRoles.some((r) => userRoles.has(r));

    if (!hasMatch) {
      return next(
        new ForbiddenError('Insufficient permissions for this action', 'INSUFFICIENT_ROLE')
      );
    }

    return next();
  };
}

export function requirePermissions(...requiredCodes) {
  return (req, _res, next) => {
    if (!req.tenant?.permissions) {
      return next(new ForbiddenError('Permission context missing', 'FORBIDDEN'));
    }

    if (req.tenant.role === 'organization_owner') {
      return next();
    }

    const missing = requiredCodes.filter((code) => !req.tenant.permissions.has(code));
    if (missing.length > 0) {
      return next(
        new ForbiddenError(
          `Missing required permission(s): ${missing.join(', ')}`,
          'INSUFFICIENT_PERMISSIONS'
        )
      );
    }

    return next();
  };
}
