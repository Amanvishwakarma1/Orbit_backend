export const REQUIREMENT_REQUEST_TYPES = Object.freeze(['employee', 'department', 'manager']);

export const REQUIREMENT_STATUSES = Object.freeze([
  'pending',
  'accepted',
  'clarification_requested',
  'rejected',
  'fulfilled',
  'cancelled',
]);

export const REQUIREMENT_PRIORITIES = Object.freeze(['low', 'medium', 'high', 'urgent']);

export const REQUIREMENT_RESPONSE_TYPES = Object.freeze([
  'accept',
  'reject',
  'clarification_request',
  'clarification_reply',
  'fulfill',
  'comment',
]);

export const TERMINAL_REQUIREMENT_STATUSES = new Set(['fulfilled', 'rejected', 'cancelled']);
