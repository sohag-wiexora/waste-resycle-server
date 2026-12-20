import { z } from 'zod';
import { NOTIFICATION_TYPES } from '../../common/constants/index.js';
import { objectIdSchema, paginationFields } from '../../common/validators/common.js';

export const notificationIdParamsSchema = z.strictObject({
  id: objectIdSchema,
});

export const listNotificationsQuerySchema = z.strictObject({
  ...paginationFields,
  unreadOnly: z
    .preprocess((v) => {
      if (v === undefined) return undefined;
      if (v === true || v === 'true' || v === '1') return true;
      if (v === false || v === 'false' || v === '0') return false;
      return v;
    }, z.boolean().optional()),
  type: z.enum(NOTIFICATION_TYPES).optional(),
});

export type ListNotificationsQuery = z.infer<typeof listNotificationsQuerySchema>;
