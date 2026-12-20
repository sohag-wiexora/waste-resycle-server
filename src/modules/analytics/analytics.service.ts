import type { PipelineStage } from 'mongoose';
import {
  COLLECTED_REQUEST_STATUSES,
  CUSTOMER_PENDING_STATUSES,
  REQUEST_STATUSES,
} from '../../common/constants/index.js';
import { lastNMonths } from '../../common/utils/dates.js';
import { toObjectId } from '../../common/utils/mongo.js';
import { env } from '../../config/env.js';
import { countUsersByRole } from '../../auth/user.repository.js';
import { ServiceAreaModel } from '../areas/area.model.js';
import { RecyclingCenterModel } from '../recycling-centers/recycling-center.model.js';
import { RecyclingRecordModel } from '../recycling/recycling-record.model.js';
import { CollectionRequestModel } from '../requests/collection-request.model.js';
import {
  serializeRequestList,
  type RequestDoc,
} from '../requests/request.serializer.js';
import { PaymentModel } from '../payments/payment.model.js';

export type AnalyticsScope =
  | { type: 'ADMIN' }
  | { type: 'OPERATOR'; operatorId: string }
  | { type: 'CUSTOMER'; customerId: string };

const TZ = env.ANALYTICS_TIMEZONE;

function requestScopeMatch(scope: AnalyticsScope): Record<string, unknown> {
  if (scope.type === 'OPERATOR') return { assignedOperatorId: toObjectId(scope.operatorId) };
  if (scope.type === 'CUSTOMER') return { customerId: toObjectId(scope.customerId) };
  return {};
}

/** Payment pipeline stages scoped to the actor; never counts non-PAID payments as revenue. */
function paymentScopeStages(
  scope: AnalyticsScope,
  extraMatch: Record<string, unknown>,
): PipelineStage[] {
  if (scope.type === 'CUSTOMER') {
    return [{ $match: { ...extraMatch, customerId: toObjectId(scope.customerId) } }];
  }
  if (scope.type === 'OPERATOR') {
    return [
      { $match: extraMatch },
      {
        $lookup: {
          from: CollectionRequestModel.collection.name,
          localField: 'requestId',
          foreignField: '_id',
          as: 'collectionRequest',
        },
      },
      { $match: { 'collectionRequest.assignedOperatorId': toObjectId(scope.operatorId) } },
    ];
  }
  return [{ $match: extraMatch }];
}

function recyclingScopeStages(
  scope: AnalyticsScope,
  extraMatch: Record<string, unknown>,
): PipelineStage[] {
  if (scope.type === 'OPERATOR') {
    return [{ $match: { ...extraMatch, operatorId: toObjectId(scope.operatorId) } }];
  }
  if (scope.type === 'CUSTOMER') {
    return [
      { $match: extraMatch },
      {
        $lookup: {
          from: CollectionRequestModel.collection.name,
          localField: 'requestId',
          foreignField: '_id',
          as: 'collectionRequest',
        },
      },
      { $match: { 'collectionRequest.customerId': toObjectId(scope.customerId) } },
    ];
  }
  return [{ $match: extraMatch }];
}

async function getStatusRows(scope: AnalyticsScope): Promise<Array<{ _id: string; count: number }>> {
  return CollectionRequestModel.aggregate<{ _id: string; count: number }>([
    { $match: requestScopeMatch(scope) },
    { $group: { _id: '$status', count: { $sum: 1 } } },
  ]);
}

function zeroFillStatuses(rows: Array<{ _id: string; count: number }>): Array<{ status: string; count: number }> {
  const map = new Map(rows.map((r) => [r._id, r.count]));
  return REQUEST_STATUSES.map((status) => ({ status, count: map.get(status) ?? 0 }));
}

async function getTotalWasteCollectedGrams(scope: AnalyticsScope): Promise<number> {
  const agg = await CollectionRequestModel.aggregate<{ total: number }>([
    {
      $match: {
        ...requestScopeMatch(scope),
        status: { $in: [...COLLECTED_REQUEST_STATUSES] },
      },
    },
    { $unwind: '$items' },
    { $match: { 'items.actualWeight': { $type: 'number' } } },
    { $group: { _id: null, total: { $sum: '$items.actualWeight' } } },
  ]);
  return agg[0]?.total ?? 0;
}

async function getTotalVerifiedRevenueMinor(scope: AnalyticsScope): Promise<number> {
  const agg = await PaymentModel.aggregate<{ total: number }>([
    ...paymentScopeStages(scope, { status: 'PAID' }),
    { $group: { _id: null, total: { $sum: '$amount' } } },
  ]);
  return agg[0]?.total ?? 0;
}

