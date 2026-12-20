import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CollectionRequestModel } from '../src/modules/requests/collection-request.model.js';
import { NotificationModel } from '../src/modules/notifications/notification.model.js';
import { PaymentModel } from '../src/modules/payments/payment.model.js';
import { sslcommerzClient } from '../src/modules/payments/sslcommerz.client.js';
import {
  BASE_URL,
  approveRequestViaApi,
  clearDatabase,
  collectViaApi,
  createAdmin,
  createCustomer,
  createOperator,
  createRequestViaApi,
  scheduleViaApi,
  seedArea,
  seedCategory,
  startTestServer,
  stopTestServer,
} from './helpers/app.js';

interface GatewaySandbox {
  sessions: Map<string, { amount: string; currency: string; params: any }>;
  validations: Map<string, any>;
  initCalls: number;
  validateCalls: number;
}

function installGatewayStub(overrides: { initError?: Error; validateError?: Error; validateOverride?: (tx: any) => any } = {}): GatewaySandbox {
  const sandbox: GatewaySandbox = {
    sessions: new Map(),
    validations: new Map(),
    initCalls: 0,
    validateCalls: 0,
  };
  sslcommerzClient.initSession = async (params) => {
    sandbox.initCalls += 1;
    if (overrides.initError) throw overrides.initError;
    sandbox.sessions.set(params.transactionId, {
      amount: params.amount,
      currency: params.currency,
      params,
    });
    return {
      gatewayPageUrl: `https://sandbox.sslcommerz.com/pay/${params.transactionId}`,
      sessionKey: `sess_${params.transactionId}`,
    };
  };
  sslcommerzClient.validateTransaction = async (validationId) => {
    sandbox.validateCalls += 1;
    if (overrides.validateError) throw overrides.validateError;
    const tx = validationId.replace(/^val_/, '');
    const session = sandbox.sessions.get(tx);
    const base = {
      validationStatus: 'VALID',
      transactionId: tx,
      validationId,
      amount: session?.amount,
      currency: session?.currency,
      storeId: 'testbox',
      sessionKey: `sess_${tx}`,
      bankTransactionId: 'BANKTX-001',
      cardType: 'VISA',
      riskLevel: 'Low',
    };
    return overrides.validateOverride ? overrides.validateOverride(base) : base;
  };
  return sandbox;
}

async function setupAwaitingPayment(
  finalWeights: { plastic: number; paper: number } = { plastic: 1800, paper: 1200 },
  suffix = '',
) {
  const [admin, operator, customer] = await Promise.all([createAdmin(), createOperator(), createCustomer()]);
  const plastic = await seedCategory({ name: `Plastic${suffix}`, pricePerKg: 4500 });
  const paper = await seedCategory({ name: `Paper${suffix}`, pricePerKg: 2500 });
  const area = await seedArea();
  const req = await createRequestViaApi(customer, {
    categoryIds: [plastic._id.toString(), paper._id.toString()],
    weights: [2000, 1000],
    areaId: area._id.toString(),
  });
  await approveRequestViaApi(admin, req.id, operator.id);
  await scheduleViaApi(operator, req.id);
  const collected = await collectViaApi(operator, req.id, [
    { categoryId: plastic._id.toString(), actualWeight: finalWeights.plastic },
    { categoryId: paper._id.toString(), actualWeight: finalWeights.paper },
  ]);
  // Final fee: 1800*4500/1000 + 1200*2500/1000 = 8100 + 3000 = 11100 poisha = 111.00 BDT.
  expect(collected.finalFee).toBe(11100);
  return { admin, operator, customer, plastic, paper, area, req };
}

