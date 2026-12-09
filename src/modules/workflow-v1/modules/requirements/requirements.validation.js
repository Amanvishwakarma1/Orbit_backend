import { z } from 'zod';
import {
  REQUIREMENT_PRIORITIES,
  REQUIREMENT_REQUEST_TYPES,
  REQUIREMENT_RESPONSE_TYPES,
  REQUIREMENT_STATUSES,
} from './requirements.constants.js';

export const requirementIdParamsSchema = {
  params: z.object({
    requirementId: z.string().uuid(),
  }),
};

export const requirementAttachmentParamsSchema = {
  params: z.object({
    requirementId: z.string().uuid(),
    attachmentId: z.string().uuid(),
  }),
};

export const listRequirementsSchema = {
  query: z.object({
    page: z.coerce.number().int().positive().optional(),
    limit: z.coerce.number().int().positive().max(100).optional(),
    taskId: z.string().uuid().optional(),
    scope: z.enum(['assigned_to_me', 'raised_by_me', 'all']).optional(),
    status: z.enum(REQUIREMENT_STATUSES).optional(),
    priority: z.enum(REQUIREMENT_PRIORITIES).optional(),
    requestType: z.enum(REQUIREMENT_REQUEST_TYPES).optional(),
    overdue: z.enum(['true', 'false']).optional(),
  }),
};

export const createRequirementSchema = {
  params: z.object({
    taskId: z.string().uuid().optional(),
  }),
  body: z.object({
    taskId: z.string().uuid().optional().nullable(),
    title: z.string().trim().min(2).max(250),
    description: z.string().trim().max(4000).optional().nullable(),
    requestType: z.enum(REQUIREMENT_REQUEST_TYPES).default('employee'),
    targetDepartmentId: z.string().uuid().optional().nullable(),
    recipientEmployeeIds: z.array(z.string().uuid()).optional(),
    primaryRecipientId: z.string().uuid().optional().nullable(),
    priority: z.enum(REQUIREMENT_PRIORITIES).optional(),
    isBlocking: z.boolean().optional(),
    responseDueAt: z.string().datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).optional().nullable(),
  }),
};

export const respondRequirementSchema = {
  params: z.object({
    requirementId: z.string().uuid(),
  }),
  body: z.object({
    responseType: z.enum(REQUIREMENT_RESPONSE_TYPES),
    message: z.string().trim().min(1).max(4000),
    mentionEmployeeIds: z.array(z.string().uuid()).max(30).optional().default([]),
    transferToEmployeeId: z.string().uuid().optional().nullable(),
    sendToChat: z.boolean().optional().default(false),
  }),
};

export const fulfilRequirementSchema = {
  params: z.object({
    requirementId: z.string().uuid(),
  }),
  body: z
    .object({
      message: z.string().trim().max(4000).optional().nullable(),
      mentionEmployeeIds: z.array(z.string().uuid()).max(30).optional().default([]),
    })
    .optional()
    .default({}),
};

export const cancelRequirementSchema = {
  params: z.object({
    requirementId: z.string().uuid(),
  }),
  body: z
    .object({
      reason: z.string().trim().max(2000).optional().nullable(),
    })
    .optional()
    .default({}),
};

export const initiateAttachmentUploadSchema = {
  params: z.object({
    requirementId: z.string().uuid(),
  }),
  body: z.object({
    filename: z.string().trim().min(1).max(255),
    mimeType: z.string().trim().min(3).max(150),
    fileSize: z.coerce.number().int().positive(),
  }),
};

export const confirmAttachmentUploadSchema = {
  params: z.object({
    requirementId: z.string().uuid(),
  }),
  body: z.object({
    storageKey: z.string().trim().min(5).max(500),
    filename: z.string().trim().min(1).max(255),
    mimeType: z.string().trim().min(3).max(150),
    expectedSha256: z.string().trim().length(64).optional(),
  }),
};
