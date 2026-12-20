import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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
  payRequestViaApi,
  scheduleViaApi,
  seedArea,
  seedCategory,
  seedCenter,
  startTestServer,
  stopTestServer,
} from './helpers/app.js';

async function setupAssignedScheduledRequest() {
  const [admin, operator, customer] = await Promise.all([createAdmin(), createOperator(), createCustomer()]);
  const plastic = await seedCategory({ name: 'Plastic', pricePerKg: 4500 });
  const paper = await seedCategory({ name: 'Paper', pricePerKg: 2500 });
  const area = await seedArea();
  const req = await createRequestViaApi(customer, {
    categoryIds: [plastic._id.toString(), paper._id.toString()],
    weights: [2000, 1000],
    areaId: area._id.toString(),
  });
  await approveRequestViaApi(admin, req.id, operator.id);
  await scheduleViaApi(operator, req.id);
  return { admin, operator, customer, plastic, paper, area, req };
}

async function makePaidRequest() {
  const ctx = await setupAssignedScheduledRequest();
  const collected = await collectViaApi(ctx.operator, ctx.req.id, [
    { categoryId: ctx.plastic._id.toString(), actualWeight: 1800 },
    { categoryId: ctx.paper._id.toString(), actualWeight: 1200 },
  ]);
  const paid = await payRequestViaApi(ctx.customer, ctx.req.id);
  return { ...ctx, collected, paid };
}

