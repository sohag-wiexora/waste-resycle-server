import { Schema, model, type Model } from 'mongoose';
import { ACTIVE_STATUSES, LIMITS, type ActiveStatus } from '../../common/constants/index.js';
import { baseSchemaOptions } from '../../common/utils/mongo.js';

export interface WasteCategoryAttrs {
  name: string;
  normalizedName: string;
  description: string;
  imageUrl: string;
  imagePublicId: string;
  acceptedWasteExamples: string[];
  /** Price per kg in integer minor units (poisha). */
  pricePerKg: number;
  status: ActiveStatus;
  /** Better Auth user id of the admin who created the category. */
  createdBy: string;
  createdAt?: Date;
  updatedAt?: Date;
}

const wasteCategorySchema = new Schema<WasteCategoryAttrs>(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    normalizedName: { type: String, required: true, unique: true, trim: true },
    description: { type: String, required: true, trim: true, maxlength: 2000 },
    imageUrl: { type: String, required: true, trim: true },
    imagePublicId: { type: String, required: true, trim: true },
    acceptedWasteExamples: {
      type: [String],
      default: [],
      validate: {
        validator: (arr: string[]) => Array.isArray(arr) && arr.length <= 30,
        message: 'acceptedWasteExamples can contain at most 30 items',
      },
    },
    pricePerKg: {
      type: Number,
      required: true,
      min: 1,
      max: LIMITS.MAX_PRICE_PER_KG_MINOR,
      validate: {
        validator: (v: number) => Number.isSafeInteger(v),
        message: 'pricePerKg must be an integer amount in minor units',
      },
    },
    status: { type: String, enum: ACTIVE_STATUSES, default: 'ACTIVE' },
    createdBy: { type: String, required: true },
  },
  baseSchemaOptions,
);

wasteCategorySchema.index({ status: 1, name: 1 });

export const WasteCategoryModel: Model<WasteCategoryAttrs> = model<WasteCategoryAttrs>(
  'WasteCategory',
  wasteCategorySchema,
);
