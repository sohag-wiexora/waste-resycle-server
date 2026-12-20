import { Schema, model, type Model } from 'mongoose';
import { ACTIVE_STATUSES, type ActiveStatus } from '../../common/constants/index.js';
import { baseSchemaOptions } from '../../common/utils/mongo.js';

export interface ServiceAreaAttrs {
  areaName: string;
  normalizedName: string;
  cityOrDistrict: string;
  description: string;
  status: ActiveStatus;
  createdAt?: Date;
  updatedAt?: Date;
}

const serviceAreaSchema = new Schema<ServiceAreaAttrs>(
  {
    areaName: { type: String, required: true, trim: true, maxlength: 120 },
    normalizedName: { type: String, required: true, trim: true },
    cityOrDistrict: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, required: true, trim: true, maxlength: 2000 },
    status: { type: String, enum: ACTIVE_STATUSES, default: 'ACTIVE' },
  },
  baseSchemaOptions,
);

serviceAreaSchema.index({ normalizedName: 1, cityOrDistrict: 1 }, { unique: true });
serviceAreaSchema.index({ status: 1, areaName: 1 });

export const ServiceAreaModel: Model<ServiceAreaAttrs> = model<ServiceAreaAttrs>(
  'ServiceArea',
  serviceAreaSchema,
);
