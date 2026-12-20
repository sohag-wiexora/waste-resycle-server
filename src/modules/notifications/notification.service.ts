import type { ClientSession } from 'mongoose';
import type { NotificationType } from '../../common/constants/index.js';
import { notFound } from '../../common/errors/AppError.js';
import { isValidObjectIdString, toObjectId } from '../../common/utils/mongo.js';
import { buildPaginationMeta, paginated, type PaginationMeta } from '../../common/utils/response.js';
import { NotificationModel } from './notification.model.js';
import type { ListNotificationsQuery } from './notification.validation.js';

export interface NotificationPayload {
  type: NotificationType;
  title: string;
  message: string;
  requestId?: string | null;
}

function buildNotificationDoc(recipientId: string, payload: NotificationPayload) {
  return {
    recipientId: toObjectId(recipientId),
    type: payload.type,
    title: payload.title,
    message: payload.message,
    requestId: payload.requestId && isValidObjectIdString(payload.requestId) ? toObjectId(payload.requestId) : null,
    readAt: null,
  };
}

/** Creates one notification. Pass a transaction session when part of a workflow transition. */
export async function createNotification(
  recipientId: string,
  payload: NotificationPayload,
  session?: ClientSession,
): Promise<void> {
  if (!isValidObjectIdString(recipientId)) return;
  const doc = buildNotificationDoc(recipientId, payload);
  if (session) {
    await NotificationModel.create([doc], { session });
  } else {
    await NotificationModel.create(doc);
  }
}

/** Creates notifications for many recipients (deduplicated), optionally inside a transaction. */
export async function notifyRecipients(
  recipientIds: Array<string | null | undefined>,
  payload: NotificationPayload,
  session?: ClientSession,
): Promise<void> {
  const unique = Array.from(new Set(recipientIds.filter((id): id is string => typeof id === 'string' && isValidObjectIdString(id))));
  if (unique.length === 0) return;
  const docs = unique.map((id) => buildNotificationDoc(id, payload));
  if (session) {
    await NotificationModel.create(docs, { session });
  } else {
    await NotificationModel.create(docs);
  }
}

/** Notifications are always scoped to the authenticated user (recipientId = req.user.id). */
export async function listNotifications(
  userId: string,
  query: ListNotificationsQuery,
): Promise<{ items: unknown[]; meta: PaginationMeta }> {
  const filter: Record<string, unknown> = { recipientId: toObjectId(userId) };
  if (query.unreadOnly === true) filter.readAt = null;
  if (query.type) filter.type = query.type;

  const skip = (query.page - 1) * query.limit;
  const [docs, total] = await Promise.all([
    NotificationModel.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(query.limit),
    NotificationModel.countDocuments(filter),
  ]);
  return paginated(
    docs.map((d) => d.toJSON()),
    buildPaginationMeta(query.page, query.limit, total),
  );
}

export async function markNotificationRead(userId: string, notificationId: string): Promise<unknown> {
  const doc = await NotificationModel.findOne({ _id: toObjectId(notificationId), recipientId: toObjectId(userId) });
  if (!doc) throw notFound('Notification not found');
  if (!doc.readAt) {
    doc.readAt = new Date();
    await doc.save();
  }
  return doc.toJSON();
}

export async function markAllNotificationsRead(userId: string): Promise<{ updated: number }> {
  const res = await NotificationModel.updateMany(
    { recipientId: toObjectId(userId), readAt: null },
    { $set: { readAt: new Date() } },
  );
  return { updated: res.modifiedCount };
}
