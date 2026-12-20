import type { Request, Response } from 'express';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { validationError } from '../../common/errors/AppError.js';
import { sendSuccess } from '../../common/utils/response.js';
import {
  assertValidIdempotencyKey,
  createPaymentSession,
  getCustomerPaymentDetail,
  handleFailureCallback,
  listCustomerPayments,
  processSuccessfulCallback,
  type CallbackOutcome,
} from './payment.service.js';
import type {
  CreatePaymentSessionBody,
  CustomerListPaymentsQuery,
} from './payment.validation.js';

function resultUrl(
  page: 'success' | 'failed' | 'cancelled',
  params: Record<string, string | null | undefined>,
): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === 'string' && value.length > 0) search.set(key, value.slice(0, 200));
  }
  const qs = search.toString();
  return `${env.FRONTEND_URL}/payment/${page}${qs ? `?${qs}` : ''}`;
}

export async function createPaymentSessionController(req: Request, res: Response): Promise<void> {
  const { requestId } = req.validated?.params as { requestId: string };
  const body = req.validated?.body as CreatePaymentSessionBody;
  const headerKeyRaw = req.headers['idempotency-key'];
  const headerKey = Array.isArray(headerKeyRaw) ? headerKeyRaw[0] : headerKeyRaw;
  if (headerKey !== undefined) {
    if (!headerKey.trim() || headerKey.length > 100) {
      throw validationError('Invalid Idempotency-Key header', [
        { path: 'Idempotency-Key', message: 'Idempotency key must be between 8 and 100 characters' },
      ]);
    }
    if (body.idempotencyKey && body.idempotencyKey !== headerKey.trim()) {
      throw validationError('Idempotency key mismatch between header and body', [
        { path: 'idempotencyKey', message: 'Header and body idempotency keys must match' },
      ]);
    }
    assertValidIdempotencyKey(headerKey.trim());
  }
  const idempotencyKey = body.idempotencyKey ?? headerKey?.trim();
  const result = await createPaymentSession(requestId, req.user!.id, idempotencyKey);
  sendSuccess(
    res,
    {
      payment: result.payment,
      gatewayPageUrl: result.gatewayPageUrl,
      reused: result.reused,
    },
    result.reused ? 'Existing payment session returned' : 'Payment session created successfully',
    result.reused ? 200 : 201,
  );
}

export async function listCustomerPaymentsController(req: Request, res: Response): Promise<void> {
  const query = req.validated?.query as CustomerListPaymentsQuery;
  sendSuccess(res, await listCustomerPayments(req.user!.id, query), 'Payments retrieved successfully');
}

export async function getCustomerPaymentController(req: Request, res: Response): Promise<void> {
  const { id } = req.validated?.params as { id: string };
  const payment = await getCustomerPaymentDetail(id, req.user!.id);
  sendSuccess(res, { payment }, 'Payment retrieved successfully');
}

function bodyObject(req: Request): Record<string, unknown> {
  if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) {
    return req.body as Record<string, unknown>;
  }
  return {};
}

export async function sslcommerzSuccessController(req: Request, res: Response): Promise<void> {
  const body = bodyObject(req);
  let outcome: CallbackOutcome;
  try {
    outcome = await processSuccessfulCallback(body, 'success');
  } catch (err) {
    logger.error(
      { reason: err instanceof Error ? err.message : 'unknown error' },
      'Unhandled error while processing SSLCommerz success callback',
    );
    outcome = { ok: false, reason: 'processing_error', transactionId: typeof body.tran_id === 'string' ? body.tran_id : null };
  }
  const txId = outcome.transactionId ?? (typeof body.tran_id === 'string' ? body.tran_id : null);
  if (outcome.ok) {
    res.redirect(
      302,
      resultUrl('success', { requestId: outcome.requestId, transactionId: txId }),
    );
    return;
  }
  res.redirect(
    302,
    resultUrl('failed', {
      requestId: outcome.requestId,
      transactionId: txId,
      reason: outcome.reason ?? 'verification_failed',
    }),
  );
}

export async function sslcommerzFailController(req: Request, res: Response): Promise<void> {
  const body = bodyObject(req);
  let outcome: CallbackOutcome;
  try {
    outcome = await handleFailureCallback(body, 'fail');
  } catch (err) {
    logger.error(
      { reason: err instanceof Error ? err.message : 'unknown error' },
      'Unhandled error while processing SSLCommerz fail callback',
    );
    outcome = { ok: false, reason: 'processing_error' };
  }
  const txId = outcome.transactionId ?? (typeof body.tran_id === 'string' ? body.tran_id : null);
  res.redirect(
    302,
    resultUrl('failed', { requestId: outcome.requestId, transactionId: txId, reason: 'failed' }),
  );
}

export async function sslcommerzCancelController(req: Request, res: Response): Promise<void> {
  const body = bodyObject(req);
  let outcome: CallbackOutcome;
  try {
    outcome = await handleFailureCallback(body, 'cancel');
  } catch (err) {
    logger.error(
      { reason: err instanceof Error ? err.message : 'unknown error' },
      'Unhandled error while processing SSLCommerz cancel callback',
    );
    outcome = { ok: false, reason: 'processing_error' };
  }
  const txId = outcome.transactionId ?? (typeof body.tran_id === 'string' ? body.tran_id : null);
  res.redirect(
    302,
    resultUrl('cancelled', { requestId: outcome.requestId, transactionId: txId, reason: 'cancelled' }),
  );
}

export async function sslcommerzIpnController(req: Request, res: Response): Promise<void> {
  const body = bodyObject(req);
  try {
    const status = typeof body.status === 'string' ? body.status.toUpperCase() : '';
    if (typeof body.val_id === 'string' && body.val_id.trim().length > 0) {
      await processSuccessfulCallback(body, 'ipn');
    } else if (['FAILED', 'CANCELLED', 'CANCELED', 'UNATTEMPTED', 'EXPIRED'].includes(status)) {
      await handleFailureCallback(body, status.includes('CANCEL') ? 'cancel' : 'fail');
    }
  } catch (err) {
    logger.error(
      { reason: err instanceof Error ? err.message : 'unknown error' },
      'Unhandled error while processing SSLCommerz IPN',
    );
  }
  // Always acknowledge IPN with HTTP 200 so SSLCommerz does not retry indefinitely.
  res.status(200).json({
    success: true,
    message: 'IPN processed',
    data: { received: true },
  });
}
