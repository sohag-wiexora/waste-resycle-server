import { Schema, model, type Model, type Types } from 'mongoose';
import { NOTIFICATION_TYPES, type NotificationType } from '../../common/constants/index.js';
import { baseSchemaOptions } from '../../common/utils/mongo.js';

export interface NotificationAttrs {
  recipientId: Types.ObjectId;
  type: NotificationType;
  title: string;
  message: string;
  requestId?: Types.ObjectId | null;
  readAt?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
}

const notificationSchema = new Schema<NotificationAttrs>(
  {
    recipientId: { type: Schema.Types.ObjectId, required: true },
    type: { type: String, enum: NOTIFICATION_TYPES, required: true },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    message: { type: String, required: true, trim: true, maxlength: 1000 },
    requestId: { type: Schema.Types.ObjectId, ref: 'CollectionRequest', default: null },
    readAt: { type: Date, default: null },
  },
  baseSchemaOptions,
);

// NOTE: Keep distinct key patterns for the partial unread index (MongoDB < 5.0
// rejects two indexes sharing the same key pattern with different options).
notificationSchema.index({ recipientId: 1, createdAt: -1 });
notificationSchema.index(
  { recipientId: 1, readAt: 1, createdAt: -1 },
  { partialFilterExpression: { readAt: null }, name: 'unread_notifications_by_recipient' },
);

export const NotificationModel: Model<NotificationAttrs> = model<NotificationAttrs>(
  'Notification',
  notificationSchema,
);
