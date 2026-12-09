import { z } from 'zod';
import {
  INVITATION_STATUSES,
  MEMBERSHIP_STATUSES,
  ORGANIZATION_ROLES,
  PASSWORD_MESSAGE,
  PASSWORD_REGEX,
} from '../auth/auth.constants.js';

export const listMembersSchema = {
  query: z.object({
    page: z.coerce.number().int().positive().optional(),
    limit: z.coerce.number().int().positive().max(100).optional(),
    role: z.enum(ORGANIZATION_ROLES).optional(),
    status: z.enum(MEMBERSHIP_STATUSES).optional(),
    search: z.string().trim().max(120).optional(),
  }),
};

export const updateMemberSchema = {
  params: z.object({
    memberId: z.string().uuid(),
  }),
  body: z
    .object({
      role: z.enum(ORGANIZATION_ROLES).optional(),
      status: z.enum(['active', 'suspended', 'removed']).optional(),
    })
    .refine((data) => data.role !== undefined || data.status !== undefined, {
      message: 'Role or status must be provided',
    }),
};

export const createInvitationSchema = {
  body: z.object({
    email: z.string().trim().email().max(255),
    role: z.enum(ORGANIZATION_ROLES).default('employee'),
    designation: z.string().trim().max(120).optional().nullable(),
    departmentId: z.string().uuid().optional().nullable(),
    managerId: z.string().uuid().optional().nullable(),
  }),
};

export const listInvitationsSchema = {
  query: z.object({
    page: z.coerce.number().int().positive().optional(),
    limit: z.coerce.number().int().positive().max(100).optional(),
    status: z.enum(INVITATION_STATUSES).optional(),
  }),
};

export const invitationIdParamsSchema = {
  params: z.object({
    invitationId: z.string().uuid(),
  }),
};

export const previewInvitationSchema = {
  query: z.object({
    token: z.string().trim().min(16).max(256),
  }),
};

export const acceptInvitationSchema = {
  body: z.object({
    token: z.string().trim().min(16).max(256),
    name: z.string().trim().min(2).max(150).optional(),
    password: z.string().min(1).max(128).optional(),
    newPassword: z.string().regex(PASSWORD_REGEX, PASSWORD_MESSAGE).optional(),
  }),
};
