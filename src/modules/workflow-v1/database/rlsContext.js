import { sequelize } from '../config/database.js';

export async function setTransactionConfig(_transaction, _key, _value) {
  // Tenant scoping is enforced explicitly via organization_id predicates in MongoDB queries.
  return undefined;
}

export async function withTenantTransaction(organizationId, callback, options = {}) {
  if (!organizationId) {
    throw new Error('organizationId is required for tenant-scoped transaction');
  }
  return sequelize.transaction(options, callback);
}

export async function withAuthUserTransaction(userId, callback, options = {}) {
  if (!userId) {
    throw new Error('userId is required for auth user transaction');
  }
  return sequelize.transaction(options, callback);
}

export async function withRefreshTokenTransaction(refreshTokenHash, callback, options = {}) {
  if (!refreshTokenHash) {
    throw new Error('refreshTokenHash is required for refresh transaction');
  }
  return sequelize.transaction(options, callback);
}

export async function withInvitationTokenTransaction(invitationTokenHash, callback, options = {}) {
  if (!invitationTokenHash) {
    throw new Error('invitationTokenHash is required for invitation transaction');
  }
  return sequelize.transaction(options, callback);
}
