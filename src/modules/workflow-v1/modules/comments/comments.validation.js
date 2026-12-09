import { z } from 'zod';

const uuidSchema = z.string().uuid();

export const listTaskCommentsSchema = {
  params: z.object({
    taskId: uuidSchema,
  }),
  query: z.object({
    page: z.coerce.number().int().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
  }),
};

export const markCommentsSeenSchema = {
  params: z.object({
    taskId: uuidSchema,
  }),
};

export const createTaskCommentSchema = {
  params: z.object({
    taskId: uuidSchema,
  }),
  body: z.object({
    body: z.string().trim().min(1).max(5000),
    parentCommentId: uuidSchema.optional().nullable(),
    mentionEmployeeIds: z.array(uuidSchema).max(30).optional().default([]),
  }),
};

export const updateTaskCommentSchema = {
  params: z.object({
    taskId: uuidSchema,
    commentId: uuidSchema,
  }),
  body: z.object({
    body: z.string().trim().min(1).max(5000),
  }),
};

export const commentIdParamsSchema = {
  params: z.object({
    taskId: uuidSchema,
    commentId: uuidSchema,
  }),
  query: z
    .object({
      scope: z.enum(['me', 'everyone']).optional(),
    })
    .optional(),
  body: z
    .object({
      scope: z.enum(['me', 'everyone']).optional(),
    })
    .optional(),
};

export const listTaskActivitiesSchema = {
  params: z.object({
    taskId: uuidSchema,
  }),
  query: z.object({
    activityType: z.string().trim().max(80).optional(),
    page: z.coerce.number().int().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
  }),
};
