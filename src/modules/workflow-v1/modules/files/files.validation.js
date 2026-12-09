import { z } from 'zod';
import { FILE_CATEGORIES } from './files.constants.js';

const uuidSchema = z.string().uuid();

export const taskFilesParamsSchema = {
  params: z.object({
    taskId: uuidSchema,
  }),
};

export const fileIdParamsSchema = {
  params: z.object({
    taskId: uuidSchema,
    fileId: uuidSchema,
  }),
};

export const fileVersionParamsSchema = {
  params: z.object({
    taskId: uuidSchema,
    fileId: uuidSchema,
    versionId: uuidSchema,
  }),
};

export const listTaskFilesSchema = {
  params: z.object({
    taskId: uuidSchema,
  }),
  query: z.object({
    category: z.enum(FILE_CATEGORIES).optional(),
    page: z.coerce.number().int().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
  }),
};

export const initiateTaskFileUploadSchema = {
  params: z.object({
    taskId: uuidSchema,
  }),
  body: z
    .object({
      taskFileId: uuidSchema.optional(),
      title: z.string().trim().min(1).max(250).optional(),
      category: z.enum(FILE_CATEGORIES).optional().default('employee_working'),
      filename: z.string().trim().min(1).max(255),
      mimeType: z.string().trim().min(3).max(150),
      fileSize: z.coerce.number().int().positive(),
    })
    .superRefine((data, ctx) => {
      if (!data.taskFileId && !data.title) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['title'],
          message: 'Title is required when creating a new task file document',
        });
      }
    }),
};

export const confirmTaskFileUploadSchema = {
  params: z.object({
    taskId: uuidSchema,
  }),
  body: z
    .object({
      taskFileId: uuidSchema.optional(),
      title: z.string().trim().min(1).max(250).optional(),
      category: z.enum(FILE_CATEGORIES).optional().default('employee_working'),
      storageKey: z.string().trim().min(10).max(500),
      filename: z.string().trim().min(1).max(255),
      mimeType: z.string().trim().min(3).max(150),
      expectedSha256: z
        .string()
        .trim()
        .regex(/^[a-fA-F0-9]{64}$/, 'expectedSha256 must be a valid 64-char hex digest')
        .optional(),
      changeDescription: z.string().trim().max(2000).optional().nullable(),
      sourceFolderPath: z.string().trim().max(500).optional().nullable(),
      designateAsReference: z.boolean().optional(),
      asyncScan: z.boolean().optional(),
      mentionEmployeeIds: z.array(uuidSchema).max(30).optional().default([]),
    })
    .superRefine((data, ctx) => {
      if (!data.taskFileId && !data.title) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['title'],
          message: 'Title is required when creating a new task file document',
        });
      }
    }),
};

export const designateReferenceSchema = {
  params: z.object({
    taskId: uuidSchema,
    fileId: uuidSchema,
  }),
  body: z.object({
    versionId: uuidSchema,
  }),
};

export const listOrganizationFilesSchema = {
  query: z.object({
    search: z.string().trim().max(150).optional(),
    departmentId: uuidSchema.optional(),
    taskId: uuidSchema.optional(),
    source: z.enum(['all', 'task', 'requirement', 'message']).optional().default('all'),
    limit: z.coerce.number().int().min(1).max(200).optional().default(120),
  }),
};
