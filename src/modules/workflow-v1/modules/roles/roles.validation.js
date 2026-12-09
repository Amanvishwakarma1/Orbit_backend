import { z } from 'zod';

export const roleIdParamsSchema = {
  params: z.object({
    roleId: z.string().uuid(),
  }),
};

export const createRoleSchema = {
  body: z.object({
    name: z.string().trim().min(2).max(100),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9_]+$/)
      .min(2)
      .max(100)
      .optional(),
    description: z.string().trim().max(500).optional().nullable(),
    permissionCodes: z.array(z.string().trim().min(2)).min(1),
  }),
};

export const updateRoleSchema = {
  params: z.object({
    roleId: z.string().uuid(),
  }),
  body: z
    .object({
      name: z.string().trim().min(2).max(100).optional(),
      description: z.string().trim().max(500).optional().nullable(),
      permissionCodes: z.array(z.string().trim().min(2)).min(1).optional(),
    })
    .refine((data) => Object.keys(data).length > 0, {
      message: 'At least one field must be provided',
    }),
};