describe('Payments (SSLCommerz) and callbacks', () => {
  beforeAll(async () => {
    await startTestServer();
  });
  afterAll(async () => {
    await stopTestServer();
  });
  beforeEach(async () => {
    await clearDatabase();
    // Never contact the real SSLCommerz sandbox from tests.
    installGatewayStub();
  });

  it('creates a payment session using the stored final fee and marks request paymentStatus PENDING', async () => {
    const sandbox = installGatewayStub();
    const { customer, req } = await setupAwaitingPayment();

    const res = await request(BASE_URL)
      .post(`/api/payments/${req.id}/session`)
      .set(customer.authHeader)
      .send({});

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.reused).toBe(false);
    expect(res.body.data.gatewayPageUrl).toContain('https://sandbox.sslcommerz.com/pay/');
    const payment = res.body.data.payment;
    expect(payment).toMatchObject({
      requestId: req.id,
      requestNumber: req.requestNumber,
      amount: 11100,
      currency: 'BDT',
      status: 'PENDING',
      gatewayName: 'SSLCOMMERZ',
    });
    expect(payment.transactionId).toMatch(/^LW/);
    expect(sandbox.initCalls).toBe(1);

    // Gateway received decimal amount and server callback URLs, not client-supplied values.
    const init = sandbox.sessions.get(payment.transactionId)!;
    expect(init.amount).toBe('111.00');
    expect(init.currency).toBe('BDT');
    expect(init.params.successUrl).toBe(`${BASE_URL}/api/payments/sslcommerz/success`);
    expect(init.params.failUrl).toBe(`${BASE_URL}/api/payments/sslcommerz/fail`);
    expect(init.params.cancelUrl).toBe(`${BASE_URL}/api/payments/sslcommerz/cancel`);
    expect(init.params.ipnUrl).toBe(`${BASE_URL}/api/payments/sslcommerz/ipn`);
    expect(init.params.customerEmail).toBe(customer.email);

    const dbReq = await CollectionRequestModel.findById(req.id);
    expect(dbReq?.status).toBe('AWAITING_PAYMENT');
    expect(dbReq?.paymentStatus).toBe('PENDING');

    // Rejects a second concurrent attempt with a different key while one is PENDING.
    const second = await request(BASE_URL)
      .post(`/api/payments/${req.id}/session`)
      .set({ ...customer.authHeader, 'Idempotency-Key': 'another-key-12345' })
      .send({});
    expect(second.status).toBe(409);
    expect(second.body.code).toBe('PAYMENT_PENDING');
    expect(second.body.errors?.[0]?.transactionId).toBe(payment.transactionId);
    expect(sandbox.initCalls).toBe(1);
  });

  it('is idempotent for a repeated Idempotency-Key (header or body) and validates key mismatches', async () => {
    const sandbox = installGatewayStub();
    const { customer, req } = await setupAwaitingPayment();

    const first = await request(BASE_URL)
      .post(`/api/payments/${req.id}/session`)
      .set({ ...customer.authHeader, 'Idempotency-Key': 'idem-key-0001' })
      .send({});
    expect(first.status).toBe(201);

    const second = await request(BASE_URL)
      .post(`/api/payments/${req.id}/session`)
      .set({ ...customer.authHeader, 'Idempotency-Key': 'idem-key-0001' })
      .send({});
    expect(second.status).toBe(200);
    expect(second.body.data.reused).toBe(true);
    expect(second.body.data.payment.id).toBe(first.body.data.payment.id);
    expect(second.body.data.payment.transactionId).toBe(first.body.data.payment.transactionId);
    expect(second.body.data.gatewayPageUrl).toBe(first.body.data.gatewayPageUrl);
    expect(sandbox.initCalls).toBe(1);
    expect(await PaymentModel.countDocuments({ requestId: req.id })).toBe(1);

    // Body idempotency key works the same way.
    const viaBody = await request(BASE_URL)
      .post(`/api/payments/${req.id}/session`)
      .set(customer.authHeader)
      .send({ idempotencyKey: 'idem-key-0001' });
    expect(viaBody.status).toBe(200);
    expect(viaBody.body.data.reused).toBe(true);

    // Header/body mismatch rejected.
    const mismatch = await request(BASE_URL)
      .post(`/api/payments/${req.id}/session`)
      .set({ ...customer.authHeader, 'Idempotency-Key': 'idem-key-0001' })
      .send({ idempotencyKey: 'idem-key-9999' });
    expect(mismatch.status).toBe(422);

    // Too-short key rejected.
    const badKey = await request(BASE_URL)
      .post(`/api/payments/${req.id}/session`)
      .set({ ...customer.authHeader, 'Idempotency-Key': 'short' })
      .send({});
    expect(badKey.status).toBe(422);

    // Same idempotency key reused for a different request is rejected.
    const otherSetup = await setupAwaitingPayment(undefined, '-B');
    const stolen = await request(BASE_URL)
      .post(`/api/payments/${otherSetup.req.id}/session`)
      .set({ ...otherSetup.customer.authHeader, 'Idempotency-Key': 'idem-key-0001' })
      .send({});
    expect(stolen.status).toBe(409);
  });

  it('enforces ownership and request-state rules for payment sessions', async () => {
    const { customer, req, plastic, paper, operator, admin: _admin } = await setupAwaitingPayment();
    const otherCustomer = await createCustomer();
    const area = await seedArea();

    const crossCustomer = await request(BASE_URL)
      .post(`/api/payments/${req.id}/session`)
      .set(otherCustomer.authHeader)
      .send({});
    expect(crossCustomer.status).toBe(404);

    const unknownId = await request(BASE_URL)
      .post('/api/payments/64b7f0c2f1a2b3c4d5e6f7a8/session')
      .set(customer.authHeader)
      .send({});
    expect(unknownId.status).toBe(404);

    // A request that is not AWAITING_PAYMENT cannot start a payment session.
    const otherReq = await createRequestViaApi(customer, {
      categoryIds: [plastic._id.toString()],
      weights: [1000],
      areaId: area._id.toString(),
    });
    const notAwaiting = await request(BASE_URL)
      .post(`/api/payments/${otherReq.id}/session`)
      .set(customer.authHeader)
      .send({});
    expect(notAwaiting.status).toBe(409);
    expect(notAwaiting.body.code).toBe('INVALID_TRANSITION');

    // Non-customer roles cannot create sessions.
    for (const actor of [operator]) {
      const res = await request(BASE_URL)
        .post(`/api/payments/${req.id}/session`)
        .set(actor.authHeader)
        .send({});
      expect(res.status).toBe(403);
    }
    expect(paper).toBeTruthy();
  });

  it('rejects session creation if SSLCommerz is not configured or initiation fails, marking the attempt FAILED', async () => {
    const { customer, req } = await setupAwaitingPayment();

    // Not configured -> 503 before creating any payment record.
    const originalIsConfigured = sslcommerzClient.isConfigured;
    sslcommerzClient.isConfigured = () => false;
    const notConfigured = await request(BASE_URL)
      .post(`/api/payments/${req.id}/session`)
      .set(customer.authHeader)
      .send({});
    expect(notConfigured.status).toBe(503);
    expect(notConfigured.body.code).toBe('SERVICE_UNAVAILABLE');
    expect(await PaymentModel.countDocuments({ requestId: req.id })).toBe(0);
    sslcommerzClient.isConfigured = originalIsConfigured;

    // Init failure -> 502, attempt FAILED, request paymentStatus FAILED, retry allowed.
    const failing = installGatewayStub({ initError: new Error('gateway down') });
    // Payment only reaches the gateway after passing isConfigured; stub the sandbox but restore env-based config check.
    const failingInit = await request(BASE_URL)
      .post(`/api/payments/${req.id}/session`)
      .set(customer.authHeader)
      .send({});
    expect(failingInit.status).toBe(502);
    expect(failingInit.body.code).toBe('PAYMENT_GATEWAY_ERROR');
    expect(failing.initCalls).toBe(1);
    const failedPayment = await PaymentModel.findOne({ requestId: req.id });
    expect(failedPayment?.status).toBe('FAILED');
    expect(failedPayment?.failureReason).toContain('initiation failed');
    const afterFailure = await CollectionRequestModel.findById(req.id);
    expect(afterFailure?.status).toBe('AWAITING_PAYMENT');
    expect(afterFailure?.paymentStatus).toBe('FAILED');

    // Retry with a new session succeeds (old failed attempt no longer blocks).
    const healthy = installGatewayStub();
    const retry = await request(BASE_URL)
      .post(`/api/payments/${req.id}/session`)
      .set(customer.authHeader)
      .send({});
    expect(retry.status).toBe(201);
    expect(healthy.initCalls).toBe(1);
    expect(await PaymentModel.countDocuments({ requestId: req.id })).toBe(2);
    expect((await CollectionRequestModel.findById(req.id))?.paymentStatus).toBe('PENDING');
  });

  it('verifies the success callback server-side, settles payment/request atomically, and is idempotent on replay', async () => {
    const sandbox = installGatewayStub();
    const { customer, req } = await setupAwaitingPayment();

    const sessionRes = await request(BASE_URL)
      .post(`/api/payments/${req.id}/session`)
      .set(customer.authHeader)
      .send({});
    const txId = sessionRes.body.data.payment.transactionId;
    const paymentId = sessionRes.body.data.payment.id;

    const callback = await request(BASE_URL)
      .post('/api/payments/sslcommerz/success')
      .type('form')
      .send({ tran_id: txId, val_id: `val_${txId}`, status: 'VALID', amount: '111.00', currency: 'BDT' });
    expect(callback.status).toBe(302);
    const location = callback.headers.location as string;
    expect(location.startsWith('http://localhost:3000/payment/success?')).toBe(true);
    const locUrl = new URL(location);
    expect(locUrl.searchParams.get('requestId')).toBe(req.id);
    expect(locUrl.searchParams.get('transactionId')).toBe(txId);
    expect(sandbox.validateCalls).toBe(1);

    const payment = await PaymentModel.findById(paymentId);
    expect(payment?.status).toBe('PAID');
    expect(payment?.paidAt).toBeInstanceOf(Date);
    expect(payment?.method).toBe('VISA');
    expect(payment?.gatewayValidationReference).toBe(`val_${txId}`);
    expect(payment?.gatewayMetadata?.bankTransactionId).toBe('BANKTX-001');

    const dbReq = await CollectionRequestModel.findById(req.id);
    expect(dbReq?.status).toBe('PAID');
    expect(dbReq?.paymentStatus).toBe('PAID');
    expect(dbReq?.timeline.map((t) => t.status)).toEqual([
      'REQUESTED',
      'APPROVED',
      'SCHEDULED',
      'COLLECTED',
      'AWAITING_PAYMENT',
      'PAID',
    ]);
    const notif = await NotificationModel.findOne({ recipientId: customer.id, type: 'PAYMENT_COMPLETED' });
    expect(notif).toBeTruthy();

    // Replaying the same callback is idempotent: no second validation call or duplicate transitions/notifications.
    const replay = await request(BASE_URL)
      .post('/api/payments/sslcommerz/success')
      .send({ tran_id: txId, val_id: `val_${txId}` });
    expect(replay.status).toBe(302);
    expect((replay.headers.location as string)).toContain('/payment/success');
    expect(sandbox.validateCalls).toBe(1);
    expect(await PaymentModel.countDocuments({ requestId: req.id })).toBe(1);
    expect(await NotificationModel.countDocuments({ recipientId: customer.id, type: 'PAYMENT_COMPLETED' })).toBe(1);
    const stillPaid = await CollectionRequestModel.findById(req.id);
    expect(stillPaid?.timeline.filter((t) => t.status === 'PAID')).toHaveLength(1);

    // A paid request cannot start another payment session.
    const anotherSession = await request(BASE_URL)
      .post(`/api/payments/${req.id}/session`)
      .set(customer.authHeader)
      .send({});
    expect(anotherSession.status).toBe(409);
  });

  it('rejects forged or mismatched success callbacks (amount, currency, transaction, status, missing val_id) without marking paid', async () => {
    const { customer, req } = await setupAwaitingPayment();
    const createSession = async () => {
      const res = await request(BASE_URL)
        .post(`/api/payments/${req.id}/session`)
        .set(customer.authHeader)
        .send({});
      expect(res.status).toBe(201);
      return res.body.data.payment as { id: string; transactionId: string };
    };

    // 1) Unknown transaction id -> failed redirect, nothing changes.
    const unknown = await request(BASE_URL)
      .post('/api/payments/sslcommerz/success')
      .send({ tran_id: 'LWUNKNOWN', val_id: 'val_X' });
    expect(unknown.status).toBe(302);
    expect(unknown.headers.location).toContain('/payment/failed');
    expect(unknown.headers.location).toContain('reason=unknown_transaction');

    // 2) Wrong amount -> verification failed, attempt FAILED, request stays AWAITING_PAYMENT.
    installGatewayStub({ validateOverride: (b) => ({ ...b, amount: '1.00' }) });
    const p1 = await createSession();
    const wrongAmount = await request(BASE_URL)
      .post('/api/payments/sslcommerz/success')
      .send({ tran_id: p1.transactionId, val_id: `val_${p1.transactionId}` });
    expect(wrongAmount.status).toBe(302);
    expect(wrongAmount.headers.location).toContain('/payment/failed');
    expect(wrongAmount.headers.location).toContain('reason=verification_failed');
    expect((await PaymentModel.findById(p1.id))?.status).toBe('FAILED');
    let dbReq = await CollectionRequestModel.findById(req.id);
    expect(dbReq?.status).toBe('AWAITING_PAYMENT');
    expect(dbReq?.paymentStatus).toBe('FAILED');

    // 3) INVALID status -> refused.
    installGatewayStub({ validateOverride: (b) => ({ ...b, validationStatus: 'INVALID' }) });
    const p2 = await createSession();
    const invalid = await request(BASE_URL)
      .post('/api/payments/sslcommerz/success')
      .send({ tran_id: p2.transactionId, val_id: `val_${p2.transactionId}` });
    expect(invalid.headers.location).toContain('reason=verification_failed');
    expect((await PaymentModel.findById(p2.id))?.status).toBe('FAILED');

    // 4) Transaction id mismatch -> refused.
    installGatewayStub({ validateOverride: (b) => ({ ...b, transactionId: 'LWOTHER' }) });
    const p3 = await createSession();
    const txMismatch = await request(BASE_URL)
      .post('/api/payments/sslcommerz/success')
      .send({ tran_id: p3.transactionId, val_id: `val_${p3.transactionId}` });
    expect(txMismatch.headers.location).toContain('reason=verification_failed');

    // 5) Currency mismatch -> refused.
    installGatewayStub({ validateOverride: (b) => ({ ...b, currency: 'USD' }) });
    const p4 = await createSession();
    const curMismatch = await request(BASE_URL)
      .post('/api/payments/sslcommerz/success')
      .send({ tran_id: p4.transactionId, val_id: `val_${p4.transactionId}` });
    expect(curMismatch.headers.location).toContain('reason=verification_failed');

    // 6) Missing val_id -> refused, attempt remains PENDING so IPN can retry.
    installGatewayStub();
    const p5 = await createSession();
    const noVal = await request(BASE_URL)
      .post('/api/payments/sslcommerz/success')
      .send({ tran_id: p5.transactionId });
    expect(noVal.status).toBe(302);
    expect(noVal.headers.location).toContain('reason=missing_validation_id');
    expect((await PaymentModel.findById(p5.id))?.status).toBe('PENDING');

    // Still not paid anywhere.
    dbReq = await CollectionRequestModel.findById(req.id);
    expect(dbReq?.status).toBe('AWAITING_PAYMENT');
    expect(dbReq?.paymentStatus).toBe('PENDING');
    expect(await PaymentModel.countDocuments({ requestId: req.id, status: 'PAID' })).toBe(0);
  });

  it('keeps the attempt PENDING when the validation API is temporarily unavailable', async () => {
    const { customer, req } = await setupAwaitingPayment();
    installGatewayStub();
    const sessionRes = await request(BASE_URL)
      .post(`/api/payments/${req.id}/session`)
      .set(customer.authHeader)
      .send({});
    const txId = sessionRes.body.data.payment.transactionId;
    const paymentId = sessionRes.body.data.payment.id;

    installGatewayStub({ validateError: new Error('network timeout') });
    const cb = await request(BASE_URL)
      .post('/api/payments/sslcommerz/success')
      .send({ tran_id: txId, val_id: `val_${txId}` });
    expect(cb.status).toBe(302);
    expect(cb.headers.location).toContain('reason=validation_unavailable');
    expect((await PaymentModel.findById(paymentId))?.status).toBe('PENDING');

    // IPN retry later succeeds when validation recovers.
    installGatewayStub();
    const session = await PaymentModel.findById(paymentId);
    sslcommerzClient.validateTransaction = async (validationId) => ({
      validationStatus: 'VALID',
      transactionId: txId,
      validationId,
      amount: '111.00',
      currency: 'BDT',
      storeId: 'testbox',
      sessionKey: session?.gatewaySessionId,
      bankTransactionId: 'BANKTX-RETRY',
      cardType: 'MASTER',
      riskLevel: 'Low',
    });
    const ipn = await request(BASE_URL)
      .post('/api/payments/sslcommerz/ipn')
      .send({ tran_id: txId, val_id: `val_${txId}`, status: 'VALID' });
    expect(ipn.status).toBe(200);
    expect(ipn.body).toMatchObject({ success: true, data: { received: true } });
    expect((await PaymentModel.findById(paymentId))?.status).toBe('PAID');
    expect((await CollectionRequestModel.findById(req.id))?.status).toBe('PAID');
  });

  it('handles fail and cancel callbacks without ever paying or downgrading a paid payment', async () => {
    const { customer, req } = await setupAwaitingPayment();
    installGatewayStub();

    // Fail callback -> payment FAILED, request paymentStatus FAILED, redirect to /payment/failed.
    const s1 = await request(BASE_URL).post(`/api/payments/${req.id}/session`).set(customer.authHeader).send({});
    const tx1 = s1.body.data.payment.transactionId;
    const failCb = await request(BASE_URL)
      .post('/api/payments/sslcommerz/fail')
      .send({ tran_id: tx1, status: 'FAILED', store_id: 'testbox' });
    expect(failCb.status).toBe(302);
    expect(failCb.headers.location).toContain('/payment/failed');
    expect(failCb.headers.location).toContain('reason=failed');
    expect((await PaymentModel.findById(s1.body.data.payment.id))?.status).toBe('FAILED');
    let dbReq = await CollectionRequestModel.findById(req.id);
    expect(dbReq?.status).toBe('AWAITING_PAYMENT');
    expect(dbReq?.paymentStatus).toBe('FAILED');

    // Cancel callback.
    const s2 = await request(BASE_URL).post(`/api/payments/${req.id}/session`).set(customer.authHeader).send({});
    const tx2 = s2.body.data.payment.transactionId;
    const cancelCb = await request(BASE_URL)
      .post('/api/payments/sslcommerz/cancel')
      .send({ tran_id: tx2, status: 'CANCELLED' });
    expect(cancelCb.status).toBe(302);
    expect(cancelCb.headers.location).toContain('/payment/cancelled');
    expect((await PaymentModel.findById(s2.body.data.payment.id))?.status).toBe('FAILED');
    expect((await PaymentModel.findById(s2.body.data.payment.id))?.failureReason).toBe('Payment cancelled by customer');
    dbReq = await CollectionRequestModel.findById(req.id);
    expect(dbReq?.paymentStatus).toBe('FAILED');

    // Callback with mismatched store_id is ignored.
    const s3 = await request(BASE_URL).post(`/api/payments/${req.id}/session`).set(customer.authHeader).send({});
    const tx3 = s3.body.data.payment.transactionId;
    await request(BASE_URL)
      .post('/api/payments/sslcommerz/fail')
      .send({ tran_id: tx3, status: 'FAILED', store_id: 'other-store' });
    expect((await PaymentModel.findById(s3.body.data.payment.id))?.status).toBe('PENDING');

    // Settle via success callback.
    const ok = await request(BASE_URL)
      .post('/api/payments/sslcommerz/success')
      .send({ tran_id: tx3, val_id: `val_${tx3}` });
    expect(ok.status).toBe(302);
    expect(ok.headers.location).toContain('/payment/success');

    // Later fail/cancel callbacks cannot downgrade the PAID payment or request.
    const lateFail = await request(BASE_URL)
      .post('/api/payments/sslcommerz/fail')
      .send({ tran_id: tx3, status: 'FAILED' });
    expect(lateFail.status).toBe(302);
    const lateCancel = await request(BASE_URL)
      .post('/api/payments/sslcommerz/cancel')
      .send({ tran_id: tx3, status: 'CANCELLED' });
    expect(lateCancel.status).toBe(302);
    expect((await PaymentModel.findById(s3.body.data.payment.id))?.status).toBe('PAID');
    const finalReq = await CollectionRequestModel.findById(req.id);
    expect(finalReq?.status).toBe('PAID');
    expect(finalReq?.paymentStatus).toBe('PAID');
  });

  it('settles a payment attempt that previously failed verification when a valid callback/IPN arrives (PENDING/FAILED -> PAID)', async () => {
    const { customer, req } = await setupAwaitingPayment();
    const sandbox = installGatewayStub();
    const s = await request(BASE_URL).post(`/api/payments/${req.id}/session`).set(customer.authHeader).send({});
    const txId = s.body.data.payment.transactionId;
    const paymentId = s.body.data.payment.id;

    // Browser fail callback marks the attempt FAILED.
    await request(BASE_URL).post('/api/payments/sslcommerz/fail').send({ tran_id: txId, status: 'FAILED' });
    expect((await PaymentModel.findById(paymentId))?.status).toBe('FAILED');
    expect((await CollectionRequestModel.findById(req.id))?.paymentStatus).toBe('FAILED');
    expect(sandbox.initCalls).toBe(1);

    // A subsequent verified success callback for the same attempt settles it.
    const success = await request(BASE_URL)
      .post('/api/payments/sslcommerz/success')
      .send({ tran_id: txId, val_id: `val_${txId}` });
    expect(success.status).toBe(302);
    expect(success.headers.location).toContain('/payment/success');
    expect((await PaymentModel.findById(paymentId))?.status).toBe('PAID');
    const dbReq = await CollectionRequestModel.findById(req.id);
    expect(dbReq?.status).toBe('PAID');
    expect(dbReq?.paymentStatus).toBe('PAID');
  });

  it('IPN endpoint always returns HTTP 200, even for malformed or unknown payloads, and settles valid IPNs', async () => {
    const sandbox = installGatewayStub();
    const { customer, req } = await setupAwaitingPayment();

    for (const body of [{}, { tran_id: 'nope' }, { tran_id: 'nope', val_id: 'x' }, { status: 'FAILED', tran_id: 'nope' }]) {
      const res = await request(BASE_URL).post('/api/payments/sslcommerz/ipn').send(body);
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
    }

    const s = await request(BASE_URL).post(`/api/payments/${req.id}/session`).set(customer.authHeader).send({});
    const txId = s.body.data.payment.transactionId;

    // IPN with failure status marks attempt FAILED.
    const ipnFail = await request(BASE_URL)
      .post('/api/payments/sslcommerz/ipn')
      .send({ tran_id: txId, status: 'FAILED' });
    expect(ipnFail.status).toBe(200);
    expect((await PaymentModel.findById(s.body.data.payment.id))?.status).toBe('FAILED');

    // Valid IPN with val_id settles and is idempotent on duplicate delivery.
    const ipnOk = await request(BASE_URL)
      .post('/api/payments/sslcommerz/ipn')
      .send({ tran_id: txId, val_id: `val_${txId}`, status: 'VALID' });
    expect(ipnOk.status).toBe(200);
    expect((await PaymentModel.findById(s.body.data.payment.id))?.status).toBe('PAID');
    const calls = sandbox.validateCalls;
    const ipnDup = await request(BASE_URL)
      .post('/api/payments/sslcommerz/ipn')
      .send({ tran_id: txId, val_id: `val_${txId}`, status: 'VALID' });
    expect(ipnDup.status).toBe(200);
    expect(sandbox.validateCalls).toBe(calls);
    expect((await CollectionRequestModel.findById(req.id))?.status).toBe('PAID');
  });

  it('lists and returns only the authenticated customer’s payments with filters, search and pagination', async () => {
    const { customer, req } = await setupAwaitingPayment();
    installGatewayStub();
    const s = await request(BASE_URL).post(`/api/payments/${req.id}/session`).set(customer.authHeader).send({});
    const paymentId = s.body.data.payment.id;
    const txId = s.body.data.payment.transactionId;

    // Before paying: PENDING appears in list.
    const pendingList = await request(BASE_URL).get('/api/customer/payments').set(customer.authHeader);
    expect(pendingList.status).toBe(200);
    expect(pendingList.body.data.items).toHaveLength(1);
    expect(pendingList.body.data.items[0]).toMatchObject({ id: paymentId, status: 'PENDING', amount: 11100 });
    expect(pendingList.body.data.meta).toMatchObject({ page: 1, total: 1 });

    // Pay and verify filtering/search/detail.
    await request(BASE_URL)
      .post('/api/payments/sslcommerz/success')
      .send({ tran_id: txId, val_id: `val_${txId}` });

    const paidList = await request(BASE_URL)
      .get(`/api/customer/payments?status=PAID&search=${txId}`)
      .set(customer.authHeader);
    expect(paidList.body.data.items).toHaveLength(1);
    const failedFilter = await request(BASE_URL).get('/api/customer/payments?status=FAILED').set(customer.authHeader);
    expect(failedFilter.body.data.items).toHaveLength(0);

    const detail = await request(BASE_URL).get(`/api/customer/payments/${paymentId}`).set(customer.authHeader);
    expect(detail.status).toBe(200);
    expect(detail.body.data.payment).toMatchObject({
      id: paymentId,
      status: 'PAID',
      amount: 11100,
      requestNumber: req.requestNumber,
      gatewayPageUrl: s.body.data.gatewayPageUrl,
    });
    expect(detail.body.data.payment.request).toMatchObject({ id: req.id, status: 'PAID', paymentStatus: 'PAID' });

    // Another customer cannot see or access this payment.
    const other = await createCustomer();
    const otherList = await request(BASE_URL).get('/api/customer/payments').set(other.authHeader);
    expect(otherList.body.data.items).toHaveLength(0);
    const crossDetail = await request(BASE_URL).get(`/api/customer/payments/${paymentId}`).set(other.authHeader);
    expect(crossDetail.status).toBe(404);
  });

  it('rejects state-conflicting or duplicate validation callbacks and supports retry after expiry-style FAILED state', async () => {
    const { customer, req } = await setupAwaitingPayment();
    const sandbox = installGatewayStub();

    // Create session A, expire it manually to simulate TTL expiry without creating a second index entry.
    const sA = await request(BASE_URL)
      .post(`/api/payments/${req.id}/session`)
      .set({ ...customer.authHeader, 'Idempotency-Key': 'idem-expire-1' })
      .send({});
    expect(sA.status).toBe(201);
    const txA = sA.body.data.payment.transactionId;
    await PaymentModel.updateOne(
      { transactionId: txA },
      { $set: { status: 'FAILED', failureReason: 'expired', createdAt: new Date(Date.now() - 60 * 60_000) } },
    );
    await CollectionRequestModel.updateOne({ _id: req.id }, { $set: { paymentStatus: 'FAILED' } });

    // Re-using a failed idempotency key is refused with explicit guidance.
    const reuseFailed = await request(BASE_URL)
      .post(`/api/payments/${req.id}/session`)
      .set({ ...customer.authHeader, 'Idempotency-Key': 'idem-expire-1' })
      .send({});
    expect(reuseFailed.status).toBe(409);

    // A fresh session can be created and succeeds.
    const sB = await request(BASE_URL)
      .post(`/api/payments/${req.id}/session`)
      .set({ ...customer.authHeader, 'Idempotency-Key': 'idem-fresh-2' })
      .send({});
    expect(sB.status).toBe(201);
    const txB = sB.body.data.payment.transactionId;
    const ok = await request(BASE_URL)
      .post('/api/payments/sslcommerz/success')
      .send({ tran_id: txB, val_id: `val_${txB}` });
    expect(ok.headers.location).toContain('/payment/success');
    expect(await PaymentModel.countDocuments({ requestId: req.id, status: 'PAID' })).toBe(1);
    expect(sandbox.initCalls).toBe(2);
  });
});