describe('Operator API and request workflow', () => {
  beforeAll(async () => {
    await startTestServer();
  });
  afterAll(async () => {
    await stopTestServer();
  });
  beforeEach(async () => {
    await clearDatabase();
  });

  it('admin approval assigns an active operator and notifies customer and operator', async () => {
    const [admin, operator, otherOperator, customer] = await Promise.all([
      createAdmin(),
      createOperator({ name: 'Operator One' }),
      createOperator({ name: 'Operator Two' }),
      createCustomer(),
    ]);
    const cat = await seedCategory({ pricePerKg: 5000 });
    const area = await seedArea();
    const req = await createRequestViaApi(customer, { categoryIds: [cat._id.toString()], areaId: area._id.toString() });

    // Inactive operator cannot be assigned.
    const inactiveOp = await createOperator({ isActive: false });
    const inactiveRes = await request(BASE_URL)
      .patch(`/api/admin/requests/${req.id}/approve`)
      .set(admin.authHeader)
      .send({ operatorId: inactiveOp.id });
    expect(inactiveRes.status).toBe(422);

    // Non-operator user cannot be assigned.
    const nonOperatorRes = await request(BASE_URL)
      .patch(`/api/admin/requests/${req.id}/approve`)
      .set(admin.authHeader)
      .send({ operatorId: customer.id });
    expect(nonOperatorRes.status).toBe(422);

    const approved = await request(BASE_URL)
      .patch(`/api/admin/requests/${req.id}/approve`)
      .set(admin.authHeader)
      .send({ operatorId: operator.id });
    expect(approved.status).toBe(200);
    expect(approved.body.data.request.status).toBe('APPROVED');
    expect(approved.body.data.request.assignedOperatorId).toBe(operator.id);
    expect(approved.body.data.request.customer).toMatchObject({ id: customer.id, email: customer.email });

    const customerNotifs = await NotificationModel.find({ recipientId: customer.id, type: 'REQUEST_APPROVED' });
    expect(customerNotifs).toHaveLength(1);
    const opNotifs = await NotificationModel.find({ recipientId: operator.id, type: 'REQUEST_APPROVED' });
    expect(opNotifs).toHaveLength(1);
    expect(opNotifs[0].requestId?.toString()).toBe(req.id);

    // Approve cannot run twice.
    const again = await request(BASE_URL)
      .patch(`/api/admin/requests/${req.id}/approve`)
      .set(admin.authHeader)
      .send({ operatorId: otherOperator.id });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('INVALID_TRANSITION');
  });

  it('operators only see and access requests assigned to them', async () => {
    const [admin, op1, op2, customer] = await Promise.all([createAdmin(), createOperator(), createOperator(), createCustomer()]);
    const cat = await seedCategory();
    const area = await seedArea();
    const req = await createRequestViaApi(customer, { categoryIds: [cat._id.toString()], areaId: area._id.toString() });
    await approveRequestViaApi(admin, req.id, op1.id);

    const list1 = await request(BASE_URL).get('/api/operator/requests').set(op1.authHeader);
    expect(list1.status).toBe(200);
    expect(list1.body.data.items).toHaveLength(1);
    expect(list1.body.data.items[0]).toMatchObject({
      id: req.id,
      requestNumber: req.requestNumber,
      status: 'APPROVED',
    });
    expect(list1.body.data.items[0].customer).toMatchObject({ id: customer.id, name: customer.name });
    expect(list1.body.data.items[0].pickup.address).toBe('House 12, Road 5, Test Area');

    const list2 = await request(BASE_URL).get('/api/operator/requests').set(op2.authHeader);
    expect(list2.body.data.items).toHaveLength(0);

    const detail = await request(BASE_URL).get(`/api/operator/requests/${req.id}`).set(op1.authHeader);
    expect(detail.status).toBe(200);
    expect(detail.body.data.request.customer).toMatchObject({ id: customer.id, email: customer.email, name: customer.name });
    expect(detail.body.data.request.assignedOperator).toMatchObject({ id: op1.id });

    // Another operator receives the same 404 as a missing record.
    for (const action of [
      request(BASE_URL).get(`/api/operator/requests/${req.id}`).set(op2.authHeader),
      request(BASE_URL)
        .patch(`/api/operator/requests/${req.id}/schedule`)
        .set(op2.authHeader)
        .send({ confirmedDate: futureDate(2), confirmedTimeSlot: 'MORNING' }),
      request(BASE_URL)
        .patch(`/api/operator/requests/${req.id}/collection`)
        .set(op2.authHeader)
        .send({ items: [{ categoryId: cat._id.toString(), actualWeight: 1000 }] }),
      request(BASE_URL).patch(`/api/operator/requests/${req.id}/complete`).set(op2.authHeader),
    ]) {
      const res = await action;
      expect(res.status).toBe(404);
    }

    // Search/filter/pagination on assigned requests.
    const filtered = await request(BASE_URL)
      .get(`/api/operator/requests?search=${encodeURIComponent(req.requestNumber)}&status=APPROVED`)
      .set(op1.authHeader);
    expect(filtered.body.data.items).toHaveLength(1);
    const customerSearch = await request(BASE_URL)
      .get(`/api/operator/requests?search=${encodeURIComponent(customer.name)}`)
      .set(op1.authHeader);
    expect(customerSearch.body.data.items).toHaveLength(1);
    const paged = await request(BASE_URL).get('/api/operator/requests?limit=1&page=2').set(op1.authHeader);
    expect(paged.body.data.meta).toMatchObject({ page: 2, limit: 1, total: 1, totalPages: 1, hasNextPage: false, hasPreviousPage: true });
  });

  it('schedules pickup only from APPROVED for the assigned operator', async () => {
    const [admin, operator, customer] = await Promise.all([createAdmin(), createOperator(), createCustomer()]);
    const cat = await seedCategory();
    const area = await seedArea();
    const req = await createRequestViaApi(customer, { categoryIds: [cat._id.toString()], areaId: area._id.toString() });
    await approveRequestViaApi(admin, req.id, operator.id);

    const pastDate = await request(BASE_URL)
      .patch(`/api/operator/requests/${req.id}/schedule`)
      .set(operator.authHeader)
      .send({ confirmedDate: '2020-01-01', confirmedTimeSlot: 'MORNING' });
    expect(pastDate.status).toBe(422);

    const badSlot = await request(BASE_URL)
      .patch(`/api/operator/requests/${req.id}/schedule`)
      .set(operator.authHeader)
      .send({ confirmedDate: futureDate(2), confirmedTimeSlot: 'MIDNIGHT' });
    expect(badSlot.status).toBe(422);

    const date = futureDate(3);
    const scheduled = await request(BASE_URL)
      .patch(`/api/operator/requests/${req.id}/schedule`)
      .set(operator.authHeader)
      .send({ confirmedDate: date, confirmedTimeSlot: 'EVENING' });
    expect(scheduled.status).toBe(200);
    expect(scheduled.body.data.request.status).toBe('SCHEDULED');
    expect(scheduled.body.data.request.pickup.confirmedTimeSlot).toBe('EVENING');
    expect(scheduled.body.data.request.pickup.confirmedDate).toContain(date);

    const notif = await NotificationModel.findOne({ recipientId: customer.id, type: 'PICKUP_SCHEDULED' });
    expect(notif).toBeTruthy();
    expect(notif?.requestId?.toString()).toBe(req.id);

    const second = await request(BASE_URL)
      .patch(`/api/operator/requests/${req.id}/schedule`)
      .set(operator.authHeader)
      .send({ confirmedDate: date, confirmedTimeSlot: 'MORNING' });
    expect(second.status).toBe(409);
  });

  it('records collection, validates weights/categories and computes final fee from saved snapshots', async () => {
    const { admin: _admin, operator, customer, plastic, paper, req } = await setupAssignedScheduledRequest();

    // Change category price after request creation: final fee must still use the snapshot.
    await WasteCategoryModel.updateOne({ _id: plastic._id }, { $set: { pricePerKg: 99999 } });
    await WasteCategoryModel.updateOne({ _id: paper._id }, { $set: { pricePerKg: 1 } });

    const unrequested = await seedCategory({ name: 'Unrequested Glass' });

    const missingCategory = await request(BASE_URL)
      .patch(`/api/operator/requests/${req.id}/collection`)
      .set(operator.authHeader)
      .send({ items: [{ categoryId: plastic._id.toString(), actualWeight: 1800 }] });
    expect(missingCategory.status).toBe(422);

    const extraCategory = await request(BASE_URL)
      .patch(`/api/operator/requests/${req.id}/collection`)
      .set(operator.authHeader)
      .send({
        items: [
          { categoryId: plastic._id.toString(), actualWeight: 1800 },
          { categoryId: paper._id.toString(), actualWeight: 1200 },
          { categoryId: unrequested._id.toString(), actualWeight: 1000 },
        ],
      });
    expect(extraCategory.status).toBe(422);

    const badWeight = await request(BASE_URL)
      .patch(`/api/operator/requests/${req.id}/collection`)
      .set(operator.authHeader)
      .send({
        items: [
          { categoryId: plastic._id.toString(), actualWeight: -5 },
          { categoryId: paper._id.toString(), actualWeight: 1200 },
        ],
      });
    expect(badWeight.status).toBe(422);

    const clientFee = await request(BASE_URL)
      .patch(`/api/operator/requests/${req.id}/collection`)
      .set(operator.authHeader)
      .send({
        items: [
          { categoryId: plastic._id.toString(), actualWeight: 1800 },
          { categoryId: paper._id.toString(), actualWeight: 1200 },
        ],
        finalFee: 1,
      });
    expect(clientFee.status).toBe(422);

    const futureCollectionDate = futureDate(2);
    const futureDateRes = await request(BASE_URL)
      .patch(`/api/operator/requests/${req.id}/collection`)
      .set(operator.authHeader)
      .send({
        items: [
          { categoryId: plastic._id.toString(), actualWeight: 1800 },
          { categoryId: paper._id.toString(), actualWeight: 1200 },
        ],
        collectionDate: futureCollectionDate,
      });
    expect(futureDateRes.status).toBe(422);

    const collected = await request(BASE_URL)
      .patch(`/api/operator/requests/${req.id}/collection`)
      .set(operator.authHeader)
      .send({
        items: [
          { categoryId: plastic._id.toString(), actualWeight: 1800 },
          { categoryId: paper._id.toString(), actualWeight: 1200 },
        ],
        collectionNotes: 'All items collected',
      });
    expect(collected.status).toBe(200);
    const body = collected.body.data.request;
    // plastic: 1800 * 4500/1000 = 8100; paper: 1200 * 2500/1000 = 3000; total 11100.
    expect(body.finalFee).toBe(11100);
    expect(body.status).toBe('AWAITING_PAYMENT');
    expect(body.paymentStatus).toBe('UNPAID');
    expect(body.collectionNotes).toBe('All items collected');
    expect(body.items[0]).toMatchObject({ actualWeight: 1800, savedUnitPrice: 4500, actualLineFee: 8100 });
    expect(body.items[1]).toMatchObject({ actualWeight: 1200, savedUnitPrice: 2500, actualLineFee: 3000 });
    expect(body.timeline.map((t: any) => t.status)).toEqual([
      'REQUESTED',
      'APPROVED',
      'SCHEDULED',
      'COLLECTED',
      'AWAITING_PAYMENT',
    ]);
    const notif = await NotificationModel.findOne({ recipientId: customer.id, type: 'WASTE_COLLECTED' });
    expect(notif).toBeTruthy();

    // Collection cannot be recorded twice.
    const secondCollection = await request(BASE_URL)
      .patch(`/api/operator/requests/${req.id}/collection`)
      .set(operator.authHeader)
      .send({
        items: [
          { categoryId: plastic._id.toString(), actualWeight: 1800 },
          { categoryId: paper._id.toString(), actualWeight: 1200 },
        ],
      });
    expect(secondCollection.status).toBe(409);
  });

  it('rejects collection before scheduling', async () => {
    const [admin, operator, customer] = await Promise.all([createAdmin(), createOperator(), createCustomer()]);
    const cat = await seedCategory();
    const area = await seedArea();
    const req = await createRequestViaApi(customer, { categoryIds: [cat._id.toString()], areaId: area._id.toString() });
    await approveRequestViaApi(admin, req.id, operator.id);
    const res = await request(BASE_URL)
      .patch(`/api/operator/requests/${req.id}/collection`)
      .set(operator.authHeader)
      .send({ items: [{ categoryId: cat._id.toString(), actualWeight: 1000 }] });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('INVALID_TRANSITION');
  });

  it('recycling is only allowed after verified payment and records reconcile to collected weights', async () => {
    const { operator, customer, plastic, paper, req } = await setupAssignedScheduledRequest();
    const collected = await collectViaApi(operator, req.id, [
      { categoryId: plastic._id.toString(), actualWeight: 1800 },
      { categoryId: paper._id.toString(), actualWeight: 1200 },
    ]);
    expect(collected.status).toBe('AWAITING_PAYMENT');

    // Not paid yet: recycling must be rejected.
    const beforePaid = await request(BASE_URL)
      .patch(`/api/operator/requests/${req.id}/recycling`)
      .set(operator.authHeader)
      .send({
        records: [
          { categoryId: plastic._id.toString(), recyclableWeight: 1500, nonRecyclableWeight: 300 },
        ],
      });
    expect(beforePaid.status).toBe(409);
    expect(beforePaid.body.code).toBe('INVALID_TRANSITION');

    await payRequestViaApi(customer, req.id);

    // GET /api/operator/recycling lists the paid request with progress.
    const list = await request(BASE_URL).get('/api/operator/recycling').set(operator.authHeader);
    expect(list.status).toBe(200);
    expect(list.body.data.items).toHaveLength(1);
    expect(list.body.data.items[0].recycling).toMatchObject({
      categoriesRequested: 2,
      recordedCategories: 0,
      processedCategories: 0,
      allProcessed: false,
    });

    // Inconsistent weights rejected.
    const mismatch = await request(BASE_URL)
      .patch(`/api/operator/requests/${req.id}/recycling`)
      .set(operator.authHeader)
      .send({
        records: [{ categoryId: plastic._id.toString(), recyclableWeight: 1000, nonRecyclableWeight: 100 }],
      });
    expect(mismatch.status).toBe(422);

    // Category not in request rejected.
    const foreignCat = await seedCategory({ name: 'Glass' });
    const foreign = await request(BASE_URL)
      .patch(`/api/operator/requests/${req.id}/recycling`)
      .set(operator.authHeader)
      .send({ records: [{ categoryId: foreignCat._id.toString(), recyclableWeight: 100, nonRecyclableWeight: 0 }] });
    expect(foreign.status).toBe(422);

    // Duplicate categories in one submission rejected.
    const duplicate = await request(BASE_URL)
      .patch(`/api/operator/requests/${req.id}/recycling`)
      .set(operator.authHeader)
      .send({
        records: [
          { categoryId: plastic._id.toString(), recyclableWeight: 1500, nonRecyclableWeight: 300 },
          { categoryId: plastic._id.toString(), recyclableWeight: 1500, nonRecyclableWeight: 300 },
        ],
      });
    expect(duplicate.status).toBe(422);

    // Arbitrary processing status rejected.
    const badStatus = await request(BASE_URL)
      .patch(`/api/operator/requests/${req.id}/recycling`)
      .set(operator.authHeader)
      .send({
        records: [
          {
            categoryId: plastic._id.toString(),
            recyclableWeight: 1500,
            nonRecyclableWeight: 300,
            processingStatus: 'DONE',
          },
        ],
      });
    expect(badStatus.status).toBe(422);

    // Inactive center rejected.
    const inactiveCenter = await seedCenter({ status: 'INACTIVE' });
    const badCenter = await request(BASE_URL)
      .patch(`/api/operator/requests/${req.id}/recycling`)
      .set(operator.authHeader)
      .send({
        records: [
          {
            categoryId: plastic._id.toString(),
            recyclableWeight: 1500,
            nonRecyclableWeight: 300,
            recyclingCenterId: inactiveCenter._id.toString(),
          },
        ],
      });
    expect(badCenter.status).toBe(422);

    const activeCenter = await seedCenter();

    // Save plastic record as PENDING first.
    const pending = await request(BASE_URL)
      .patch(`/api/operator/requests/${req.id}/recycling`)
      .set(operator.authHeader)
      .send({
        records: [
          {
            categoryId: plastic._id.toString(),
            actualWeight: 1800,
            recyclableWeight: 1500,
            nonRecyclableWeight: 300,
            recyclingCenterId: activeCenter._id.toString(),
            processingNotes: 'Sorted PET',
            processingStatus: 'PENDING',
          },
        ],
      });
    expect(pending.status).toBe(200);
    expect(pending.body.data.request.recycling.records).toHaveLength(1);
    expect(pending.body.data.request.recycling.records[0]).toMatchObject({
      categoryId: plastic._id.toString(),
      recyclableWeight: 1500,
      nonRecyclableWeight: 300,
      processingStatus: 'PENDING',
      processingNotes: 'Sorted PET',
      recyclingCenter: { id: activeCenter._id.toString() },
    });

    // Complete fails while paper has no record and plastic is PENDING.
    const earlyComplete = await request(BASE_URL)
      .patch(`/api/operator/requests/${req.id}/complete`)
      .set(operator.authHeader);
    expect(earlyComplete.status).toBe(409);
    expect(earlyComplete.body.code).toBe('INVALID_TRANSITION');

    // Upgrade plastic to PROCESSED and create paper PROCESSED.
    const processed = await request(BASE_URL)
      .patch(`/api/operator/requests/${req.id}/recycling`)
      .set(operator.authHeader)
      .send({
        records: [
          {
            categoryId: plastic._id.toString(),
            recyclableWeight: 1500,
            nonRecyclableWeight: 300,
            recyclingCenterId: activeCenter._id.toString(),
            processingNotes: 'Sorted PET',
            processingStatus: 'PROCESSED',
          },
          {
            categoryId: paper._id.toString(),
            recyclableWeight: 1000,
            nonRecyclableWeight: 200,
            recyclingCenterId: activeCenter._id.toString(),
            processingStatus: 'PROCESSED',
          },
        ],
      });
    expect(processed.status).toBe(200);
    const rec = processed.body.data.request.recycling;
    expect(rec.summary).toMatchObject({
      totalCategories: 2,
      recordedCategories: 2,
      processedCategories: 2,
      allProcessed: true,
      totalRecyclableWeight: 2500,
      totalNonRecyclableWeight: 500,
    });

    // Processed records are immutable: identical re-submit is idempotent, changed values conflict, reverting conflicts.
    const identical = await request(BASE_URL)
      .patch(`/api/operator/requests/${req.id}/recycling`)
      .set(operator.authHeader)
      .send({
        records: [
          {
            categoryId: plastic._id.toString(),
            recyclableWeight: 1500,
            nonRecyclableWeight: 300,
            recyclingCenterId: activeCenter._id.toString(),
            processingNotes: 'Sorted PET',
            processingStatus: 'PROCESSED',
          },
        ],
      });
    expect(identical.status).toBe(200);

    const changed = await request(BASE_URL)
      .patch(`/api/operator/requests/${req.id}/recycling`)
      .set(operator.authHeader)
      .send({
        records: [
          { categoryId: plastic._id.toString(), recyclableWeight: 1400, nonRecyclableWeight: 400, processingStatus: 'PROCESSED' },
        ],
      });
    expect(changed.status).toBe(409);

    const revert = await request(BASE_URL)
      .patch(`/api/operator/requests/${req.id}/recycling`)
      .set(operator.authHeader)
      .send({
        records: [
          {
            categoryId: plastic._id.toString(),
            recyclableWeight: 1500,
            nonRecyclableWeight: 300,
            recyclingCenterId: activeCenter._id.toString(),
            processingNotes: 'Sorted PET',
            processingStatus: 'PENDING',
          },
        ],
      });
    expect(revert.status).toBe(409);

    // Recycling is visible to customer and admin details.
    const customerDetail = await request(BASE_URL).get(`/api/customer/requests/${req.id}`).set(customer.authHeader);
    expect(customerDetail.body.data.request.recycling.summary).toMatchObject({ allProcessed: true, processedCategories: 2 });
    expect(customerDetail.body.data.request.recycling.records[0].recyclingCenter.name).toBe(activeCenter.name);

    const complete = await request(BASE_URL)
      .patch(`/api/operator/requests/${req.id}/complete`)
      .set(operator.authHeader);
    expect(complete.status).toBe(200);
    expect(complete.body.data.request.status).toBe('COMPLETED');
    expect(complete.body.data.request.timeline.at(-1).status).toBe('COMPLETED');
    const completedNotif = await NotificationModel.findOne({ recipientId: customer.id, type: 'RECYCLING_COMPLETED' });
    expect(completedNotif).toBeTruthy();

    // Recycling cannot be edited after completion.
    const afterComplete = await request(BASE_URL)
      .patch(`/api/operator/requests/${req.id}/recycling`)
      .set(operator.authHeader)
      .send({
        records: [
          {
            categoryId: paper._id.toString(),
            recyclableWeight: 1000,
            nonRecyclableWeight: 200,
            recyclingCenterId: activeCenter._id.toString(),
            processingStatus: 'PROCESSED',
          },
        ],
      });
    expect(afterComplete.status).toBe(409);

    // Completing again fails.
    const completeAgain = await request(BASE_URL)
      .patch(`/api/operator/requests/${req.id}/complete`)
      .set(operator.authHeader);
    expect(completeAgain.status).toBe(409);
  });

  it('cannot complete a paid request when a category is still PENDING', async () => {
    const { operator, customer, plastic, paper, req } = await makePaidRequest();
    const center = await seedCenter();
    await request(BASE_URL)
      .patch(`/api/operator/requests/${req.id}/recycling`)
      .set(operator.authHeader)
      .send({
        records: [
          { categoryId: plastic._id.toString(), recyclableWeight: 1500, nonRecyclableWeight: 300, processingStatus: 'PROCESSED' },
          {
            categoryId: paper._id.toString(),
            recyclableWeight: 1000,
            nonRecyclableWeight: 200,
            recyclingCenterId: center._id.toString(),
            processingStatus: 'PENDING',
          },
        ],
      });
    const complete = await request(BASE_URL).patch(`/api/operator/requests/${req.id}/complete`).set(operator.authHeader);
    expect(complete.status).toBe(409);
    expect(complete.body.code).toBe('INVALID_TRANSITION');
    const detail = await request(BASE_URL).get(`/api/customer/requests/${req.id}`).set(customer.authHeader);
    expect(detail.status).toBe(200);
    expect(detail.body.data.request.status).toBe('PAID');
  });
});
