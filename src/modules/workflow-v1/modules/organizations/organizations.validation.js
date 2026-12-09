import { z } from 'zod';

export const createOrganizationSchema = {
  body: z.object({
    name: z.string().trim().min(2).max(150),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
      .min(2)
      .max(100)
      .optional(),
    email: z.string().trim().email().max(255),
    phone: z.string().trim().max(40).optional().nullable(),
    address: z.string().trim().max(500).optional().nullable(),
  }),
};

export const updateOrganizationSchema = {
  body: z
    .object({
      name: z.string().trim().min(2).max(150).optional(),
      email: z.string().trim().email().max(255).optional(),
      phone: z.string().trim().max(40).optional().nullable(),
      address: z.string().trim().max(500).optional().nullable(),
      logoUrl: z.string().trim().url().max(500).optional().nullable(),
    })
    .refine((data) => Object.keys(data).length > 0, {
      message: 'At least one field must be provided for update',
    }),
};

export const updateOrganizationSettingsSchema = {
  body: z
    .object({
      requireEmailVerification: z.boolean().optional(),
      allowOverlappingTimeEntries: z.boolean().optional(),
      maxFileSizeBytes: z.coerce.number().int().min(1024).max(524288000).optional(),
      allowedMimeTypes: z.array(z.string().trim().min(3).max(150)).min(1).optional(),
      autoRunComparisons: z.boolean().optional(),
      defaultTaskRequiresApproval: z.boolean().optional(),
      workingHoursPerDay: z.coerce.number().min(1).max(24).optional(),
      timezone: z.string().trim().min(2).max(64).optional(),
    })
    .refine((data) => Object.keys(data).length > 0, {
      message: 'At least one setting must be provided',
    }),
};
