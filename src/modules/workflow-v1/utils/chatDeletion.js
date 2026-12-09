/**
 * Validates the requested deletion scope ('everyone' or 'me').
 */
export function normalizeDeleteScope(rawScope) {
  return rawScope === 'me' ? 'me' : 'everyone';
}

/**
 * Checks whether a chat record has been hidden via "Delete for Me" for an employee.
 */
export function isHiddenForEmployee(record, employeeId) {
  if (!employeeId || !record) return false;
  const list = record.deleted_for_employee_ids;
  return Array.isArray(list) && list.includes(employeeId);
}

/**
 * Returns a deduplicated array with `employeeId` added.
 */
export function appendDeletedForEmployeeId(existingIds, employeeId) {
  const base = Array.isArray(existingIds) ? existingIds : [];
  if (!employeeId || base.includes(employeeId)) return base;
  return [...base, employeeId];
}

/**
 * Builds a MongoDB-compatible exclusion predicate for rows deleted "for me" by `employeeId`.
 */
export function notDeletedForEmployeeLiteral(_modelAlias, employeeId) {
  return {
    __notContains: {
      field: 'deleted_for_employee_ids',
      value: String(employeeId),
    },
  };
}
