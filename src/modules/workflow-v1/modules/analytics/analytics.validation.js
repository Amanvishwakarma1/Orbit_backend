import { z } from 'zod';

const uuidSchema = z.string().uuid();

export const managerAnalyticsSchema = {
  query: z.object({
    departmentId: uuidSchema.optional(),
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
  }),
};

export const employeeAnalyticsSchema = {
  query: z.object({
    employeeId: uuidSchema.optional(),
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
  }),
};

export const listAuditLogsSchema = {
  query: z.object({
    action: z.string().trim().max(120).optional(),
    resourceType: z.string().trim().max(80).optional(),
    actorUserId: uuidSchema.optional(),
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
    page: z.coerce.number().int().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
  }),
};
