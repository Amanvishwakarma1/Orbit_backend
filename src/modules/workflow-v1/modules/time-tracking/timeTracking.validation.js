import { z } from 'zod';
import { TIME_ENTRY_STATUSES } from './timeTracking.constants.js';

const uuidSchema = z.string().uuid();

export const taskTimeParamsSchema = {
  params: z.object({
    taskId: uuidSchema,
  }),
};

export const timeEntryParamsSchema = {
  params: z.object({
    taskId: uuidSchema,
    entryId: uuidSchema,
  }),
};

export const waitingPeriodParamsSchema = {
  params: z.object({
    taskId: uuidSchema,
    waitingId: uuidSchema,
  }),
};

export const listTimeEntriesSchema = {
  params: z.object({
    taskId: uuidSchema,
  }),
  query: z.object({
    status: z.enum(TIME_ENTRY_STATUSES).optional(),
    employeeId: uuidSchema.optional(),
    page: z.coerce.number().int().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
  }),
};

export const startTimerSchema = {
  params: z.object({
    taskId: uuidSchema,
  }),
  body: z.object({
    notes: z.string().trim().max(2000).optional().nullable(),
    isBillable: z.boolean().optional().default(true),
  }),
};

export const stopTimerSchema = {
  params: z.object({
    taskId: uuidSchema,
    entryId: uuidSchema,
  }),
  body: z.object({
    notes: z.string().trim().max(2000).optional().nullable(),
  }),
};

export const manualTimeEntrySchema = {
  params: z.object({
    taskId: uuidSchema,
  }),
  body: z
    .object({
      employeeId: uuidSchema.optional(),
      startedAt: z.coerce.date(),
      endedAt: z.coerce.date(),
      notes: z.string().trim().max(2000).optional().nullable(),
      isBillable: z.boolean().optional().default(true),
    })
    .superRefine((data, ctx) => {
      if (data.endedAt <= data.startedAt) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['endedAt'],
          message: 'End time must be strictly after start time',
        });
      }
    }),
};

export const correctTimeEntrySchema = {
  params: z.object({
    taskId: uuidSchema,
    entryId: uuidSchema,
  }),
  body: z.object({
    startedAt: z.coerce.date().optional(),
    endedAt: z.coerce.date().optional(),
    notes: z.string().trim().max(2000).optional().nullable(),
    isBillable: z.boolean().optional(),
    reason: z.string().trim().min(3).max(1000),
  }),
};

export const startWaitingPeriodSchema = {
  params: z.object({
    taskId: uuidSchema,
  }),
  body: z.object({
    reason: z.string().trim().min(3).max(1000),
  }),
};
