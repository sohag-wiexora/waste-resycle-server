import { Schema, model, type Model, type Types } from 'mongoose';
import {
  LIMITS,
  RECYCLING_PROCESSING_STATUSES,
  type RecyclingProcessingStatus,
} from '../../common/constants/index.js';
import { baseSchemaOptions } from '../../common/utils/mongo.js';

export interface RecyclingRecordAttrs {
  requestId: Types.ObjectId;
  categoryId: Types.ObjectId;
  operatorId: Types.ObjectId;
  /** Integer grams — equals the collected actualWeight of the request item. */
  actualWeight: number;
  /** Integer grams. */
  recyclableWeight: number;
  /** Integer grams. */
  nonRecyclableWeight: number;
  recyclingCenterId?: Types.ObjectId | null;
  processingNotes?: string;
  processingStatus: RecyclingProcessingStatus;
  processedAt?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
}

const recyclingRecordSchema = new Schema<RecyclingRecordAttrs>(
  {
    requestId: { type: Schema.Types.ObjectId, ref: 'CollectionRequest', required: true },
    categoryId: { type: Schema.Types.ObjectId, ref: 'WasteCategory', required: true },
    operatorId: { type: Schema.Types.ObjectId, required: true },
    actualWeight: {
      type: Number,
      required: true,
      min: 1,
      max: LIMITS.MAX_WEIGHT_GRAMS_PER_ITEM,
      validate: { validator: (v: number) => Number.isSafeInteger(v), message: 'actualWeight must be an integer (grams)' },
    },
    recyclableWeight: {
      type: Number,
      required: true,
      min: 0,
      max: LIMITS.MAX_WEIGHT_GRAMS_PER_ITEM,
      validate: { validator: (v: number) => Number.isSafeInteger(v), message: 'recyclableWeight must be an integer (grams)' },
    },
    nonRecyclableWeight: {
      type: Number,
      required: true,
      min: 0,
      max: LIMITS.MAX_WEIGHT_GRAMS_PER_ITEM,
      validate: { validator: (v: number) => Number.isSafeInteger(v), message: 'nonRecyclableWeight must be an integer (grams)' },
    },
    recyclingCenterId: { type: Schema.Types.ObjectId, ref: 'RecyclingCenter', default: null },
    processingNotes: { type: String, trim: true, maxlength: 1000 },
    processingStatus: { type: String, enum: RECYCLING_PROCESSING_STATUSES, default: 'PENDING' },
    processedAt: { type: Date, default: null },
  },
  baseSchemaOptions,
);

// Exact integer reconciliation: recyclable + non-recyclable must equal actual weight.
recyclingRecordSchema.pre('validate', function () {
  if (
    Number.isSafeInteger(this.recyclableWeight) &&
    Number.isSafeInteger(this.nonRecyclableWeight) &&
    Number.isSafeInteger(this.actualWeight) &&
    this.recyclableWeight + this.nonRecyclableWeight !== this.actualWeight
  ) {
    this.invalidate(
      'nonRecyclableWeight',
      'recyclableWeight + nonRecyclableWeight must equal actualWeight',
      this.nonRecyclableWeight,
    );
  }
});

recyclingRecordSchema.index({ requestId: 1, categoryId: 1 }, { unique: true, name: 'uniq_recycling_request_category' });
recyclingRecordSchema.index({ operatorId: 1 });
recyclingRecordSchema.index({ recyclingCenterId: 1 });
recyclingRecordSchema.index({ processingStatus: 1 });

export const RecyclingRecordModel: Model<RecyclingRecordAttrs> = model<RecyclingRecordAttrs>(
  'RecyclingRecord',
  recyclingRecordSchema,
);
