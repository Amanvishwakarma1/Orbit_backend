export const ORGANIZATION_ROLES = Object.freeze([
  'organization_owner',
  'organization_admin',
  'department_manager',
  'line_manager',
  'employee',
]);

export const USER_STATUSES = Object.freeze(['pending_verification', 'active', 'disabled']);
export const MEMBERSHIP_STATUSES = Object.freeze(['active', 'invited', 'suspended', 'removed']);
export const INVITATION_STATUSES = Object.freeze(['pending', 'accepted', 'revoked', 'expired']);

export const TOKEN_TTL_MS = Object.freeze({
  EMAIL_VERIFICATION: 24 * 60 * 60 * 1000,
  PASSWORD_RESET: 60 * 60 * 1000,
  INVITATION: 7 * 24 * 60 * 60 * 1000,
});

export const PASSWORD_REGEX = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,128}$/;
export const PASSWORD_MESSAGE =
  'Password must be 8-128 characters and include uppercase, lowercase, and a number.';