export interface OverviewMetrics {
  totalRequests: number;
  pendingRequests: number;
  scheduledPickups: number;
  completedRequests: number;
  collectedRequests: number;
  totalWasteCollectedGrams: number;
  totalVerifiedRevenueMinor: number;
  requestStatusDistribution: Array<{ status: string; count: number }>;
}

async function getOverviewMetrics(scope: AnalyticsScope): Promise<OverviewMetrics> {
  const [statusRows, totalWasteCollectedGrams, totalVerifiedRevenueMinor] = await Promise.all([
    getStatusRows(scope),
    getTotalWasteCollectedGrams(scope),
    getTotalVerifiedRevenueMinor(scope),
  ]);
  const distribution = zeroFillStatuses(statusRows);
  const countOf = (statuses: readonly string[]) =>
    distribution.filter((row) => statuses.includes(row.status)).reduce((sum, row) => sum + row.count, 0);
  const totalRequests = distribution.reduce((sum, row) => sum + row.count, 0);
  return {
    totalRequests,
    pendingRequests: countOf(CUSTOMER_PENDING_STATUSES),
    scheduledPickups: countOf(['SCHEDULED']),
    completedRequests: countOf(['COMPLETED']),
    collectedRequests: countOf(COLLECTED_REQUEST_STATUSES),
    totalWasteCollectedGrams,
    totalVerifiedRevenueMinor,
    requestStatusDistribution: distribution,
  };
}

export async function getRequestStatusDistribution(
  scope: AnalyticsScope,
): Promise<Array<{ status: string; count: number }>> {
  return zeroFillStatuses(await getStatusRows(scope));
}

/** Total actual collected weight per category (collected requests only). */
export async function getWasteByCategory(
  scope: AnalyticsScope,
): Promise<Array<{ categoryId: string; categoryName: string; totalWeightGrams: number; requests: number }>> {
  const rows = await CollectionRequestModel.aggregate<{
    categoryId: string;
    categoryName: string;
    totalWeightGrams: number;
    requests: number;
  }>([
    {
      $match: {
        ...requestScopeMatch(scope),
        status: { $in: [...COLLECTED_REQUEST_STATUSES] },
      },
    },
    { $unwind: '$items' },
    { $match: { 'items.actualWeight': { $type: 'number' } } },
    {
      $group: {
        _id: '$items.categoryId',
        categoryName: { $first: '$items.categoryNameSnapshot' },
        totalWeightGrams: { $sum: '$items.actualWeight' },
        requestIds: { $addToSet: '$_id' },
      },
    },
    {
      $project: {
        _id: 0,
        categoryId: { $toString: '$_id' },
        categoryName: 1,
        totalWeightGrams: 1,
        requests: { $size: '$requestIds' },
      },
    },
    { $sort: { totalWeightGrams: -1, categoryName: 1 } },
  ]);
  return rows.map((r) => ({
    categoryId: r.categoryId,
    categoryName: r.categoryName,
    totalWeightGrams: r.totalWeightGrams,
    requests: r.requests,
  }));
}

/** Recycled = recyclable weight in PROCESSED records; non-recycled = non-recyclable weight in PROCESSED records. */
export async function getRecycledVsNonRecycled(scope: AnalyticsScope): Promise<{
  recycledWeightGrams: number;
  nonRecycledWeightGrams: number;
  totalProcessedWeightGrams: number;
  processedRecords: number;
}> {
  const agg = await RecyclingRecordModel.aggregate<{
    _id: null;
    recycledWeightGrams: number;
    nonRecycledWeightGrams: number;
    totalProcessedWeightGrams: number;
    processedRecords: number;
  }>([
    ...recyclingScopeStages(scope, { processingStatus: 'PROCESSED' }),
    {
      $group: {
        _id: null,
        recycledWeightGrams: { $sum: '$recyclableWeight' },
        nonRecycledWeightGrams: { $sum: '$nonRecyclableWeight' },
        totalProcessedWeightGrams: { $sum: '$actualWeight' },
        processedRecords: { $sum: 1 },
      },
    },
    { $project: { _id: 0 } },
  ]);
  return (
    agg[0] ?? {
      recycledWeightGrams: 0,
      nonRecycledWeightGrams: 0,
      totalProcessedWeightGrams: 0,
      processedRecords: 0,
    }
  );
}

