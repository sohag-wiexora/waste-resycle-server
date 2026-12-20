import { Schema, model, type Model, type Types } from 'mongoose';
import { UPLOAD_PURPOSES, type UploadPurpose } from '../../common/constants/index.js';
import { baseSchemaOptions } from '../../common/utils/mongo.js';

/**
 * Internal registry of files uploaded through the verified upload endpoints.
 * Business records reference these assets to prove ownership and purpose
 * (prevents attaching arbitrary external URLs).
 */
export interface UploadAssetAttrs {
  ownerId: Types.ObjectId;
  purpose: UploadPurpose;
  url: string;
  publicId: string;
  mimeType: string;
  bytes: number;
  originalName?: string;
  requestId?: Types.ObjectId | null;
  consumedAt?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
}

const uploadAssetSchema = new Schema<UploadAssetAttrs>(
  {
    ownerId: { type: Schema.Types.ObjectId, required: true },
    purpose: { type: String, enum: UPLOAD_PURPOSES, required: true },
    url: { type: String, required: true },
    publicId: { type: String, required: true },
    mimeType: { type: String, required: true },
    bytes: { type: Number, required: true, min: 1 },
    originalName: { type: String, trim: true, maxlength: 255 },
    requestId: { type: Schema.Types.ObjectId, default: null },
    consumedAt: { type: Date, default: null },
  },
  baseSchemaOptions,
);

uploadAssetSchema.index({ publicId: 1 }, { unique: true });
uploadAssetSchema.index({ ownerId: 1, purpose: 1 });
uploadAssetSchema.index({ requestId: 1 });

export const UploadAssetModel: Model<UploadAssetAttrs> = model<UploadAssetAttrs>(
  'UploadAsset',
  uploadAssetSchema,
);
