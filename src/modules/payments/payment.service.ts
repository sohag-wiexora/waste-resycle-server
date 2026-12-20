import { randomBytes, randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { AppError, conflict, invalidTransition, notFound, serviceUnavailable, validationError } from '../../common/errors/AppError.js';
import { addDaysToDateOnly, dateOnlyToUtcDate } from '../../common/utils/dates.js';
import { decimalStringToMinorUnits, minorUnitsToDecimalString } from '../../common/utils/money.js';
import { escapeRegex, isDuplicateKeyError, toObjectId } from '../../common/utils/mongo.js';
import { buildPaginationMeta, paginated, type PaginationMeta } from '../../common/utils/response.js';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { findAuthUserById } from '../../auth/user.repository.js';
import { createNotification } from '../notifications/notification.service.js';
import { CollectionRequestModel } from '../requests/collection-request.model.js';
import { transitionRequest } from '../requests/request-transition.service.js';
import { PaymentModel, type PaymentAttrs } from './payment.model.js';
import { sslcommerzClient } from './sslcommerz.client.js';
import type { CustomerListPaymentsQuery } from './payment.validation.js';

export type PaymentDoc = InstanceType<typeof PaymentModel>;

function generateTransactionId(): string {
  return `LW${Date.now().toString(36).toUpperCase()}${randomBytes(4).toString('hex').toUpperCase()}`;
}

function paymentObj(payment: PaymentDoc): any {
  return payment.toJSON();
}

export function serializePayment(payment: PaymentDoc, requestNumber?: string | null): any {
  const p = paymentObj(payment);
  return {
    id: p.id,
    requestId: String(p.requestId),
    ...(requestNumber !== undefined ? { requestNumber } : {}),
    transactionId: p.transactionId,
    gatewayName: p.gatewayName,
    amount: p.amount,
    currency: p.currency,
    method: p.method ?? null,
    status: p.status,
    paidAt: p.paidAt ?? null,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}

export function serializePaymentDetail(payment: PaymentDoc, request: any): any {
  const p = paymentObj(payment);
  return {
    ...serializePayment(payment, request?.requestNumber ?? null),
    gatewayValidationReference: p.gatewayValidationReference ?? null,
    failureReason: p.failureReason ?? null,
    gatewayPageUrl: p.gatewayMetadata?.gatewayPageUrl ?? null,
    request: request
      ? {
          id: request._id.toString(),
          requestNumber: request.requestNumber,
          status: request.status,
          paymentStatus: request.paymentStatus,
          finalFee: request.finalFee ?? null,
        }
      : null,
  };
}

async function expireStalePendingPayment(requestId: mongoose.Types.ObjectId): Promise<void> {
  const cutoff = new Date(Date.now() - env.PAYMENT_SESSION_TTL_MINUTES * 60_000);
  const stale = await PaymentModel.findOneAndUpdate(
    { requestId, status: 'PENDING', createdAt: { $lt: cutoff } },
    { $set: { status: 'FAILED', failureReason: 'Payment session expired' } },
    { returnDocument: 'after' },
  );
  if (stale) {
    await CollectionRequestModel.updateOne(
      { _id: requestId, status: 'AWAITING_PAYMENT', paymentStatus: 'PENDING' },
      { $set: { paymentStatus: 'FAILED' } },
    );
    logger.info(
      { paymentId: stale._id.toString(), requestId: requestId.toString(), transactionId: stale.transactionId },
      'Expired stale pending payment session',
    );
  }
}

/** Marks a PENDING payment attempt FAILED and moves request paymentStatus PENDING -> FAILED. */
async function markPaymentFailed(paymentObjectId: mongoose.Types.ObjectId, reason: string): Promise<boolean> {
  const payment = await PaymentModel.findById(paymentObjectId);
  if (!payment || payment.status === 'PAID') return false;
  const updated = await PaymentModel.findOneAndUpdate(
    { _id: payment._id, status: 'PENDING' },
    { $set: { status: 'FAILED', failureReason: reason.slice(0, 500) } },
    { returnDocument: 'after' },
  );
  if (!updated) return false;
  await CollectionRequestModel.updateOne(
    { _id: payment.requestId, status: 'AWAITING_PAYMENT', paymentStatus: 'PENDING' },
    { $set: { paymentStatus: 'FAILED' } },
  );
  return true;
}

export interface CreatePaymentSessionResult {
  payment: any;
  gatewayPageUrl: string | null;
  reused: boolean;
}

/**
 * Creates a payment attempt for an owned request in AWAITING_PAYMENT and starts
 * an SSLCommerz session. The amount always comes from the stored final fee.
 */
export async function createPaymentSession(
  requestId: string,
  customerId: string,
  idempotencyKeyInput?: string,
): Promise<CreatePaymentSessionResult> {
  const request = await CollectionRequestModel.findById(requestId);
  if (!request || String(request.customerId) !== customerId) {
    throw notFound('Collection request not found');
  }
  if (request.status === 'PAID' || request.status === 'COMPLETED' || request.paymentStatus === 'PAID') {
    throw conflict('This collection request has already been paid');
  }
  if (request.status !== 'AWAITING_PAYMENT') {
    throw invalidTransition('Payment can only be initiated when the request is awaiting payment', [
      { currentStatus: request.status, requiredStatus: 'AWAITING_PAYMENT' },
    ]);
  }
  const finalFee = request.finalFee;
  if (typeof finalFee !== 'number' || finalFee < 1) {
    throw conflict('Final fee has not been calculated for this request');
  }

  await expireStalePendingPayment(request._id as mongoose.Types.ObjectId);

  const clientKey = idempotencyKeyInput?.trim();
  if (clientKey) {
    const existing = await PaymentModel.findOne({ idempotencyKey: clientKey });
    if (existing) {
      if (String(existing.requestId) !== request._id.toString() || String(existing.customerId) !== customerId) {
        throw conflict('Idempotency key has already been used');
      }
      if (existing.status === 'PAID') throw conflict('This collection request has already been paid');
      if (existing.status === 'FAILED') {
        throw conflict('This idempotency key was used for a failed or expired payment. Use a new idempotency key.');
      }
      return {
        payment: serializePayment(existing, request.requestNumber),
        gatewayPageUrl: existing.gatewayMetadata?.gatewayPageUrl ?? null,
        reused: true,
      };
    }
  }

  const pending = await PaymentModel.findOne({ requestId: request._id, status: 'PENDING' });
  if (pending) {
    throw new AppError(
      409,
      'PAYMENT_PENDING',
      'A payment session is already in progress for this request',
      [
        {
          paymentId: pending._id.toString(),
          transactionId: pending.transactionId,
          gatewayPageUrl: pending.gatewayMetadata?.gatewayPageUrl ?? null,
        },
      ],
    );
  }

  if (!sslcommerzClient.isConfigured()) {
    throw serviceUnavailable('Payment gateway is not configured on the server');
  }

  const customer = await findAuthUserById(customerId);
  const idempotencyKey = clientKey || `auto_${randomUUID()}`;
  const transactionId = generateTransactionId();
  const amount = finalFee;
  const currency = env.SSLCOMMERZ_CURRENCY;

  const session = await mongoose.startSession();
  let createdPayment: PaymentDoc | null = null;
  try {
    await session.withTransaction(async () => {
      const docs = await PaymentModel.create(
        [
          {
            requestId: request._id,
            customerId: toObjectId(customerId),
            transactionId,
            gatewayName: 'SSLCOMMERZ',
            amount,
            currency,
            status: 'PENDING',
            idempotencyKey,
            gatewayMetadata: { gatewayStatus: 'INITIATED' },
          },
        ],
        { session },
      );
      createdPayment = docs[0] as unknown as PaymentDoc;
      const res = await CollectionRequestModel.updateOne(
        {
          _id: request._id,
          status: 'AWAITING_PAYMENT',
          paymentStatus: { $in: ['UNPAID', 'FAILED', 'PENDING'] },
        },
        { $set: { paymentStatus: 'PENDING', updatedAt: new Date() } },
        { session },
      );
      if (res.matchedCount === 0) {
        throw conflict('Payment status changed. Please refresh the request and try again.');
      }
    });
  } catch (err) {
    if (isDuplicateKeyError(err)) {
      throw new AppError(409, 'PAYMENT_PENDING', 'A payment session is already in progress for this request');
    }
    throw err;
  } finally {
    await session.endSession();
  }

  const paymentDoc = createdPayment as PaymentDoc | null;
  if (!paymentDoc) throw new Error('Payment session transaction did not return a payment');

  let initResult: { gatewayPageUrl: string; sessionKey?: string };
  try {
    initResult = await sslcommerzClient.initSession({
      transactionId,
      amount: minorUnitsToDecimalString(amount),
      currency,
      successUrl: `${env.BACKEND_URL}/api/payments/sslcommerz/success`,
      failUrl: `${env.BACKEND_URL}/api/payments/sslcommerz/fail`,
      cancelUrl: `${env.BACKEND_URL}/api/payments/sslcommerz/cancel`,
      ipnUrl: `${env.BACKEND_URL}/api/payments/sslcommerz/ipn`,
      customerName: customer?.name || 'LOOPWISE Customer',
      customerEmail: customer?.email || 'customer@loopwise.local',
      customerPhone: customer?.phone || '01700000000',
      address: request.pickup.address,
      city: request.pickup.city,
      productName: `Waste collection ${request.requestNumber}`,
    });
  } catch (err) {
    logger.error(
      {
        transactionId,
        requestId: request._id.toString(),
        amount,
        currency,
        reason: err instanceof Error ? err.message : 'unknown error',
      },
      'SSLCommerz session initiation failed',
    );
    await markPaymentFailed(paymentDoc._id as mongoose.Types.ObjectId, 'Payment gateway session initiation failed');
    throw new AppError(502, 'PAYMENT_GATEWAY_ERROR', 'Unable to initiate payment with the gateway. Please try again.');
  }

  const set: Record<string, unknown> = {
    'gatewayMetadata.gatewayPageUrl': initResult.gatewayPageUrl,
    'gatewayMetadata.gatewayStatus': 'SESSION_CREATED',
  };
  if (initResult.sessionKey) set.gatewaySessionId = initResult.sessionKey;
  const updated = await PaymentModel.findByIdAndUpdate(paymentDoc._id, { $set: set }, { returnDocument: 'after' });
  if (!updated) throw new Error('Failed to update payment session');

  logger.info(
    { transactionId, requestId: request._id.toString(), paymentId: updated._id.toString(), amount, currency },
    'SSLCommerz payment session created',
  );

  return {
    payment: serializePayment(updated, request.requestNumber),
    gatewayPageUrl: initResult.gatewayPageUrl,
    reused: false,
  };
}

export interface CallbackOutcome {
  ok: boolean;
  reason?: string;
  requestId?: string | null;
  transactionId?: string | null;
  paymentId?: string | null;
  alreadyProcessed?: boolean;
}

/**
 * Verifies a successful SSLCommerz callback/IPN strictly server-side using the
 * validation API and settles the payment idempotently inside a transaction.
 * Browser redirects are never trusted as proof of payment.
 */
export async function processSuccessfulCallback(
  body: Record<string, unknown>,
  source: 'success' | 'ipn',
): Promise<CallbackOutcome> {
  const tranId = typeof body.tran_id === 'string' ? body.tran_id.trim() : '';
  const valId = typeof body.val_id === 'string' ? body.val_id.trim() : '';
  if (!tranId) {
    logger.warn({ source }, 'SSLCommerz callback missing tran_id');
    return { ok: false, reason: 'missing_transaction_id', transactionId: null };
  }
  const payment = await PaymentModel.findOne({ transactionId: tranId });
  if (!payment) {
    logger.warn({ tranId, source }, 'SSLCommerz callback for unknown transaction');
    return { ok: false, reason: 'unknown_transaction', transactionId: tranId };
  }
  const requestId = payment.requestId.toString();
  const paymentId = payment._id.toString();

  if (payment.status === 'PAID') {
    return { ok: true, alreadyProcessed: true, paymentId, requestId, transactionId: tranId };
  }
  if (!valId) {
    logger.warn({ tranId, requestId, source }, 'SSLCommerz callback missing val_id');
    return { ok: false, reason: 'missing_validation_id', paymentId, requestId, transactionId: tranId };
  }

  let validation;
  try {
    validation = await sslcommerzClient.validateTransaction(valId);
  } catch (err) {
    logger.error(
      { tranId, requestId, reason: err instanceof Error ? err.message : 'unknown error' },
      'SSLCommerz transaction validation request failed',
    );
    // Transient verification failure: keep the attempt PENDING so IPN can retry.
    return { ok: false, reason: 'validation_unavailable', paymentId, requestId, transactionId: tranId };
  }

  const problems: string[] = [];
  const validationStatus = (validation.validationStatus ?? '').toUpperCase();
  if (!['VALID', 'VALIDATED'].includes(validationStatus)) {
    problems.push(`gateway status ${validationStatus || 'missing'}`);
  }
  if (!validation.transactionId || validation.transactionId !== payment.transactionId) {
    problems.push('transaction id mismatch');
  }
  const validatedAmountMinor = validation.amount ? decimalStringToMinorUnits(validation.amount) : null;
  if (validatedAmountMinor === null || validatedAmountMinor !== payment.amount) {
    problems.push('amount mismatch');
  }
  if (!validation.currency || validation.currency.toUpperCase() !== payment.currency.toUpperCase()) {
    problems.push('currency mismatch');
  }
  if (validation.storeId && env.SSLCOMMERZ_STORE_ID && validation.storeId !== env.SSLCOMMERZ_STORE_ID) {
    problems.push('merchant mismatch');
  }
  if (validation.sessionKey && payment.gatewaySessionId && validation.sessionKey !== payment.gatewaySessionId) {
    problems.push('session mismatch');
  }

  if (problems.length > 0) {
    logger.warn({ tranId, requestId, paymentId, problems }, 'SSLCommerz payment verification failed');
    await markPaymentFailed(payment._id as mongoose.Types.ObjectId, `Payment verification failed: ${problems.join('; ')}`);
    return { ok: false, reason: 'verification_failed', paymentId, requestId, transactionId: tranId };
  }

  const now = new Date();
  const session = await mongoose.startSession();
  let outcome: CallbackOutcome = {
    ok: false,
    reason: 'settlement_failed',
    paymentId,
    requestId,
    transactionId: tranId,
  };

  try {
    await session.withTransaction(async () => {
      const freshPayment = await PaymentModel.findById(payment._id).session(session);
      if (!freshPayment) throw new Error('Payment record no longer exists');
      if (freshPayment.status === 'PAID') {
        outcome = { ok: true, alreadyProcessed: true, paymentId, requestId, transactionId: tranId };
        return;
      }
      const freshRequest = await CollectionRequestModel.findById(freshPayment.requestId).session(session);
      if (!freshRequest) throw new Error('Collection request no longer exists');
      if (
        freshRequest.paymentStatus === 'PAID' ||
        freshRequest.status === 'PAID' ||
        freshRequest.status === 'COMPLETED'
      ) {
        throw conflict('This collection request has already been paid by another transaction');
      }

      const set: Record<string, unknown> = {
        status: 'PAID',
        paidAt: now,
        gatewayValidationReference: validation.validationId ?? valId,
        'gatewayMetadata.validationStatus': validation.validationStatus,
        'gatewayMetadata.gatewayStatus': 'VALIDATED',
      };
      if (validation.cardType) set.method = validation.cardType.slice(0, 60);
      if (validation.bankTransactionId) set['gatewayMetadata.bankTransactionId'] = validation.bankTransactionId;
      if (validation.riskLevel) set['gatewayMetadata.riskLevel'] = validation.riskLevel;
      if (validation.storeId) set['gatewayMetadata.storeId'] = validation.storeId;
      if (validation.currency) set['gatewayMetadata.gatewayCurrency'] = validation.currency;
      if (validation.amount) set['gatewayMetadata.gatewayAmount'] = validation.amount;

      const updatedPayment = await PaymentModel.findOneAndUpdate(
        { _id: freshPayment._id, status: { $in: ['PENDING', 'FAILED'] } },
        { $set: set, $unset: { failureReason: '' } },
        { returnDocument: 'after', session },
      );
      if (!updatedPayment) {
        const recheck = await PaymentModel.findById(freshPayment._id).session(session);
        if (recheck?.status === 'PAID') {
          outcome = { ok: true, alreadyProcessed: true, paymentId, requestId, transactionId: tranId };
          return;
        }
        throw new Error('Payment record could not be marked as paid');
      }

      await transitionRequest({
        requestId: freshPayment.requestId,
        from: 'AWAITING_PAYMENT',
        to: 'PAID',
        actor: null,
        session,
        set: { paymentStatus: 'PAID' },
        note: `Payment verified via SSLCommerz (${tranId})`,
      });

      await createNotification(
        String(freshPayment.customerId),
        {
          type: 'PAYMENT_COMPLETED',
          title: 'Payment completed',
          message: `Payment of ${minorUnitsToDecimalString(freshPayment.amount)} ${freshPayment.currency} for request ${freshRequest.requestNumber} was verified successfully.`,
          requestId: freshRequest._id.toString(),
        },
        session,
      );

      outcome = { ok: true, alreadyProcessed: false, paymentId, requestId, transactionId: tranId };
    });
  } catch (err) {
    if (isDuplicateKeyError(err)) {
      const check = await PaymentModel.findById(payment._id);
      if (check?.status === 'PAID') {
        outcome = { ok: true, alreadyProcessed: true, paymentId, requestId, transactionId: tranId };
      } else {
        outcome = { ok: false, reason: 'duplicate_payment_conflict', paymentId, requestId, transactionId: tranId };
      }
    } else if (err instanceof AppError) {
      logger.error(
        { tranId, requestId, paymentId, code: err.code, message: err.message },
        'Payment settlement refused',
      );
      outcome = {
        ok: false,
        reason: err.code === 'INVALID_TRANSITION' ? 'invalid_request_state' : 'conflict',
        paymentId,
        requestId,
        transactionId: tranId,
      };
    } else {
      logger.error(
        { tranId, requestId, paymentId, reason: err instanceof Error ? err.message : 'unknown error' },
        'Payment settlement transaction failed',
      );
      outcome = { ok: false, reason: 'settlement_failed', paymentId, requestId, transactionId: tranId };
    }
  } finally {
    await session.endSession();
  }

  if (outcome.ok) {
    logger.info(
      { tranId, requestId, paymentId, alreadyProcessed: outcome.alreadyProcessed === true, source },
      'SSLCommerz payment verified',
    );
  }
  return outcome;
}

/**
 * Handles fail/cancel callbacks. These callbacks can only move a PENDING attempt
 * to FAILED; they never mark a request as paid and never downgrade a PAID attempt.
 */
export async function handleFailureCallback(
  body: Record<string, unknown>,
  kind: 'fail' | 'cancel',
): Promise<CallbackOutcome> {
  const tranId = typeof body.tran_id === 'string' ? body.tran_id.trim() : '';
  if (!tranId) return { ok: false, reason: 'missing_transaction_id', transactionId: null };
  if (
    typeof body.store_id === 'string' &&
    env.SSLCOMMERZ_STORE_ID &&
    body.store_id !== env.SSLCOMMERZ_STORE_ID
  ) {
    logger.warn({ tranId, kind }, 'Ignoring gateway failure callback with mismatched store_id');
    return { ok: false, reason: 'merchant_mismatch', transactionId: tranId };
  }
  const payment = await PaymentModel.findOne({ transactionId: tranId });
  if (!payment) {
    logger.warn({ tranId, kind }, 'Gateway failure callback for unknown transaction');
    return { ok: false, reason: 'unknown_transaction', transactionId: tranId };
  }
  const requestId = payment.requestId.toString();
  const paymentId = payment._id.toString();
  if (payment.status === 'PAID') {
    return { ok: false, reason: 'already_paid', paymentId, requestId, transactionId: tranId };
  }
  const gatewayStatus = typeof body.status === 'string' ? body.status.slice(0, 50) : '';
  const reason =
    kind === 'cancel'
      ? 'Payment cancelled by customer'
      : `Payment failed${gatewayStatus ? ` (${gatewayStatus})` : ''}`;
  const changed = await markPaymentFailed(payment._id as mongoose.Types.ObjectId, reason);
  if (changed || payment.status === 'FAILED') {
    logger.info({ tranId, requestId, paymentId, kind, changed }, 'Payment attempt marked failed');
  }
  return {
    ok: false,
    reason: kind === 'cancel' ? 'cancelled' : 'failed',
    paymentId,
    requestId,
    transactionId: tranId,
  };
}

export async function listCustomerPayments(
  customerId: string,
  query: CustomerListPaymentsQuery,
): Promise<{ items: any[]; meta: PaginationMeta }> {
  const filter: Record<string, unknown> = { customerId: toObjectId(customerId) };
  if (query.status) filter.status = query.status;
  if (query.startDate || query.endDate) {
    const range: Record<string, Date> = {};
    if (query.startDate) range.$gte = dateOnlyToUtcDate(query.startDate);
    if (query.endDate) range.$lt = dateOnlyToUtcDate(addDaysToDateOnly(query.endDate, 1));
    filter.createdAt = range;
  }
  if (query.search?.trim()) {
    const term = query.search.trim();
    const rx = { $regex: escapeRegex(term), $options: 'i' };
    const matchingRequests = await CollectionRequestModel.find({
      customerId: toObjectId(customerId),
      requestNumber: rx,
    }).select({ _id: 1 });
    const or: Record<string, unknown>[] = [{ transactionId: rx }];
    if (matchingRequests.length > 0) {
      or.push({ requestId: { $in: matchingRequests.map((r) => r._id) } });
    }
    filter.$or = or;
  }

  const sortField = ['createdAt', 'updatedAt', 'paidAt', 'amount'].includes(query.sortBy)
    ? query.sortBy
    : 'createdAt';
  const direction = query.sortOrder === 'asc' ? 1 : -1;
  const skip = (query.page - 1) * query.limit;
  const [docs, total] = await Promise.all([
    PaymentModel.find(filter)
      .sort({ [sortField]: direction, _id: 1 })
      .skip(skip)
      .limit(query.limit),
    PaymentModel.countDocuments(filter),
  ]);

  const requestIds = Array.from(new Set(docs.map((d) => String(d.requestId))));
  const requests = await CollectionRequestModel.find({ _id: { $in: requestIds.map(toObjectId) } }).select({
    requestNumber: 1,
  });
  const requestNumberById = new Map(requests.map((r) => [r._id.toString(), r.requestNumber]));
  const items = (docs as unknown as PaymentDoc[]).map((p) =>
    serializePayment(p, requestNumberById.get(String(p.requestId)) ?? null),
  );
  return paginated(items, buildPaginationMeta(query.page, query.limit, total));
}

/** Loads a payment owned by the authenticated customer (404 for other customers). */
export async function getCustomerPaymentDetail(
  paymentId: string,
  customerId: string,
): Promise<any> {
  const payment = await PaymentModel.findById(paymentId);
  if (!payment || String(payment.customerId) !== customerId) {
    throw notFound('Payment not found');
  }
  const request = await CollectionRequestModel.findById(payment.requestId);
  return serializePaymentDetail(payment as unknown as PaymentDoc, request);
}

export function isValidIdempotencyKey(key: string): boolean {
  return key.length >= 8 && key.length <= 100;
}

export function assertValidIdempotencyKey(key: string): void {
  if (!isValidIdempotencyKey(key)) {
    throw validationError('Idempotency key must be between 8 and 100 characters', [
      { path: 'idempotencyKey', message: 'Invalid idempotency key length' },
    ]);
  }
}

export type { PaymentAttrs };