/** Monthly actual collected waste grouped by collectionDate in the configured timezone. */
export async function getMonthlyWasteCollection(
  scope: AnalyticsScope,
  months = 12,
): Promise<Array<{ month: string; totalWeightGrams: number; requests: number }>> {
  const rows = await CollectionRequestModel.aggregate<{
    month: string;
    totalWeightGrams: number;
    requests: number;
  }>([
    {
      $match: {
        ...requestScopeMatch(scope),
        status: { $in: [...COLLECTED_REQUEST_STATUSES] },
        collectionDate: { $ne: null, $exists: true },
      },
    },
    { $unwind: '$items' },
    { $match: { 'items.actualWeight': { $type: 'number' } } },
    {
      $group: {
        _id: {
          $dateToString: { format: '%Y-%m', date: '$collectionDate', timezone: TZ },
        },
        totalWeightGrams: { $sum: '$items.actualWeight' },
        requestIds: { $addToSet: '$_id' },
      },
    },
    {
      $project: {
        _id: 0,
        month: '$_id',
        totalWeightGrams: 1,
        requests: { $size: '$requestIds' },
      },
    },
    { $sort: { month: 1 } },
  ]);
  const map = new Map(rows.map((r) => [r.month, r]));
  return lastNMonths(months, TZ).map((month) => ({
    month,
    totalWeightGrams: map.get(month)?.totalWeightGrams ?? 0,
    requests: map.get(month)?.requests ?? 0,
  }));
}

/** Monthly verified revenue grouped by paidAt in the configured timezone (PAID payments only). */
export async function getMonthlyRevenue(
  scope: AnalyticsScope,
  months = 12,
): Promise<Array<{ month: string; revenueMinor: number; payments: number }>> {
  const rows = await PaymentModel.aggregate<{
    month: string;
    revenueMinor: number;
    payments: number;
  }>([
    ...paymentScopeStages(scope, { status: 'PAID', paidAt: { $ne: null, $exists: true } }),
    {
      $group: {
        _id: {
          $dateToString: { format: '%Y-%m', date: '$paidAt', timezone: TZ },
        },
        revenueMinor: { $sum: '$amount' },
        payments: { $sum: 1 },
      },
    },
    { $project: { _id: 0, month: '$_id', revenueMinor: 1, payments: 1 } },
    { $sort: { month: 1 } },
  ]);
  const map = new Map(rows.map((r) => [r.month, r]));
  return lastNMonths(months, TZ).map((month) => ({
    month,
    revenueMinor: map.get(month)?.revenueMinor ?? 0,
    payments: map.get(month)?.payments ?? 0,
  }));
}

/** Area-wise collection based on request pickup areas. */
export async function getAreaWiseCollection(scope: AnalyticsScope): Promise<
  Array<{
    areaId: string;
    areaName: string;
    cityOrDistrict: string;
    totalWeightGrams: number;
    requests: number;
  }>
> {
  return CollectionRequestModel.aggregate<{
    areaId: string;
    areaName: string;
    cityOrDistrict: string;
    totalWeightGrams: number;
    requests: number;
  }>([
    {
      $match: {
        ...requestScopeMatch(scope),
        status: { $in: [...COLLECTED_REQUEST_STATUSES] },
        collectionDate: { $ne: null, $exists: true },
      },
    },
    { $unwind: '$items' },
    { $match: { 'items.actualWeight': { $type: 'number' } } },
    {
      $group: {
        _id: '$pickup.areaId',
        totalWeightGrams: { $sum: '$items.actualWeight' },
        requestIds: { $addToSet: '$_id' },
      },
    },
    {
      $lookup: {
        from: ServiceAreaModel.collection.name,
        localField: '_id',
        foreignField: '_id',
        as: 'area',
      },
    },
    { $unwind: { path: '$area', preserveNullAndEmptyArrays: true } },
    {
      $project: {
        _id: 0,
        areaId: { $toString: '$_id' },
        areaName: { $ifNull: ['$area.areaName', 'Unknown area'] },
        cityOrDistrict: { $ifNull: ['$area.cityOrDistrict', ''] },
        totalWeightGrams: 1,
        requests: { $size: '$requestIds' },
      },
    },
    { $sort: { totalWeightGrams: -1, areaName: 1 } },
  ]);
}

/** Recycling center performance based on PROCESSED recycling records. */
export async function getRecyclingCenterPerformance(scope: AnalyticsScope): Promise<
  Array<{
    recyclingCenterId: string;
    name: string;
    location: string;
    isDemoData: boolean;
    recyclableWeightGrams: number;
    nonRecycledWeightGrams: number;
    totalProcessedWeightGrams: number;
    processedRecords: number;
  }>
