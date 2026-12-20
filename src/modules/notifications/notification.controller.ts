import type { Request, Response } from 'express';
import { sendSuccess } from '../../common/utils/response.js';
import {
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from './notification.service.js';
import type { ListNotificationsQuery } from './notification.validation.js';

export async function listNotificationsController(req: Request, res: Response): Promise<void> {
  const query = req.validated?.query as ListNotificationsQuery;
  const result = await listNotifications(req.user!.id, query);
  sendSuccess(res, result, 'Notifications retrieved successfully');
}

export async function markNotificationReadController(req: Request, res: Response): Promise<void> {
  const { id } = req.validated?.params as { id: string };
  const notification = await markNotificationRead(req.user!.id, id);
  sendSuccess(res, { notification }, 'Notification marked as read');
}

export async function markAllNotificationsReadController(req: Request, res: Response): Promise<void> {
  const result = await markAllNotificationsRead(req.user!.id);
  sendSuccess(res, result, 'All notifications marked as read');
}
