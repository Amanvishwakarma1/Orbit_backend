import { z } from 'zod';
import { TASK_PRIORITIES, TASK_STATUSES, TASK_VISIBILITIES } from './tasks.constants.js';

const milestoneInputSchema = z.object({
  id: z.string().uuid().optional(),
  title: z.string().trim().min(2).max(200),
  description: z.string().trim().max(1000).optional().nullable(),
  weight: z.coerce.number().int().min(1).max(100),
  sequence: z.coerce.number().int().min(1).optional(),
  dueDate: z.string().datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).optional().nullable(),
});

export const taskIdParamsSchema = {
  params: z.object({
    taskId: z.string().uuid(),
  }),
};

export const listTasksSchema = {
  query: z.object({
    page: z.coerce.number().int().positive().optional(),
    limit: z.coerce.number().int().positive().max(100).optional(),
    status: z.enum(TASK_STATUSES).optional(),
    priority: z.enum(TASK_PRIORITIES).optional(),
    assignedTo: z.string().uuid().optional(),
    departmentId: z.string().uuid().optional(),
    search: z.string().trim().max(150).optional(),
    mine: z.enum(['true', 'false']).optional(),
    createdByMe: z.enum(['true', 'false']).optional(),
    involved: z.enum(['true', 'false']).optional(),
    includeSummary: z.enum(['true', 'false']).optional(),
    overdue: z.enum(['true', 'false']).optional(),
    sortBy: z.enum(['created_at', 'due_date', 'priority', 'progress', 'task_number']).optional(),
    sortOrder: z.enum(['asc', 'desc']).optional(),
  }),
};

export const createTaskSchema = {
  body: z
    .object({
      title: z.string().trim().min(2).max(250),
      description: z.string().trim().max(5000).optional().nullable(),
      assignedTo: z.string().uuid().optional().nullable(),
      departmentId: z.string().uuid().optional().nullable(),
      parentTaskId: z.string().uuid().optional().nullable(),
      priority: z.enum(TASK_PRIORITIES).optional(),
      visibility: z.enum(TASK_VISIBILITIES).optional(),
      estimatedMinutes: z.coerce.number().int().positive().max(100000).optional().nullable(),
      startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
      dueDate: z.string().datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).optional().nullable(),
      requiresApproval: z.boolean().optional(),
      milestones: z.array(milestoneInputSchema).min(1).max(30).optional(),
    })
    .strict(),
};

export const updateTaskSchema = {
  params: z.object({
    taskId: z.string().uuid(),
  }),
  body: z
    .object({
      title: z.string().trim().min(2).max(250).optional(),
      description: z.string().trim().max(5000).optional().nullable(),
      departmentId: z.string().uuid().optional().nullable(),
      priority: z.enum(TASK_PRIORITIES).optional(),
      visibility: z.enum(TASK_VISIBILITIES).optional(),
      estimatedMinutes: z.coerce.number().int().positive().max(100000).optional().nullable(),
      startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
      dueDate: z.string().datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).optional().nullable(),
      requiresApproval: z.boolean().optional(),
    })
    .strict()
    .refine((data) => Object.keys(data).length > 0, {
      message: 'At least one updatable field is required',
    }),
};

export const assignTaskSchema = {
  params: z.object({
    taskId: z.string().uuid(),
  }),
  body: z.object({
    assignedTo: z.string().uuid().nullable(),
    reason: z.string().trim().max(500).optional().nullable(),
  }),
};

export const taskActionReasonSchema = {
  params: z.object({
    taskId: z.string().uuid(),
  }),
  body: z
    .object({
      reason: z.string().trim().max(1000).optional().nullable(),
      comments: z.string().trim().max(2000).optional().nullable(),
    })
    .optional()
    .default({}),
};

export const rejectTaskSchema = {
  params: z.object({
    taskId: z.string().uuid(),
  }),
  body: z.object({
    comments: z.string().trim().min(3, 'Revision feedback comments are required').max(2000),
  }),
};
