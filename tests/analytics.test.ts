import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { lastNMonths, todayInTimeZone } from '../src/common/utils/dates.js';
import { toObjectId } from '../src/common/utils/mongo.js';
import { PaymentModel } from '../src/modules/payments/payment.model.js';
import { RecyclingRecordModel } from '../src/modules/recycling/recycling-record.model.js';
import {
  BASE_URL,
  approveRequestViaApi,
  clearDatabase,
  collectViaApi,
  createAdmin,
  createCustomer,
  createOperator,
  createRequestViaApi,
  createUser,
  payRequestViaApi,
  scheduleViaApi,
  seedArea,
  seedCategory,
  seedCenter,
  startTestServer,
  stopTestServer,
} from './helpers/app.js';

const TZ = 'Asia/Dhaka';

function monthDate(months: string[], index: number, currentDate: string): string {
  return index === months.length - 1 ? currentDate : `${months[index]}-10`;
}

function seriesMap(series: any[]): Map<string, any> {
  return new Map(series.map((row) => [row.month, row]));
}

describe('Analytics and dashboards (role-scoped aggregations)', () => {
  beforeAll(async () => {
    await startTestServer();
  });
  afterAll(async () => {
    await stopTestServer();
  });
  beforeEach(async () => {
    await clearDatabase();
  });

  it('computes accurate role-scoped metrics from real workflows, verified payments and processed recycling records', async () => {
    const months = lastNMonths(12, TZ);
    const currentDate = todayInTimeZone(TZ);
    expect(months).toHaveLength(12);
    expect(months[11]).toBe(currentDate.slice(0, 7));

    const [admin, op1, op2, cust1, cust2] = await Promise.all([
      createAdmin(),
      createOperator({ name: 'Operator One' }),
      createOperator({ name: 'Operator Two' }),
      createCustomer({ name: 'Customer One' }),
      createCustomer({ name: 'Customer Two' }),
    ]);
    const plastic = await seedCategory({ name: 'Plastic', pricePerKg: 4500 });
    const paper = await seedCategory({ name: 'Paper', pricePerKg: 2500 });
    const areaA = await seedArea({ areaName: 'Dhanmondi', cityOrDistrict: 'Dhaka' });
    const areaB = await seedArea({ areaName: 'Uttara', cityOrDistrict: 'Dhaka' });
    const center1 = await seedCenter({ name: 'Center One' });
    const center2 = await seedCenter({ name: 'Center Two' });

    // ------------------------------------------------------------------
    // Request A: cust1 + op1 -> COMPLETED, PAID (11100), fully recycled.
    // Plastic: 1800g actual (1300 recyclable / 500 non) at 4500/kg = 8100
    // Paper:   1200g actual (1000 recyclable / 200 non) at 2500/kg = 3000
    // ------------------------------------------------------------------
    const reqA = await createRequestViaApi(cust1, {
      categoryIds: [plastic._id.toString(), paper._id.toString()],
      weights: [2000, 1000],
      areaId: areaA._id.toString(),
    });
    await approveRequestViaApi(admin, reqA.id, op1.id);
    await scheduleViaApi(op1, reqA.id);
    const collectedA = await collectViaApi(
      op1,
      reqA.id,
      [
        { categoryId: plastic._id.toString(), actualWeight: 1800 },
        { categoryId: paper._id.toString(), actualWeight: 1200 },
      ],
      monthDate(months, 11, currentDate),
    );
    expect(collectedA.finalFee).toBe(11100);
    const paymentA = await payRequestViaApi(cust1, reqA.id);
    // Move the verified payment into last month for monthly revenue verification.
    const paidAt = new Date(`${months[10]}-10T06:00:00.000Z`);
    await PaymentModel.updateOne({ transactionId: paymentA.transactionId }, { $set: { paidAt } });

    const recyclingRes = await request(BASE_URL)
      .patch(`/api/operator/requests/${reqA.id}/recycling`)
      .set(op1.authHeader)
      .send({
        records: [
          {
            categoryId: plastic._id.toString(),
            recyclableWeight: 1300,
            nonRecyclableWeight: 500,
            recyclingCenterId: center1._id.toString(),
            processingStatus: 'PROCESSED',
            processingNotes: 'PET flakes recovered',
          },
          {
            categoryId: paper._id.toString(),
            recyclableWeight: 1000,
            nonRecyclableWeight: 200,
            recyclingCenterId: center2._id.toString(),
            processingStatus: 'PROCESSED',
          },
        ],
      });
    expect(recyclingRes.status).toBe(200);
    const completeA = await request(BASE_URL)
      .patch(`/api/operator/requests/${reqA.id}/complete`)
      .set(op1.authHeader)
      .send({});
    expect(completeA.status).toBe(200);
    expect(completeA.body.data.request.status).toBe('COMPLETED');

    // ------------------------------------------------------------------
    // Request B: cust1 + op2 -> AWAITING_PAYMENT, collected 2 months ago.
    // Plastic actual 1500g at 4500/kg = 6750 (unpaid). Add a FAILED payment
    // attempt and a PENDING recycling record that must NOT be counted.
    // ------------------------------------------------------------------
    const reqB = await createRequestViaApi(cust1, {
      categoryIds: [plastic._id.toString()],
      weights: [1000],
      areaId: areaA._id.toString(),
    });
    await approveRequestViaApi(admin, reqB.id, op2.id);
    await scheduleViaApi(op2, reqB.id);
    const collectedB = await collectViaApi(
      op2,
      reqB.id,
      [{ categoryId: plastic._id.toString(), actualWeight: 1500 }],
      monthDate(months, 9, currentDate),
    );
    expect(collectedB.finalFee).toBe(6750);
    expect(collectedB.paymentStatus).toBe('UNPAID');
    await PaymentModel.create({
      requestId: toObjectId(reqB.id),
      customerId: toObjectId(cust1.id),
      transactionId: 'LWFAILEDTEST001',
      amount: 99999,
      currency: 'BDT',
      status: 'FAILED',
      failureReason: 'Simulated failure',
      idempotencyKey: 'failed-attempt-key-001',
    });
    await RecyclingRecordModel.create({
      requestId: toObjectId(reqB.id),
      categoryId: plastic._id,
      operatorId: toObjectId(op2.id),
      actualWeight: 1500,
      recyclableWeight: 1500,
      nonRecyclableWeight: 0,
      recyclingCenterId: center1._id,
      processingStatus: 'PENDING',
    });

    // ------------------------------------------------------------------
    // Request C: cust2 + op1 -> APPROVED only (no collection).
    // Request D: cust2 + op2 -> AWAITING_PAYMENT, collected 11 months ago.
    //            Paper actual 800g at 2500/kg = 2000 (unpaid).
    // Request E: cust1 -> REQUESTED only, unassigned.
    // ------------------------------------------------------------------
    const reqC = await createRequestViaApi(cust2, {
      categoryIds: [plastic._id.toString()],
      areaId: areaA._id.toString(),
    });
    await approveRequestViaApi(admin, reqC.id, op1.id);

    const reqD = await createRequestViaApi(cust2, {
      categoryIds: [paper._id.toString()],
      weights: [2000],
      areaId: areaB._id.toString(),
    });
    await approveRequestViaApi(admin, reqD.id, op2.id);
    await scheduleViaApi(op2, reqD.id);
    const collectedD = await collectViaApi(
      op2,
      reqD.id,
      [{ categoryId: paper._id.toString(), actualWeight: 800 }],
      monthDate(months, 0, currentDate),
    );
    expect(collectedD.finalFee).toBe(2000);

    const reqE = await createRequestViaApi(cust1, {
      categoryIds: [paper._id.toString()],
      areaId: areaA._id.toString(),
    });
    expect(reqE.status).toBe('REQUESTED');

    // ============================ ADMIN =================================
    const adminAnalytics = await request(BASE_URL).get('/api/admin/analytics').set(admin.authHeader);
    expect(adminAnalytics.status).toBe(200);
    expect(adminAnalytics.body.success).toBe(true);
    const aa = adminAnalytics.body.data.analytics;

    expect(aa.totals).toEqual({
      totalRequests: 5,
      totalWasteCollectedGrams: 5300,
      totalVerifiedRevenueMinor: 11100,
    });

    // Status distribution zero-filled across all 9 statuses.
    expect(aa.requestStatusDistribution).toHaveLength(9);
    const statusCount = (arr: Array<{ status: string; count: number }>, s: string) =>
      arr.find((r) => r.status === s)?.count;
    expect(statusCount(aa.requestStatusDistribution, 'REQUESTED')).toBe(1);
    expect(statusCount(aa.requestStatusDistribution, 'APPROVED')).toBe(1);
    expect(statusCount(aa.requestStatusDistribution, 'AWAITING_PAYMENT')).toBe(2);
    expect(statusCount(aa.requestStatusDistribution, 'COMPLETED')).toBe(1);
    for (const s of ['REJECTED', 'SCHEDULED', 'COLLECTED', 'PAID', 'CANCELLED']) {
      expect(statusCount(aa.requestStatusDistribution, s), s).toBe(0);
    }

    // Waste by category: actual collected weights only (estimated weights never used).
    expect(aa.wasteByCategory).toEqual([
      { categoryId: plastic._id.toString(), categoryName: 'Plastic', totalWeightGrams: 3300, requests: 2 },
      { categoryId: paper._id.toString(), categoryName: 'Paper', totalWeightGrams: 2000, requests: 2 },
    ]);

    // Only PROCESSED recycling records count; PENDING record for B is excluded.
    expect(aa.recycledVsNonRecycled).toEqual({
      recycledWeightGrams: 2300,
      nonRecycledWeightGrams: 700,
      totalProcessedWeightGrams: 3000,
      processedRecords: 2,
    });

    // Monthly waste collection: 12 zero-filled months, grouped by collectionDate in Asia/Dhaka.
    expect(aa.monthlyWasteCollection).toHaveLength(12);
    expect(aa.monthlyWasteCollection.map((m: any) => m.month)).toEqual(months);
    const wasteByMonth = seriesMap(aa.monthlyWasteCollection);
    expect(wasteByMonth.get(months[11])).toEqual({ month: months[11], totalWeightGrams: 3000, requests: 1 });
    expect(wasteByMonth.get(months[9])).toEqual({ month: months[9], totalWeightGrams: 1500, requests: 1 });
    expect(wasteByMonth.get(months[0])).toEqual({ month: months[0], totalWeightGrams: 800, requests: 1 });
    for (const idx of [1, 2, 3, 4, 5, 6, 7, 8, 10]) {
      expect(wasteByMonth.get(months[idx])).toEqual({ month: months[idx], totalWeightGrams: 0, requests: 0 });
    }

    // Monthly revenue: only PAID payments grouped by paidAt; FAILED 99999 is never revenue.
    expect(aa.monthlyRevenue).toHaveLength(12);
    expect(aa.monthlyRevenue.map((m: any) => m.month)).toEqual(months);
    const revByMonth = seriesMap(aa.monthlyRevenue);
    expect(revByMonth.get(months[10])).toEqual({ month: months[10], revenueMinor: 11100, payments: 1 });
    for (const idx of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 11]) {
      expect(revByMonth.get(months[idx])).toEqual({ month: months[idx], revenueMinor: 0, payments: 0 });
    }

    // Area-wise collection (collected requests only).
    expect(aa.areaWiseCollection).toEqual([
      {
        areaId: areaA._id.toString(),
        areaName: 'Dhanmondi',
        cityOrDistrict: 'Dhaka',
        totalWeightGrams: 4500,
        requests: 2,
      },
      {
        areaId: areaB._id.toString(),
        areaName: 'Uttara',
        cityOrDistrict: 'Dhaka',
        totalWeightGrams: 800,
        requests: 1,
      },
    ]);

    // Recycling center performance (PROCESSED records only).
    expect(aa.recyclingCenterPerformance).toEqual([
      {
        recyclingCenterId: center1._id.toString(),
        name: 'Center One',
        location: 'Dhaka, Bangladesh',
        isDemoData: true,
        recyclableWeightGrams: 1300,
        nonRecycledWeightGrams: 500,
        totalProcessedWeightGrams: 1800,
        processedRecords: 1,
      },
      {
        recyclingCenterId: center2._id.toString(),
        name: 'Center Two',
        location: 'Dhaka, Bangladesh',
        isDemoData: true,
        recyclableWeightGrams: 1000,
        nonRecycledWeightGrams: 200,
        totalProcessedWeightGrams: 1200,
        processedRecords: 1,
      },
    ]);

    // Admin dashboard.
    const adminDashboard = await request(BASE_URL).get('/api/admin/dashboard').set(admin.authHeader);
    expect(adminDashboard.status).toBe(200);
    const ad = adminDashboard.body.data.dashboard;
    expect(ad).toMatchObject({
      totalCustomers: 2,
      totalOperators: 2,
      totalCollectionRequests: 5,
      pendingRequests: 2,
      scheduledPickups: 0,
      completedRequests: 1,
      totalWasteCollectedGrams: 5300,
      totalRecycledWasteGrams: 2300,
      totalRevenueMinor: 11100,
    });
    expect(ad.charts.monthlyCollectionRequests).toEqual(aa.monthlyWasteCollection);
    expect(ad.charts.monthlyRevenue).toEqual(aa.monthlyRevenue);
    expect(ad.charts.wasteCategoryDistribution).toEqual(aa.wasteByCategory);
    expect(ad.charts.recycledVsNonRecycled).toEqual(aa.recycledVsNonRecycled);
    expect(ad.charts.requestStatusDistribution).toEqual(aa.requestStatusDistribution);

    // ============================ OPERATOR 1 ============================
    // Assigned: A (COMPLETED) and C (APPROVED). Collected weight: 3000. Revenue: 11100.
    const op1AnalyticsRes = await request(BASE_URL).get('/api/operator/analytics').set(op1.authHeader);
    expect(op1AnalyticsRes.status).toBe(200);
    const o1a = op1AnalyticsRes.body.data.analytics;
    expect(o1a.totals).toEqual({ totalAssignedRequests: 2, totalCollectedWeightGrams: 3000 });
    expect(o1a.wasteByCategory).toEqual([
      { categoryId: plastic._id.toString(), categoryName: 'Plastic', totalWeightGrams: 1800, requests: 1 },
      { categoryId: paper._id.toString(), categoryName: 'Paper', totalWeightGrams: 1200, requests: 1 },
    ]);
    expect(o1a.recycledVsNonRecycled).toEqual({
      recycledWeightGrams: 2300,
      nonRecycledWeightGrams: 700,
      totalProcessedWeightGrams: 3000,
      processedRecords: 2,
    });
    expect(seriesMap(o1a.monthlyWasteCollection).get(months[9])).toEqual({
      month: months[9],
      totalWeightGrams: 0,
      requests: 0,
    });
    expect(seriesMap(o1a.monthlyWasteCollection).get(months[11])?.totalWeightGrams).toBe(3000);
    expect(seriesMap(o1a.monthlyRevenue).get(months[10])).toEqual({
      month: months[10],
      revenueMinor: 11100,
      payments: 1,
    });
    expect(o1a.areaWiseCollection).toHaveLength(1);
    expect(o1a.areaWiseCollection[0]).toMatchObject({ areaName: 'Dhanmondi', totalWeightGrams: 3000, requests: 1 });
    expect(o1a.recyclingCenterPerformance).toHaveLength(2);
    expect(statusCount(o1a.requestStatusDistribution, 'COMPLETED')).toBe(1);
    expect(statusCount(o1a.requestStatusDistribution, 'APPROVED')).toBe(1);

    const op1Dashboard = await request(BASE_URL).get('/api/operator/dashboard').set(op1.authHeader);
    expect(op1Dashboard.status).toBe(200);
    expect(op1Dashboard.body.data.dashboard).toMatchObject({
      totalAssignedRequests: 2,
      newAssignedRequests: 1,
      scheduledPickups: 0,
      collectedRequests: 1,
      completedRequests: 1,
      totalCollectedWasteWeightGrams: 3000,
      collectionStatistics: {
        totalAssignedRequests: 2,
        newAssignedRequests: 1,
        scheduledPickups: 0,
        collectedRequests: 1,
        completedRequests: 1,
        totalCollectedWeightGrams: 3000,
        averageCollectedWeightGrams: 3000,
        recycledWeightGrams: 2300,
        nonRecycledWeightGrams: 700,
      },
    });

    // ============================ OPERATOR 2 ============================
    // Assigned: B and D (both AWAITING_PAYMENT, unpaid). Collected weight 2300, revenue 0.
    const op2AnalyticsRes = await request(BASE_URL).get('/api/operator/analytics').set(op2.authHeader);
    expect(op2AnalyticsRes.status).toBe(200);
    const o2a = op2AnalyticsRes.body.data.analytics;
    expect(o2a.totals).toEqual({ totalAssignedRequests: 2, totalCollectedWeightGrams: 2300 });
    expect(o2a.wasteByCategory).toEqual([
      { categoryId: plastic._id.toString(), categoryName: 'Plastic', totalWeightGrams: 1500, requests: 1 },
      { categoryId: paper._id.toString(), categoryName: 'Paper', totalWeightGrams: 800, requests: 1 },
    ]);
    expect(o2a.recycledVsNonRecycled).toEqual({
      recycledWeightGrams: 0,
      nonRecycledWeightGrams: 0,
      totalProcessedWeightGrams: 0,
      processedRecords: 0,
    });
    expect(o2a.monthlyRevenue.every((m: any) => m.revenueMinor === 0 && m.payments === 0)).toBe(true);
    expect(seriesMap(o2a.monthlyWasteCollection).get(months[11])?.totalWeightGrams).toBe(0);
    expect(seriesMap(o2a.monthlyWasteCollection).get(months[9])?.totalWeightGrams).toBe(1500);
    expect(seriesMap(o2a.monthlyWasteCollection).get(months[0])?.totalWeightGrams).toBe(800);
    expect(o2a.areaWiseCollection).toEqual([
      {
        areaId: areaA._id.toString(),
        areaName: 'Dhanmondi',
        cityOrDistrict: 'Dhaka',
        totalWeightGrams: 1500,
        requests: 1,
      },
      {
        areaId: areaB._id.toString(),
        areaName: 'Uttara',
        cityOrDistrict: 'Dhaka',
        totalWeightGrams: 800,
        requests: 1,
      },
    ]);
    expect(o2a.recyclingCenterPerformance).toEqual([]);

    const op2Dashboard = await request(BASE_URL).get('/api/operator/dashboard').set(op2.authHeader);
    expect(op2Dashboard.body.data.dashboard).toMatchObject({
      totalAssignedRequests: 2,
      newAssignedRequests: 0,
      scheduledPickups: 0,
      collectedRequests: 2,
      completedRequests: 0,
      totalCollectedWasteWeightGrams: 2300,
      collectionStatistics: {
        averageCollectedWeightGrams: 1150,
        recycledWeightGrams: 0,
        nonRecycledWeightGrams: 0,
      },
    });

    // ============================ CUSTOMER 1 ============================
    // Own requests: A (COMPLETED), B (AWAITING_PAYMENT), E (REQUESTED).
    const c1AnalyticsRes = await request(BASE_URL).get('/api/customer/analytics').set(cust1.authHeader);
    expect(c1AnalyticsRes.status).toBe(200);
    const c1a = c1AnalyticsRes.body.data.analytics;
    expect(c1a.totals).toEqual({
      totalRequests: 3,
      totalWasteCollectedGrams: 4500,
      totalAmountPaidMinor: 11100,
    });
    expect(c1a.wasteByCategory).toEqual([
      { categoryId: plastic._id.toString(), categoryName: 'Plastic', totalWeightGrams: 3300, requests: 2 },
      { categoryId: paper._id.toString(), categoryName: 'Paper', totalWeightGrams: 1200, requests: 1 },
    ]);
    expect(c1a.recycledVsNonRecycled).toEqual({
      recycledWeightGrams: 2300,
      nonRecycledWeightGrams: 700,
      totalProcessedWeightGrams: 3000,
      processedRecords: 2,
    });
    expect(seriesMap(c1a.monthlyWasteCollection).get(months[11])?.totalWeightGrams).toBe(3000);
    expect(seriesMap(c1a.monthlyWasteCollection).get(months[9])?.totalWeightGrams).toBe(1500);
    expect(seriesMap(c1a.monthlyWasteCollection).get(months[0])?.totalWeightGrams).toBe(0);
    expect(seriesMap(c1a.monthlyRevenue).get(months[10])).toEqual({
      month: months[10],
      revenueMinor: 11100,
      payments: 1,
    });
    expect(c1a.areaWiseCollection).toEqual([
      {
        areaId: areaA._id.toString(),
        areaName: 'Dhanmondi',
        cityOrDistrict: 'Dhaka',
        totalWeightGrams: 4500,
        requests: 2,
      },
    ]);
    expect(c1a.recyclingCenterPerformance).toHaveLength(2);
    expect(statusCount(c1a.requestStatusDistribution, 'REQUESTED')).toBe(1);
    expect(statusCount(c1a.requestStatusDistribution, 'AWAITING_PAYMENT')).toBe(1);
    expect(statusCount(c1a.requestStatusDistribution, 'COMPLETED')).toBe(1);

    const c1Dashboard = await request(BASE_URL).get('/api/customer/dashboard').set(cust1.authHeader);
    expect(c1Dashboard.status).toBe(200);
    const c1d = c1Dashboard.body.data.dashboard;
    expect(c1d).toMatchObject({
      totalRequests: 3,
      pendingRequests: 1,
      scheduledPickups: 0,
      completedCollections: 1,
      totalWasteCollectedGrams: 4500,
      totalAmountPaidMinor: 11100,
    });
    expect(c1d.recentRequests).toHaveLength(3);
    expect(new Set(c1d.recentRequests.map((r: any) => r.id))).toEqual(new Set([reqA.id, reqB.id, reqE.id]));
    // Dashboard only returns the customer's own requests.
    expect(c1d.recentRequests.every((r: any) => r.customerId === cust1.id || r.customer?.id === cust1.id)).toBe(true);

    // ============================ CUSTOMER 2 ============================
    // Own requests: C (APPROVED, no collection) and D (AWAITING_PAYMENT, paper 800g unpaid).
    const c2AnalyticsRes = await request(BASE_URL).get('/api/customer/analytics').set(cust2.authHeader);
    expect(c2AnalyticsRes.status).toBe(200);
    const c2a = c2AnalyticsRes.body.data.analytics;
    expect(c2a.totals).toEqual({
      totalRequests: 2,
      totalWasteCollectedGrams: 800,
      totalAmountPaidMinor: 0,
    });
    expect(c2a.wasteByCategory).toEqual([
      { categoryId: paper._id.toString(), categoryName: 'Paper', totalWeightGrams: 800, requests: 1 },
    ]);
    expect(c2a.recycledVsNonRecycled).toEqual({
      recycledWeightGrams: 0,
      nonRecycledWeightGrams: 0,
      totalProcessedWeightGrams: 0,
      processedRecords: 0,
    });
    expect(c2a.recyclingCenterPerformance).toEqual([]);
    expect(c2a.monthlyRevenue.every((m: any) => m.revenueMinor === 0)).toBe(true);
    expect(seriesMap(c2a.monthlyWasteCollection).get(months[0])?.totalWeightGrams).toBe(800);
    expect(seriesMap(c2a.monthlyWasteCollection).get(months[11])?.totalWeightGrams).toBe(0);
    expect(c2a.areaWiseCollection).toEqual([
      {
        areaId: areaB._id.toString(),
        areaName: 'Uttara',
        cityOrDistrict: 'Dhaka',
        totalWeightGrams: 800,
        requests: 1,
      },
    ]);
    expect(statusCount(c2a.requestStatusDistribution, 'APPROVED')).toBe(1);
    expect(statusCount(c2a.requestStatusDistribution, 'AWAITING_PAYMENT')).toBe(1);
    expect(statusCount(c2a.requestStatusDistribution, 'COMPLETED')).toBe(0);

    const c2Dashboard = await request(BASE_URL).get('/api/customer/dashboard').set(cust2.authHeader);
    expect(c2Dashboard.body.data.dashboard).toMatchObject({
      totalRequests: 2,
      pendingRequests: 1,
      completedCollections: 0,
      totalWasteCollectedGrams: 800,
      totalAmountPaidMinor: 0,
    });
    expect(c2Dashboard.body.data.dashboard.recentRequests.map((r: any) => r.id).sort()).toEqual([reqC.id, reqD.id].sort());
  });

  it('returns zero-filled shapes for an empty dataset and enforces role/password-change restrictions', async () => {
    const months = lastNMonths(12, TZ);
    const [admin, operator, customer] = await Promise.all([createAdmin(), createOperator(), createCustomer()]);

    // Unauthenticated and cross-role access rejected.
    expect((await request(BASE_URL).get('/api/admin/analytics')).status).toBe(401);
    expect((await request(BASE_URL).get('/api/admin/analytics').set(operator.authHeader)).status).toBe(403);
    expect((await request(BASE_URL).get('/api/admin/analytics').set(customer.authHeader)).status).toBe(403);
    expect((await request(BASE_URL).get('/api/admin/dashboard').set(customer.authHeader)).status).toBe(403);
    expect((await request(BASE_URL).get('/api/operator/analytics').set(customer.authHeader)).status).toBe(403);
    expect((await request(BASE_URL).get('/api/operator/analytics').set(admin.authHeader)).status).toBe(403);
    expect((await request(BASE_URL).get('/api/operator/dashboard').set(admin.authHeader)).status).toBe(403);
    expect((await request(BASE_URL).get('/api/customer/analytics').set(operator.authHeader)).status).toBe(403);
    expect((await request(BASE_URL).get('/api/customer/dashboard').set(admin.authHeader)).status).toBe(403);
    expect((await request(BASE_URL).get('/api/customer/analytics')).status).toBe(401);

    // Operator who still has a temporary password is blocked from analytics/dashboard.
    const mustChange = await createUser('OPERATOR', { mustChangePassword: true });
    const blockedAnalytics = await request(BASE_URL).get('/api/operator/analytics').set(mustChange.authHeader);
    expect(blockedAnalytics.status).toBe(403);
    expect(blockedAnalytics.body.errors?.[0]?.reason).toBe('PASSWORD_CHANGE_REQUIRED');
    const blockedDashboard = await request(BASE_URL).get('/api/operator/dashboard').set(mustChange.authHeader);
    expect(blockedDashboard.status).toBe(403);
    expect(blockedDashboard.body.errors?.[0]?.reason).toBe('PASSWORD_CHANGE_REQUIRED');

    // Admin analytics with an empty dataset.
    const adminAnalytics = await request(BASE_URL).get('/api/admin/analytics').set(admin.authHeader);
    expect(adminAnalytics.status).toBe(200);
    expect(adminAnalytics.body).toMatchObject({ success: true, message: 'Analytics retrieved successfully' });
    const aa = adminAnalytics.body.data.analytics;
    expect(aa.totals).toEqual({ totalRequests: 0, totalWasteCollectedGrams: 0, totalVerifiedRevenueMinor: 0 });
    expect(aa.wasteByCategory).toEqual([]);
    expect(aa.recycledVsNonRecycled).toEqual({
      recycledWeightGrams: 0,
      nonRecycledWeightGrams: 0,
      totalProcessedWeightGrams: 0,
      processedRecords: 0,
    });
    expect(aa.areaWiseCollection).toEqual([]);
    expect(aa.recyclingCenterPerformance).toEqual([]);
    expect(aa.monthlyWasteCollection).toEqual(months.map((month) => ({ month, totalWeightGrams: 0, requests: 0 })));
    expect(aa.monthlyRevenue).toEqual(months.map((month) => ({ month, revenueMinor: 0, payments: 0 })));
    expect(aa.requestStatusDistribution).toHaveLength(9);
    expect(aa.requestStatusDistribution.every((r: any) => r.count === 0)).toBe(true);

    const adminDashboard = await request(BASE_URL).get('/api/admin/dashboard').set(admin.authHeader);
    expect(adminDashboard.status).toBe(200);
    expect(adminDashboard.body).toMatchObject({ success: true, message: 'Admin dashboard retrieved successfully' });
    expect(adminDashboard.body.data.dashboard).toMatchObject({
      totalCustomers: 1,
      totalOperators: 2, // the active operator plus the mustChangePassword operator
      totalCollectionRequests: 0,
      pendingRequests: 0,
      scheduledPickups: 0,
      completedRequests: 0,
      totalWasteCollectedGrams: 0,
      totalRecycledWasteGrams: 0,
      totalRevenueMinor: 0,
    });
    expect(adminDashboard.body.data.dashboard.charts.monthlyCollectionRequests).toHaveLength(12);
    expect(adminDashboard.body.data.dashboard.charts.monthlyRevenue).toHaveLength(12);

    // Operator analytics with empty assigned scope.
    const opAnalytics = await request(BASE_URL).get('/api/operator/analytics').set(operator.authHeader);
    expect(opAnalytics.status).toBe(200);
    const oa = opAnalytics.body.data.analytics;
    expect(oa.totals).toEqual({ totalAssignedRequests: 0, totalCollectedWeightGrams: 0 });
    expect(oa.wasteByCategory).toEqual([]);
    expect(oa.monthlyWasteCollection).toHaveLength(12);
    expect(oa.monthlyRevenue).toHaveLength(12);
    expect(oa.areaWiseCollection).toEqual([]);
    expect(oa.recyclingCenterPerformance).toEqual([]);
    expect(oa.requestStatusDistribution).toHaveLength(9);

    const opDashboard = await request(BASE_URL).get('/api/operator/dashboard').set(operator.authHeader);
    expect(opDashboard.status).toBe(200);
    expect(opDashboard.body.data.dashboard).toMatchObject({
      totalAssignedRequests: 0,
      newAssignedRequests: 0,
      scheduledPickups: 0,
      collectedRequests: 0,
      completedRequests: 0,
      totalCollectedWasteWeightGrams: 0,
      collectionStatistics: {
        totalAssignedRequests: 0,
        newAssignedRequests: 0,
        scheduledPickups: 0,
        collectedRequests: 0,
        completedRequests: 0,
        totalCollectedWeightGrams: 0,
        averageCollectedWeightGrams: 0,
        recycledWeightGrams: 0,
        nonRecycledWeightGrams: 0,
      },
    });
    expect(opDashboard.body.data.dashboard.wasteCategoryDistribution).toEqual([]);
    expect(opDashboard.body.data.dashboard.requestStatusDistribution).toHaveLength(9);

    // Customer analytics/dashboard with no requests.
    const custAnalytics = await request(BASE_URL).get('/api/customer/analytics').set(customer.authHeader);
    expect(custAnalytics.status).toBe(200);
    const ca = custAnalytics.body.data.analytics;
    expect(ca.totals).toEqual({ totalRequests: 0, totalWasteCollectedGrams: 0, totalAmountPaidMinor: 0 });
    expect(ca.wasteByCategory).toEqual([]);
    expect(ca.monthlyWasteCollection).toEqual(months.map((month) => ({ month, totalWeightGrams: 0, requests: 0 })));
    expect(ca.monthlyRevenue).toEqual(months.map((month) => ({ month, revenueMinor: 0, payments: 0 })));
    expect(ca.areaWiseCollection).toEqual([]);
    expect(ca.recyclingCenterPerformance).toEqual([]);
    expect(ca.requestStatusDistribution).toHaveLength(9);

    const custDashboard = await request(BASE_URL).get('/api/customer/dashboard').set(customer.authHeader);
    expect(custDashboard.status).toBe(200);
    expect(custDashboard.body.data.dashboard).toMatchObject({
      totalRequests: 0,
      pendingRequests: 0,
      scheduledPickups: 0,
      completedCollections: 0,
      totalWasteCollectedGrams: 0,
      totalAmountPaidMinor: 0,
      recentRequests: [],
    });
    expect(custDashboard.body.data.dashboard.requestStatusOverview).toHaveLength(9);
  });
});