> {
  return RecyclingRecordModel.aggregate<{
    recyclingCenterId: string;
    name: string;
    location: string;
    isDemoData: boolean;
    recyclableWeightGrams: number;
    nonRecycledWeightGrams: number;
    totalProcessedWeightGrams: number;
    processedRecords: number;
  }>([
    ...recyclingScopeStages(scope, {
      processingStatus: 'PROCESSED',
      recyclingCenterId: { $ne: null, $exists: true },
    }),
    {
      $group: {
        _id: '$recyclingCenterId',
        recyclableWeightGrams: { $sum: '$recyclableWeight' },
        nonRecycledWeightGrams: { $sum: '$nonRecyclableWeight' },
        totalProcessedWeightGrams: { $sum: '$actualWeight' },
        processedRecords: { $sum: 1 },
      },
    },
    {
      $lookup: {
        from: RecyclingCenterModel.collection.name,
        localField: '_id',
        foreignField: '_id',
        as: 'center',
      },
    },
    { $unwind: { path: '$center', preserveNullAndEmptyArrays: true } },
    {
      $project: {
        _id: 0,
        recyclingCenterId: { $toString: '$_id' },
        name: { $ifNull: ['$center.name', 'Unknown center'] },
        location: { $ifNull: ['$center.location', ''] },
        isDemoData: { $ifNull: ['$center.isDemoData', false] },
        recyclableWeightGrams: 1,
        nonRecycledWeightGrams: 1,
        totalProcessedWeightGrams: 1,
        processedRecords: 1,
      },
    },
    { $sort: { totalProcessedWeightGrams: -1, name: 1 } },
  ]);
}

function adminScope(): AnalyticsScope {
  return { type: 'ADMIN' };
}

export async function getAdminDashboard(): Promise<Record<string, unknown>> {
  const scope = adminScope();
  const [
    totalCustomers,
    totalOperators,
    overview,
    recycled,
    wasteByCategory,
    monthlyWaste,
    monthlyRevenue,
  ] = await Promise.all([
    countUsersByRole('CUSTOMER'),
    countUsersByRole('OPERATOR'),
    getOverviewMetrics(scope),
    getRecycledVsNonRecycled(scope),
    getWasteByCategory(scope),
    getMonthlyWasteCollection(scope, 12),
    getMonthlyRevenue(scope, 12),
  ]);

  return {
    totalCustomers,
    totalOperators,
    totalCollectionRequests: overview.totalRequests,
    pendingRequests: overview.pendingRequests,
    scheduledPickups: overview.scheduledPickups,
    completedRequests: overview.completedRequests,
    totalWasteCollectedGrams: overview.totalWasteCollectedGrams,
    totalRecycledWasteGrams: recycled.recycledWeightGrams,
    totalRevenueMinor: overview.totalVerifiedRevenueMinor,
    charts: {
      monthlyCollectionRequests: monthlyWaste.map((m) => ({
        month: m.month,
        requests: m.requests,
        totalWeightGrams: m.totalWeightGrams,
      })),
      monthlyRevenue,
      wasteCategoryDistribution: wasteByCategory,
      recycledVsNonRecycled: recycled,
      requestStatusDistribution: overview.requestStatusDistribution,
    },
  };
}

export async function getAdminAnalytics(): Promise<Record<string, unknown>> {
  const scope = adminScope();
  const [
    overview,
    recycledVsNonRecycled,
    wasteByCategory,
    monthlyWasteCollection,
    monthlyRevenue,
    areaWiseCollection,
    recyclingCenterPerformance,
  ] = await Promise.all([
    getOverviewMetrics(scope),
    getRecycledVsNonRecycled(scope),
    getWasteByCategory(scope),
    getMonthlyWasteCollection(scope, 12),
    getMonthlyRevenue(scope, 12),
    getAreaWiseCollection(scope),
    getRecyclingCenterPerformance(scope),
  ]);
  return {
    totals: {
      totalRequests: overview.totalRequests,
      totalWasteCollectedGrams: overview.totalWasteCollectedGrams,
      totalVerifiedRevenueMinor: overview.totalVerifiedRevenueMinor,
    },
    wasteByCategory,
    recycledVsNonRecycled,
    monthlyWasteCollection,
    monthlyRevenue,
    areaWiseCollection,
    recyclingCenterPerformance,
    requestStatusDistribution: overview.requestStatusDistribution,
  };
}

