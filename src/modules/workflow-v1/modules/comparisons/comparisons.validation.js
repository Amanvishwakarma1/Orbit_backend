import { z } from 'zod';
import { COMPARISON_STATUSES, COMPARISON_TYPES } from './comparisons.constants.js';

const uuidSchema = z.string().uuid();

export const listTaskComparisonsSchema = {
  params: z.object({
    taskId: uuidSchema,
  }),
  query: z.object({
    taskFileId: uuidSchema.optional(),
    comparisonType: z.enum(COMPARISON_TYPES).optional(),
    status: z.enum(COMPARISON_STATUSES).optional(),
    page: z.coerce.number().int().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
  }),
};

export const comparisonIdParamsSchema = {
  params: z.object({
    taskId: uuidSchema,
    comparisonId: uuidSchema,
  }),
};

export const artifactDownloadParamsSchema = {
  params: z.object({
    taskId: uuidSchema,
    comparisonId: uuidSchema,
    artifactId: uuidSchema,
  }),
};

export const triggerComparisonSchema = {
  params: z.object({
    taskId: uuidSchema,
  }),
  body: z
    .object({
      taskFileId: uuidSchema,
      sourceVersionId: uuidSchema,
      targetVersionId: uuidSchema,
      comparisonType: z.enum(COMPARISON_TYPES).optional().default('custom'),
    })
    .superRefine((data, ctx) => {
      if (data.sourceVersionId === data.targetVersionId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['targetVersionId'],
          message: 'Source version and target version must be different',
        });
      }
    }),
};
