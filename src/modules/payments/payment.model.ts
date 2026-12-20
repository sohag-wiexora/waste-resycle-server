import { Schema, model, type Model, type Types } from 'mongoose';
import {
  PAYMENT_GATEWAY_NAME,
  PAYMENT_RECORD_STATUSES,
  type PaymentRecordStatus,
} from '../../common/constants/index.js';
import { baseSchemaOptions } from '../../common/utils/mongo.js';

export interface PaymentGatewayMetadata {
  gatewayStatus?: string;
  validationStatus?: string;
  bankTransactionId?: string;
  storeId?: string;
  gatewayCurrency?: string;
  gatewayAmount?: string;
  riskLevel?: string;
  gatewayPageUrl?: string;
}

export interface PaymentAttrs {
  requestId: Types.ObjectId;
  customerId: Types.ObjectId;
  transactionId: string;
  gatewaySessionId?: string;
  gatewayName: typeof PAYMENT_GATEWAY_NAME;
  /** Integer minor units. */
  amount: number;
  currency: string;
  method?: string;
  status: PaymentRecordStatus;
  gatewayValidationReference?: string;
  paidAt?: Date;
  failureReason?: string;
  idempotencyKey: string;
  gatewayMetadata?: PaymentGatewayMetadata;
  createdAt?: Date;
  updatedAt?: Date;
}

const paymentGatewayMetadataSchema = new Schema<PaymentGatewayMetadata>(
  {
    gatewayStatus: { type: String },
    validationStatus: { type: String },
    bankTransactionId: { type: String },
    storeId: { type: String },
    gatewayCurrency: { type: String },
    gatewayAmount: { type: String },
    riskLevel: { type: String },
    gatewayPageUrl: { type: String },
  },
  { _id: false },
);

const paymentSchema = new Schema<PaymentAttrs>(
  {
    requestId: { type: Schema.Types.ObjectId, ref: 'CollectionRequest', required: true },
    customerId: { type: Schema.Types.ObjectId, required: true },
    transactionId: { type: String, required: true, trim: true },
    gatewaySessionId: { type: String, trim: true },
    gatewayName: { type: String, enum: [PAYMENT_GATEWAY_NAME], default: PAYMENT_GATEWAY_NAME },
    amount: {
      type: Number,
      required: true,
      min: 1,
      max: Number.MAX_SAFE_INTEGER,
      validate: { validator: (v: number) => Number.isSafeInteger(v), message: 'amount must be an integer (minor units)' },
    },
    currency: { type: String, required: true, uppercase: true, minlength: 3, maxlength: 3 },
    method: { type: String, trim: true, maxlength: 60 },
    status: { type: String, enum: PAYMENT_RECORD_STATUSES, default: 'PENDING' },
    gatewayValidationReference: { type: String, trim: true },
    paidAt: { type: Date },
    failureReason: { type: String, trim: true, maxlength: 500 },
    idempotencyKey: { type: String, required: true },
    gatewayMetadata: { type: paymentGatewayMetadataSchema },
  },
  baseSchemaOptions,
);

paymentSchema.index({ transactionId: 1 }, { unique: true, name: 'uniq_payment_transaction_id' });
paymentSchema.index({ idempotencyKey: 1 }, { unique: true, name: 'uniq_payment_idempotency_key' });
paymentSchema.index(
  { gatewaySessionId: 1 },
  { unique: true, partialFilterExpression: { gatewaySessionId: { $type: 'string' } }, name: 'uniq_payment_gateway_session' },
);
// At most one successful (PAID) payment per collection request (database-enforced).
paymentSchema.index(
  { requestId: 1, status: 1 },
  { unique: true, partialFilterExpression: { status: 'PAID' }, name: 'uniq_paid_payment_per_request' },
);
// At most one live PENDING attempt per collection request. Uses a distinct key
// pattern from the PAID index so it is accepted by MongoDB < 5.0 as well.
paymentSchema.index(
  { requestId: 1 },
  { unique: true, partialFilterExpression: { status: 'PENDING' }, name: 'uniq_pending_payment_per_request' },
);
paymentSchema.index({ customerId: 1, createdAt: -1 });
paymentSchema.index({ requestId: 1, createdAt: -1 });

export const PaymentModel: Model<PaymentAttrs> = model<PaymentAttrs>('Payment', paymentSchema);
