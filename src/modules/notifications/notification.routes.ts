import { Router } from 'express';
import { authenticate, requireActiveUser, requirePasswordChanged } from '../../auth/middleware.js';
import { validate } from '../../common/middleware/validate.js';
import {
  listNotificationsController,
  markAllNotificationsReadController,
  markNotificationReadController,
} from './notification.controller.js';
import { listNotificationsQuerySchema, notificationIdParamsSchema } from './notification.validation.js';

export const notificationRouter = Router();

notificationRouter.use(authenticate, requireActiveUser, requirePasswordChanged);

notificationRouter.get('/', validate({ query: listNotificationsQuerySchema }), listNotificationsController);
notificationRouter.patch('/read-all', markAllNotificationsReadController);
notificationRouter.patch(
  '/:id/read',
  validate({ params: notificationIdParamsSchema }),
  markNotificationReadController,
);
