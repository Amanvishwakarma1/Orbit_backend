import { z } from 'zod';

const uuidSchema = z.string().uuid();

export const listNotificationsSchema = {
  query: z.object({
    unreadOnly: z
      .union([z.boolean(), z.enum(['true', 'false'])])
      .transform((v) => v === true || v === 'true')
      .optional(),
    page: z.coerce.number().int().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
  }),
};

export const notificationIdParamsSchema = {
  params: z.object({
    notificationId: uuidSchema,
  }),
};

export const updateNotificationPreferencesSchema = {
  body: z.object({
    inAppEnabled: z.boolean().optional(),
    emailEnabled: z.boolean().optional(),
    mutedEventTypes: z.array(z.string().trim().min(1).max(80)).max(50).optional(),
  }),
};
