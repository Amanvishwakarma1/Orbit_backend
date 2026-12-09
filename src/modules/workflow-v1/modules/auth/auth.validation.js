import { z } from 'zod';
import { PASSWORD_MESSAGE, PASSWORD_REGEX } from './auth.constants.js';

const passwordSchema = z.string().regex(PASSWORD_REGEX, PASSWORD_MESSAGE);

export const registerOrganizationSchema = {
  body: z.object({
    organizationName: z.string().trim().min(2).max(150),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug must contain lowercase letters, numbers, and hyphens')
      .min(2)
      .max(100)
      .optional(),
    organizationEmail: z.string().trim().email().max(255),
    phone: z.string().trim().max(40).optional().nullable(),
    address: z.string().trim().max(500).optional().nullable(),
    ownerName: z.string().trim().min(2).max(150),
    ownerEmail: z.string().trim().email().max(255),
    password: passwordSchema,
  }),
};

export const loginSchema = {
  body: z.object({
    email: z.string().trim().email().max(255),
    password: z.string().min(1).max(128),
    organizationId: z.string().uuid().optional(),
  }),
};

export const verifyEmailSchema = {
  body: z.object({
    token: z.string().trim().min(16).max(256),
  }),
};

export const resendVerificationSchema = {
  body: z.object({
    email: z.string().trim().email().max(255),
  }),
};

export const forgotPasswordSchema = {
  body: z.object({
    email: z.string().trim().email().max(255),
  }),
};

export const resetPasswordSchema = {
  body: z.object({
    token: z.string().trim().min(16).max(256),
    newPassword: passwordSchema,
  }),
};

export const switchOrganizationSchema = {
  body: z.object({
    organizationId: z.string().uuid(),
  }),
};

export const sessionIdParamsSchema = {
  params: z.object({
    sessionId: z.string().uuid(),
  }),
};
