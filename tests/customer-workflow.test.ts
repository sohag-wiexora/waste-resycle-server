import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CollectionRequestModel } from '../src/modules/requests/collection-request.model.js';
import { WasteCategoryModel } from '../src/modules/categories/category.model.js';
import { NotificationModel } from '../src/modules/notifications/notification.model.js';
import {
  BASE_URL,
  approveRequestViaApi,
  clearDatabase,
  collectViaApi,
  createAdmin,
  createCustomer,
  createOperator,
  createRequestViaApi,
  futureDate,
  scheduleViaApi,
  seedArea,
  seedCategory,
  startTestServer,
  stopTestServer,
} from './helpers/app.js';

describe('Customer API and request workflow', () => {
  beforeAll(async () => {
    await startTestServer();
  });
  afterAll(async () => {
    await stopTestServer();
  });
  beforeEach(async () => {
    await clearDatabase();
  });

  it('public catalog exposes only active categories and active areas', async () => {
    const active = await seedCategory({ name: 'Active Plastic', status: 'ACTIVE' });
    const inactive = await seedCategory({ name: 'Inactive Plastic', status: 'INACTIVE' });
    const activeArea = await seedArea({ areaName: 'Active Area', status: 'ACTIVE' });
    const inactiveArea = await seedArea({ areaName: 'Inactive Area', status: 'INACTIVE' });

    const cats = await request(BASE_URL).get('/api/categories');
    expect(cats.status).toBe(200);
    const catIds = cats.body.data.items.map((c: any) => c.id);
    expect(catIds).toContain(active._id.toString());
    expect(catIds).not.toContain(inactive._id.toString());
    expect(cats.body.data.meta).toMatchObject({ page: 1, total: 1 });

    const inactiveCat = await request(BASE_URL).get(`/api/categories/${inactive._id.toString()}`);
    expect(inactiveCat.status).toBe(404);

    const areas = await request(BASE_URL).get('/api/areas');
    expect(areas.status).toBe(200);
    const areaIds = areas.body.data.items.map((a: any) => a.id);
    expect(areaIds).toContain(activeArea._id.toString());
    expect(areaIds).not.toContain(inactiveArea._id.toString());
  });

  it('creates a request with multiple categories, server-side pricing, snapshots and admin notifications', async () => {
    const [admin, customer] = await Promise.all([createAdmin(), createCustomer({ name: 'Rahim Customer' })]);
    const plastic = await seedCategory({ name: 'Plastic', pricePerKg: 4500 });
    const paper = await seedCategory({ name: 'Paper', pricePerKg: 2500 });
    const area = await seedArea();

    const res = await request(BASE_URL)
      .post('/api/customer/requests')
      .set(customer.authHeader)
      .send({
        items: [
          { categoryId: plastic._id.toString(), estimatedWeight: 1500, description: 'Bottles' },
          { categoryId: paper._id.toString(), estimatedWeight: 2500 },
        ],
        pickup: {
          address: 'House 12, Road 5, Dhanmondi',
          areaId: area._id.toString(),
          city: 'Dhaka',
          preferredDate: futureDate(2),
          preferredTimeSlot: 'MORNING',
          instructions: 'Call before arriving',
        },
      });
    expect(res.status).toBe(201);
    const reqBody = res.body.data.request;
    expect(reqBody.status).toBe('REQUESTED');
    expect(reqBody.paymentStatus).toBe('UNPAID');
    expect(reqBody.requestNumber).toMatch(/^LW-\d{8}-[A-Z0-9]{6}$/);
    expect(reqBody.items).toHaveLength(2);
    // 1500g * 4500/1000 = 6750; 2500g * 2500/1000 = 6250; total 13000 poisha.
    expect(reqBody.estimatedFee).toBe(13000);
    expect(reqBody.items[0].savedUnitPrice).toBe(4500);
    expect(reqBody.items[0].estimatedLineFee).toBe(6750);
    expect(reqBody.items[1].estimatedLineFee).toBe(6250);
    expect(reqBody.finalFee).toBeNull();
    expect(reqBody.assignedOperatorId).toBeNull();
    expect(reqBody.timeline).toHaveLength(1);
    expect(reqBody.timeline[0]).toMatchObject({ status: 'REQUESTED', actorRole: 'CUSTOMER' });
    expect(reqBody.customer).toBeUndefined();

    // Snapshot must survive a later category price change.
    await WasteCategoryModel.updateOne({ _id: plastic._id }, { $set: { pricePerKg: 9999 } });
    const detail = await request(BASE_URL)
      .get(`/api/customer/requests/${reqBody.id}`)
      .set(customer.authHeader);
    expect(detail.status).toBe(200);
    expect(detail.body.data.request.items[0].savedUnitPrice).toBe(4500);
    expect(detail.body.data.request.estimatedFee).toBe(13000);

    // Admin notification written for new request.
    const adminNotifications = await NotificationModel.find({ recipientId: admin.id, type: 'REQUEST_CREATED' });
    expect(adminNotifications).toHaveLength(1);
    expect(adminNotifications[0].title).toBe('New collection request');
    expect(adminNotifications[0].requestId?.toString()).toBe(reqBody.id);
  });

  it('rounds fractional line fees up to the next poisha', async () => {
    const customer = await createCustomer();
    const cat = await seedCategory({ pricePerKg: 3333 });
    const area = await seedArea();
    const reqBody = await createRequestViaApi(customer, {
      categoryIds: [cat._id.toString()],
      weights: [1001],
      areaId: area._id.toString(),
    });
    // ceil(1001 * 3333 / 1000) = ceil(3336.333) = 3337
    expect(reqBody.estimatedFee).toBe(3337);
    expect(reqBody.items[0].estimatedLineFee).toBe(3337);
  });

  it('rejects inactive/invalid categories, inactive/invalid areas, invalid weights, dates and privileged fields', async () => {
    const customer = await createCustomer();
    const inactiveCat = await seedCategory({ status: 'INACTIVE' });
    const activeCat = await seedCategory();
    const inactiveArea = await seedArea({ status: 'INACTIVE' });
    const activeArea = await seedArea();
    const basePickup = {
      address: 'House 1, Road 1, Test',
      areaId: activeArea._id.toString(),
      city: 'Dhaka',
      preferredDate: futureDate(2),
      preferredTimeSlot: 'MORNING',
    };

    const inactiveCategoryRes = await request(BASE_URL)
      .post('/api/customer/requests')
      .set(customer.authHeader)
      .send({ items: [{ categoryId: inactiveCat._id.toString(), estimatedWeight: 1000 }], pickup: basePickup });
    expect(inactiveCategoryRes.status).toBe(422);
    expect(inactiveCategoryRes.body.code).toBe('VALIDATION_ERROR');

    const inactiveAreaRes = await request(BASE_URL)
      .post('/api/customer/requests')
      .set(customer.authHeader)
      .send({
        items: [{ categoryId: activeCat._id.toString(), estimatedWeight: 1000 }],
        pickup: { ...basePickup, areaId: inactiveArea._id.toString() },
      });
    expect(inactiveAreaRes.status).toBe(422);

    const badWeight = await request(BASE_URL)
      .post('/api/customer/requests')
      .set(customer.authHeader)
      .send({ items: [{ categoryId: activeCat._id.toString(), estimatedWeight: 0 }], pickup: basePickup });
    expect(badWeight.status).toBe(422);

    const fractionalWeight = await request(BASE_URL)
      .post('/api/customer/requests')
      .set(customer.authHeader)
      .send({ items: [{ categoryId: activeCat._id.toString(), estimatedWeight: 10.5 }], pickup: basePickup });
    expect(fractionalWeight.status).toBe(422);

    const duplicateCategory = await request(BASE_URL)
      .post('/api/customer/requests')
      .set(customer.authHeader)
      .send({
        items: [
          { categoryId: activeCat._id.toString(), estimatedWeight: 1000 },
          { categoryId: activeCat._id.toString(), estimatedWeight: 2000 },
        ],
        pickup: basePickup,
      });
    expect(duplicateCategory.status).toBe(422);

    const pastDate = await request(BASE_URL)
      .post('/api/customer/requests')
      .set(customer.authHeader)
      .send({
        items: [{ categoryId: activeCat._id.toString(), estimatedWeight: 1000 }],
        pickup: { ...basePickup, preferredDate: '2020-01-01' },
      });
    expect(pastDate.status).toBe(422);

    const tooFarDate = await request(BASE_URL)
      .post('/api/customer/requests')
      .set(customer.authHeader)
      .send({
        items: [{ categoryId: activeCat._id.toString(), estimatedWeight: 1000 }],
        pickup: { ...basePickup, preferredDate: futureDate(120) },
      });
    expect(tooFarDate.status).toBe(422);

    // Client-supplied price/status/fee fields are rejected by strict validation (no mass assignment).
    for (const payload of [
      {
        items: [{ categoryId: activeCat._id.toString(), estimatedWeight: 1000, savedUnitPrice: 1 }],
        pickup: basePickup,
      },
      {
        items: [{ categoryId: activeCat._id.toString(), estimatedWeight: 1000 }],
        pickup: basePickup,
        status: 'APPROVED',
      },
      {
        items: [{ categoryId: activeCat._id.toString(), estimatedWeight: 1000 }],
        pickup: basePickup,
        estimatedFee: 1,
      },
    ]) {
      const res = await request(BASE_URL).post('/api/customer/requests').set(customer.authHeader).send(payload);
      expect(res.status).toBe(422);
    }

    expect(await CollectionRequestModel.countDocuments({})).toBe(0);
  });

  it('generates unique request numbers', async () => {
    const customer = await createCustomer();
    const cat = await seedCategory();
    const area = await seedArea();
    const created = await Promise.all(
      Array.from({ length: 5 }, () =>
        createRequestViaApi(customer, { categoryIds: [cat._id.toString()], areaId: area._id.toString() }),
      ),
    );
    const numbers = new Set(created.map((r) => r.requestNumber));
    expect(numbers.size).toBe(5);
  });

  it('lists only own requests with search, status filter, sorting and pagination', async () => {
    const [c1, c2] = await Promise.all([createCustomer({ name: 'Customer One' }), createCustomer({ name: 'Customer Two' })]);
    const cat = await seedCategory();
    const area = await seedArea();
    const r1 = await createRequestViaApi(c1, { categoryIds: [cat._id.toString()], weights: [1000], areaId: area._id.toString() });
    const r2 = await createRequestViaApi(c1, { categoryIds: [cat._id.toString()], weights: [2000], areaId: area._id.toString() });
    const other = await createRequestViaApi(c2, { categoryIds: [cat._id.toString()], weights: [3000], areaId: area._id.toString() });

    const list = await request(BASE_URL).get('/api/customer/requests').set(c1.authHeader);
    expect(list.status).toBe(200);
    expect(list.body.data.meta.total).toBe(2);
    const ids = list.body.data.items.map((i: any) => i.id);
    expect(ids).toEqual(expect.arrayContaining([r1.id, r2.id]));
    expect(ids).not.toContain(other.id);

    const filtered = await request(BASE_URL)
      .get(`/api/customer/requests?search=${encodeURIComponent(r2.requestNumber)}`)
      .set(c1.authHeader);
    expect(filtered.body.data.items).toHaveLength(1);
    expect(filtered.body.data.items[0].id).toBe(r2.id);

    const byStatus = await request(BASE_URL).get('/api/customer/requests?status=REQUESTED').set(c1.authHeader);
    expect(byStatus.body.data.meta.total).toBe(2);
    const byOtherStatus = await request(BASE_URL).get('/api/customer/requests?status=COMPLETED').set(c1.authHeader);
    expect(byOtherStatus.body.data.meta.total).toBe(0);

    const paged = await request(BASE_URL).get('/api/customer/requests?page=1&limit=1&sortBy=estimatedFee&sortOrder=asc').set(c1.authHeader);
    expect(paged.body.data.items).toHaveLength(1);
    expect(paged.body.data.meta).toMatchObject({ page: 1, limit: 1, total: 2, totalPages: 2, hasNextPage: true, hasPreviousPage: false });
    expect(paged.body.data.items[0].id).toBe(r1.id);

    const badQuery = await request(BASE_URL).get('/api/customer/requests?limit=500').set(c1.authHeader);
    expect(badQuery.status).toBe(422);

    // Cross-customer detail access returns the same 404 as a missing request.
    const cross = await request(BASE_URL).get(`/api/customer/requests/${other.id}`).set(c1.authHeader);
    expect(cross.status).toBe(404);
    const crossCancel = await request(BASE_URL).patch(`/api/customer/requests/${other.id}/cancel`).set(c1.authHeader).send({});
    expect(crossCancel.status).toBe(404);
  });

  it('applies customer cancellation rules and notifications atomically', async () => {
    const [admin, operator, customer] = await Promise.all([createAdmin(), createOperator(), createCustomer()]);
    const cat = await seedCategory({ pricePerKg: 5000 });
    const area = await seedArea();
    const requestDoc = await createRequestViaApi(customer, { categoryIds: [cat._id.toString()], areaId: area._id.toString() });

    // Cancel a REQUESTED request works.
    const cancelRequested = await request(BASE_URL)
      .patch(`/api/customer/requests/${requestDoc.id}/cancel`)
      .set(customer.authHeader)
      .send({ reason: 'Changed my mind' });
    expect(cancelRequested.status).toBe(200);
    expect(cancelRequested.body.data.request.status).toBe('CANCELLED');
    expect(cancelRequested.body.data.request.timeline.at(-1)).toMatchObject({ status: 'CANCELLED', actorRole: 'CUSTOMER' });

    // Cancelling again fails (terminal state).
    const again = await request(BASE_URL)
      .patch(`/api/customer/requests/${requestDoc.id}/cancel`)
      .set(customer.authHeader)
      .send({});
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('INVALID_TRANSITION');

    // Cancel from APPROVED works and notifies admin + operator.
    const approvedReq = await createRequestViaApi(customer, { categoryIds: [cat._id.toString()], areaId: area._id.toString() });
    await approveRequestViaApi(admin, approvedReq.id, operator.id);
    const cancelApproved = await request(BASE_URL)
      .patch(`/api/customer/requests/${approvedReq.id}/cancel`)
      .set(customer.authHeader)
      .send({});
    expect(cancelApproved.status).toBe(200);
    expect(cancelApproved.body.data.request.status).toBe('CANCELLED');
    const cancelNotifs = await NotificationModel.find({ type: 'REQUEST_CANCELLED' });
    const recipients = cancelNotifs.map((n) => n.recipientId.toString());
    expect(recipients).toEqual(expect.arrayContaining([admin.id, operator.id]));

    // Cancel is not allowed once collection was recorded (AWAITING_PAYMENT).
    const collectedReq = await createRequestViaApi(customer, { categoryIds: [cat._id.toString()], areaId: area._id.toString() });
    await approveRequestViaApi(admin, collectedReq.id, operator.id);
    await scheduleViaApi(operator, collectedReq.id);
    await collectViaApi(operator, collectedReq.id, [{ categoryId: cat._id.toString(), actualWeight: 1200 }]);
    const cancelCollected = await request(BASE_URL)
      .patch(`/api/customer/requests/${collectedReq.id}/cancel`)
      .set(customer.authHeader)
      .send({});
    expect(cancelCollected.status).toBe(409);
    expect(cancelCollected.body.code).toBe('INVALID_TRANSITION');
    const unchanged = await CollectionRequestModel.findById(collectedReq.id);
    expect(unchanged?.status).toBe('AWAITING_PAYMENT');
  });

  it('profile read/update never allows role or privilege changes and ignores extra fields', async () => {
    const customer = await createCustomer({ name: 'Original Name' });
    const get = await request(BASE_URL).get('/api/customer/profile').set(customer.authHeader);
    expect(get.status).toBe(200);
    expect(get.body.data.profile).toMatchObject({ id: customer.id, role: 'CUSTOMER', name: 'Original Name' });

    const patch = await request(BASE_URL)
      .patch('/api/customer/profile')
      .set(customer.authHeader)
      .send({ name: 'Updated Name', phone: '+8801799999999' });
    expect(patch.status).toBe(200);
    expect(patch.body.data.profile).toMatchObject({ name: 'Updated Name', phone: '+8801799999999', role: 'CUSTOMER' });

    for (const payload of [{ role: 'ADMIN' }, { isActive: false }, { email: 'hack@example.com' }]) {
      const res = await request(BASE_URL).patch('/api/customer/profile').set(customer.authHeader).send(payload);
      expect(res.status).toBe(422);
    }
    const me = await request(BASE_URL).get('/api/auth/me').set(customer.authHeader);
    expect(me.body.data.user.role).toBe('CUSTOMER');
    expect(me.body.data.user.email).toBe(customer.email);
  });

  it('customer dashboard reflects only own requests and defines pending precisely', async () => {
    const [c1, c2] = await Promise.all([createCustomer(), createCustomer()]);
    const cat = await seedCategory({ pricePerKg: 5000 });
    const area = await seedArea();

    const r1 = await createRequestViaApi(c1, { categoryIds: [cat._id.toString()], areaId: area._id.toString() });
    await createRequestViaApi(c1, { categoryIds: [cat._id.toString()], areaId: area._id.toString() });
    await createRequestViaApi(c2, { categoryIds: [cat._id.toString()], areaId: area._id.toString() });

    const dash1 = await request(BASE_URL).get('/api/customer/dashboard').set(c1.authHeader);
    expect(dash1.status).toBe(200);
    const d1 = dash1.body.data.dashboard;
    expect(d1.totalRequests).toBe(2);
    expect(d1.pendingRequests).toBe(2); // REQUESTED + APPROVED + SCHEDULED
    expect(d1.scheduledPickups).toBe(0);
    expect(d1.completedCollections).toBe(0);
    expect(d1.totalWasteCollectedGrams).toBe(0);
    expect(d1.totalAmountPaidMinor).toBe(0);
    expect(d1.recentRequests).toHaveLength(2);
    expect(d1.requestStatusOverview.find((s: any) => s.status === 'REQUESTED').count).toBe(2);
    expect(r1.id).toBeTruthy();

    // Cancel one: pending should drop to 1, cancelled appears in overview.
    await request(BASE_URL).patch(`/api/customer/requests/${r1.id}/cancel`).set(c1.authHeader).send({});
    const dash2 = await request(BASE_URL).get('/api/customer/dashboard').set(c1.authHeader);
    const d2 = dash2.body.data.dashboard;
    expect(d2.totalRequests).toBe(2);
    expect(d2.pendingRequests).toBe(1);
    expect(d2.requestStatusOverview.find((s: any) => s.status === 'CANCELLED').count).toBe(1);
  });
});