export async function getOperatorDashboard(operatorId: string): Promise<Record<string, unknown>> {
  const scope: AnalyticsScope = { type: 'OPERATOR', operatorId };
  const [overview, recycled, wasteByCategory] = await Promise.all([
    getOverviewMetrics(scope),
    getRecycledVsNonRecycled(scope),
    getWasteByCategory(scope),
  ]);
  const countOf = (status: string) =>
    overview.requestStatusDistribution.find((r) => r.status === status)?.count ?? 0;
  return {
    totalAssignedRequests: overview.totalRequests,
    newAssignedRequests: countOf('APPROVED'),
    scheduledPickups: overview.scheduledPickups,
    collectedRequests: overview.collectedRequests,
    completedRequests: overview.completedRequests,
    totalCollectedWasteWeightGrams: overview.totalWasteCollectedGrams,
    collectionStatistics: {
      totalAssignedRequests: overview.totalRequests,
      newAssignedRequests: countOf('APPROVED'),
      scheduledPickups: overview.scheduledPickups,
      collectedRequests: overview.collectedRequests,
      completedRequests: overview.completedRequests,
      totalCollectedWeightGrams: overview.totalWasteCollectedGrams,
      averageCollectedWeightGrams:
        overview.collectedRequests > 0
          ? Math.round(overview.totalWasteCollectedGrams / overview.collectedRequests)
          : 0,
      recycledWeightGrams: recycled.recycledWeightGrams,
      nonRecycledWeightGrams: recycled.nonRecycledWeightGrams,
    },
    wasteCategoryDistribution: wasteByCategory,
    requestStatusDistribution: overview.requestStatusDistribution,
  };
}

export async function getOperatorAnalytics(operatorId: string): Promise<Record<string, unknown>> {
  const scope: AnalyticsScope = { type: 'OPERATOR', operatorId };
  const [
    overview,
    recycledVsNonRecycled,
    wasteByCategory,
    monthlyWasteCollection,
    monthlyRevenue,
    areaWiseCollection,
    recyclingCenterPerformance,
  ] = await Promise.all([
    getOverviewMetrics(scope),
    getRecycledVsNonRecycled(scope),
    getWasteByCategory(scope),
    getMonthlyWasteCollection(scope, 12),
    getMonthlyRevenue(scope, 12),
    getAreaWiseCollection(scope),
    getRecyclingCenterPerformance(scope),
  ]);
  return {
    totals: {
      totalAssignedRequests: overview.totalRequests,
      totalCollectedWeightGrams: overview.totalWasteCollectedGrams,
    },
    wasteByCategory,
    recycledVsNonRecycled,
    monthlyWasteCollection,
    monthlyRevenue,
    areaWiseCollection,
    recyclingCenterPerformance,
    requestStatusDistribution: overview.requestStatusDistribution,
  };
}

export async function getCustomerDashboard(customerId: string): Promise<Record<string, unknown>> {
  const scope: AnalyticsScope = { type: 'CUSTOMER', customerId };
  const [overview, recentDocs] = await Promise.all([
    getOverviewMetrics(scope),
    CollectionRequestModel.find({ customerId: toObjectId(customerId) })
      .sort({ createdAt: -1, _id: -1 })
      .limit(5),
  ]);
  const recentRequests = await serializeRequestList(recentDocs as unknown as RequestDoc[], 'CUSTOMER');
  return {
    totalRequests: overview.totalRequests,
    pendingRequests: overview.pendingRequests,
    scheduledPickups: overview.scheduledPickups,
    completedCollections: overview.completedRequests,
    totalWasteCollectedGrams: overview.totalWasteCollectedGrams,
    totalAmountPaidMinor: overview.totalVerifiedRevenueMinor,
    recentRequests,
    requestStatusOverview: overview.requestStatusDistribution,
  };
}

export async function getCustomerAnalytics(customerId: string): Promise<Record<string, unknown>> {
  const scope: AnalyticsScope = { type: 'CUSTOMER', customerId };
  const [
    overview,
    recycledVsNonRecycled,
    wasteByCategory,
    monthlyWasteCollection,
    monthlyRevenue,
    areaWiseCollection,
    recyclingCenterPerformance,
  ] = await Promise.all([
    getOverviewMetrics(scope),
    getRecycledVsNonRecycled(scope),
    getWasteByCategory(scope),
    getMonthlyWasteCollection(scope, 12),
    getMonthlyRevenue(scope, 12),
    getAreaWiseCollection(scope),
    getRecyclingCenterPerformance(scope),
  ]);
  return {
    totals: {
      totalRequests: overview.totalRequests,
      totalWasteCollectedGrams: overview.totalWasteCollectedGrams,
      totalAmountPaidMinor: overview.totalVerifiedRevenueMinor,
    },
    wasteByCategory,
    recycledVsNonRecycled,
    monthlyWasteCollection,
    monthlyRevenue,
    areaWiseCollection,
    recyclingCenterPerformance,
    requestStatusDistribution: overview.requestStatusDistribution,
  };
}

export { REQUEST_STATUSES };
export const analyticsRequestModel = CollectionRequestModel;
