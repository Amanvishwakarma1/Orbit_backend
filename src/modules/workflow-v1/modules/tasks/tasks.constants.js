export const TASK_PRIORITIES = Object.freeze(['low', 'medium', 'high', 'urgent']);

export const TASK_STATUSES = Object.freeze([
  'assigned',
  'accepted',
  'in_progress',
  'blocked',
  'submitted',
  'under_review',
  'revision_requested',
  'completed',
  'cancelled',
]);

export const TASK_VISIBILITIES = Object.freeze(['private', 'department', 'organization']);

export const MILESTONE_STATUSES = Object.freeze(['pending', 'in_progress', 'completed']);

export const ALLOWED_TASK_TRANSITIONS = Object.freeze({
  assigned: ['accepted', 'cancelled'],
  accepted: ['in_progress', 'cancelled'],
  in_progress: ['blocked', 'submitted'],
  blocked: ['in_progress'],
  submitted: ['under_review'],
  under_review: ['completed', 'revision_requested'],
  revision_requested: ['in_progress'],
  completed: [],
  cancelled: [],
});
