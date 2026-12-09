import { z } from 'zod';

const milestoneItemSchema = z.object({
  id: z.string().uuid().optional(),
  title: z.string().trim().min(2).max(200),
  description: z.string().trim().max(1000).optional().nullable(),
  weight: z.coerce.number().int().min(1).max(100),
  sequence: z.coerce.number().int().min(1).optional(),
  dueDate: z.string().datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).optional().nullable(),
});

export const taskMilestoneTaskParamsSchema = {
  params: z.object({
    taskId: z.string().uuid(),
  }),
};

export const milestoneParamsSchema = {
  params: z.object({
    taskId: z.string().uuid(),
    milestoneId: z.string().uuid(),
  }),
};

export const replaceMilestonesSchema = {
  params: z.object({
    taskId: z.string().uuid(),
  }),
  body: z.object({
    milestones: z.array(milestoneItemSchema).min(1).max(30),
  }),
};

export const createMilestoneSchema = {
  params: z.object({
    taskId: z.string().uuid(),
  }),
  body: z.union([
    z.object({
      milestones: z.array(milestoneItemSchema).min(1).max(30),
    }),
    milestoneItemSchema,
  ]),
};

export const updateMilestoneSchema = {
  params: z.object({
    taskId: z.string().uuid(),
    milestoneId: z.string().uuid(),
  }),
  body: z
    .object({
      title: z.string().trim().min(2).max(200).optional(),
      description: z.string().trim().max(1000).optional().nullable(),
      weight: z.coerce.number().int().min(1).max(100).optional(),
      sequence: z.coerce.number().int().min(1).optional(),
      dueDate: z.string().datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).optional().nullable(),
    })
    .refine((data) => Object.keys(data).length > 0, {
      message: 'At least one milestone field is required',
    }),
};
