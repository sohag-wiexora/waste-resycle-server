import { Schema, model, type Model, type Types } from 'mongoose';
import {
  LIMITS,
  PAYMENT_STATUSES,
  REQUEST_STATUSES,
  TIME_SLOTS,
  type PaymentStatus,
  type RequestStatus,
  type TimeSlot,
} from '../../common/constants/index.js';
import { baseSchemaOptions } from '../../common/utils/mongo.js';

export interface RequestItem {
  categoryId: Types.ObjectId;
  categoryNameSnapshot: string;
  /** Integer grams. */
  estimatedWeight: number;
  /** Integer grams — set when collection is recorded. */
  actualWeight?: number;
  /** Integer minor units (poisha) per kg — snapshot of category price at request time. */
  savedUnitPrice: number;
  description?: string;
  wasteImageUrl?: string;
  imagePublicId?: string;
}

export interface RequestPickup {
  address: string;
  areaId: Types.ObjectId;
  city: string;
  /** Stored as UTC midnight of the selected calendar date. */
  preferredDate: Date;
  preferredTimeSlot: TimeSlot;
  instructions?: string;
  confirmedDate?: Date;
  confirmedTimeSlot?: TimeSlot;
}

export interface RequestTimelineEntry {
  status: RequestStatus;
  at: Date;
  actorId?: string;
  actorRole?: string;
  note?: string;
}

export interface CollectionRequestAttrs {
  requestNumber: string;
  customerId: Types.ObjectId;
  assignedOperatorId?: Types.ObjectId | null;
  items: RequestItem[];
  pickup: RequestPickup;
  /** Integer minor units. */
  estimatedFee: number;
  /** Integer minor units — computed from actual weights x saved unit prices. */
  finalFee?: number;
  status: RequestStatus;
  paymentStatus: PaymentStatus;
  rejectionReason?: string;
  collectionNotes?: string;
  collectionProofUrl?: string;
  collectionProofPublicId?: string;
  collectionDate?: Date;
  timeline: RequestTimelineEntry[];
  createdAt?: Date;
  updatedAt?: Date;
}

const requestItemSchema = new Schema<RequestItem>(
  {
    categoryId: { type: Schema.Types.ObjectId, ref: 'WasteCategory', required: true },
    categoryNameSnapshot: { type: String, required: true },
    estimatedWeight: {
      type: Number,
      required: true,
      min: 1,
      max: LIMITS.MAX_WEIGHT_GRAMS_PER_ITEM,
      validate: { validator: (v: number) => Number.isSafeInteger(v), message: 'estimatedWeight must be an integer (grams)' },
    },
    actualWeight: {
      type: Number,
      min: 1,
      max: LIMITS.MAX_WEIGHT_GRAMS_PER_ITEM,
      validate: { validator: (v: number) => Number.isSafeInteger(v), message: 'actualWeight must be an integer (grams)' },
    },
    savedUnitPrice: {
      type: Number,
      required: true,
      min: 1,
      max: LIMITS.MAX_PRICE_PER_KG_MINOR,
      validate: { validator: (v: number) => Number.isSafeInteger(v), message: 'savedUnitPrice must be an integer (minor units)' },
    },
    description: { type: String, trim: true, maxlength: 500 },
    wasteImageUrl: { type: String, trim: true },
    imagePublicId: { type: String, trim: true },
  },
  { _id: false },
);

const pickupSchema = new Schema<RequestPickup>(
  {
    address: { type: String, required: true, trim: true, maxlength: 500 },
    areaId: { type: Schema.Types.ObjectId, ref: 'ServiceArea', required: true },
    city: { type: String, required: true, trim: true, maxlength: 120 },
    preferredDate: { type: Date, required: true },
    preferredTimeSlot: { type: String, enum: TIME_SLOTS, required: true },
    instructions: { type: String, trim: true, maxlength: 1000 },
    confirmedDate: { type: Date },
    confirmedTimeSlot: { type: String, enum: TIME_SLOTS },
  },
  { _id: false },
);

const timelineEntrySchema = new Schema<RequestTimelineEntry>(
  {
    status: { type: String, enum: REQUEST_STATUSES, required: true },
    at: { type: Date, required: true },
    actorId: { type: String },
    actorRole: { type: String },
    note: { type: String, maxlength: 500 },
  },
  { _id: false },
);

const collectionRequestSchema = new Schema<CollectionRequestAttrs>(
  {
    requestNumber: { type: String, required: true, unique: true, trim: true },
    customerId: { type: Schema.Types.ObjectId, required: true },
    assignedOperatorId: { type: Schema.Types.ObjectId, default: null },
    items: {
      type: [requestItemSchema],
      required: true,
      validate: {
        validator: (items: RequestItem[]) => Array.isArray(items) && items.length >= 1 && items.length <= LIMITS.MAX_REQUEST_ITEMS,
        message: `A request must contain between 1 and ${LIMITS.MAX_REQUEST_ITEMS} items`,
      },
    },
    pickup: { type: pickupSchema, required: true },
    estimatedFee: {
      type: Number,
      required: true,
      min: 1,
      max: Number.MAX_SAFE_INTEGER,
      validate: { validator: (v: number) => Number.isSafeInteger(v), message: 'estimatedFee must be an integer (minor units)' },
    },
    finalFee: {
      type: Number,
      min: 1,
      max: Number.MAX_SAFE_INTEGER,
      validate: { validator: (v: number) => Number.isSafeInteger(v), message: 'finalFee must be an integer (minor units)' },
    },
    status: { type: String, enum: REQUEST_STATUSES, default: 'REQUESTED' },
    paymentStatus: { type: String, enum: PAYMENT_STATUSES, default: 'UNPAID' },
    rejectionReason: { type: String, trim: true, maxlength: 500 },
    collectionNotes: { type: String, trim: true, maxlength: 1000 },
    collectionProofUrl: { type: String, trim: true },
    collectionProofPublicId: { type: String, trim: true },
    collectionDate: { type: Date },
    timeline: { type: [timelineEntrySchema], default: [] },
  },
  baseSchemaOptions,
);

collectionRequestSchema.index({ customerId: 1, createdAt: -1 });
collectionRequestSchema.index({ assignedOperatorId: 1, status: 1, createdAt: -1 });
collectionRequestSchema.index({ status: 1, createdAt: -1 });
collectionRequestSchema.index({ paymentStatus: 1 });
collectionRequestSchema.index({ 'pickup.areaId': 1 });
collectionRequestSchema.index({ 'items.categoryId': 1 });
collectionRequestSchema.index({ collectionDate: 1 });
collectionRequestSchema.index({ assignedOperatorId: 1, status: 1 });

export const CollectionRequestModel: Model<CollectionRequestAttrs> = model<CollectionRequestAttrs>(
  'CollectionRequest',
  collectionRequestSchema,
);
