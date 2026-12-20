import { Schema, model, type Model } from 'mongoose';
import { ACTIVE_STATUSES, type ActiveStatus } from '../../common/constants/index.js';
import { baseSchemaOptions } from '../../common/utils/mongo.js';

export interface RecyclingCenterAttrs {
  name: string;
  normalizedName: string;
  location: string;
  description?: string;
  status: ActiveStatus;
  /** True for seeded/configured sample data — never presented as a verified business partner. */
  isDemoData: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

const recyclingCenterSchema = new Schema<RecyclingCenterAttrs>(
  {
    name: { type: String, required: true, trim: true, maxlength: 160 },
    normalizedName: { type: String, required: true, trim: true },
    location: { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, trim: true, maxlength: 1000 },
    status: { type: String, enum: ACTIVE_STATUSES, default: 'ACTIVE' },
    isDemoData: { type: Boolean, default: true },
  },
  baseSchemaOptions,
);

recyclingCenterSchema.index({ normalizedName: 1 }, { unique: true });
recyclingCenterSchema.index({ status: 1, name: 1 });

export const RecyclingCenterModel: Model<RecyclingCenterAttrs> = model<RecyclingCenterAttrs>(
  'RecyclingCenter',
  recyclingCenterSchema,
);
