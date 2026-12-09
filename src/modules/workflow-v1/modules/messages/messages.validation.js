import { z } from 'zod';

const uuidSchema = z.string().uuid();
const channelTypeSchema = z.enum(['organization', 'department', 'direct']);

export const listMessagesSchema = {
  query: z
    .object({
      channelType: channelTypeSchema,
      recipientEmployeeId: uuidSchema.optional(),
      departmentId: uuidSchema.optional(),
      search: z.string().trim().max(120).optional(),
      page: z.coerce.number().int().min(1).optional(),
      limit: z.coerce.number().int().min(1).max(100).optional(),
    })
    .superRefine((val, ctx) => {
      if (val.channelType === 'direct' && !val.recipientEmployeeId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['recipientEmployeeId'],
          message: 'recipientEmployeeId is required for direct messages',
        });
      }
      if (val.channelType === 'department' && !val.departmentId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['departmentId'],
          message: 'departmentId is required for department channel messages',
        });
      }
    }),
};

export const sendMessageSchema = {
  body: z
    .object({
      channelType: channelTypeSchema,
      recipientEmployeeId: uuidSchema.optional().nullable(),
      departmentId: uuidSchema.optional().nullable(),
      replyToMessageId: uuidSchema.optional().nullable(),
      body: z.string().trim().max(5000).optional().default(''),
      attachmentKey: z.string().trim().min(1).max(500).optional().nullable(),
      attachmentName: z.string().trim().min(1).max(255).optional().nullable(),
      attachmentMime: z.string().trim().min(1).max(120).optional().nullable(),
      expectedSha256: z.string().trim().length(64).optional().nullable(),
    })
    .superRefine((val, ctx) => {
      if (!val.body && !val.attachmentKey) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['body'],
          message: 'Message text or attachment is required',
        });
      }
      if (val.channelType === 'direct' && !val.recipientEmployeeId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['recipientEmployeeId'],
          message: 'recipientEmployeeId is required for direct messages',
        });
      }
      if (val.channelType === 'department' && !val.departmentId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['departmentId'],
          message: 'departmentId is required for department channel messages',
        });
      }
      if (val.attachmentKey && !val.attachmentName) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['attachmentName'],
          message: 'attachmentName is required when attachmentKey is provided',
        });
      }
    }),
};

export const markReadSchema = {
  body: z
    .object({
      channelType: channelTypeSchema,
      recipientEmployeeId: uuidSchema.optional().nullable(),
      departmentId: uuidSchema.optional().nullable(),
    })
    .superRefine((val, ctx) => {
      if (val.channelType === 'direct' && !val.recipientEmployeeId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['recipientEmployeeId'],
          message: 'recipientEmployeeId is required for direct messages',
        });
      }
      if (val.channelType === 'department' && !val.departmentId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['departmentId'],
          message: 'departmentId is required for department channel reads',
        });
      }
    }),
};

export const initiateAttachmentSchema = {
  body: z.object({
    filename: z.string().trim().min(1).max(255),
    mimeType: z.string().trim().min(1).max(120),
    fileSize: z.coerce.number().int().min(1),
  }),
};

export const messageIdParamsSchema = {
  params: z.object({
    messageId: uuidSchema,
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

export const translateMessageSchema = {
  body: z.object({
    text: z.string().trim().min(1).max(5000),
    targetLanguage: z.enum(['ta', 'te', 'hi', 'pa', 'bn', 'mr', 'gu', 'kn', 'ml', 'or', 'as', 'ur', 'en']),
    sourceLanguage: z.string().trim().min(2).max(12).optional().default('auto'),
  }),
};
