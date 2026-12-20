import mongoose from 'mongoose';
import { invalidTransition, notFound, validationError } from '../../common/errors/AppError.js';
import { dateOnlyToUtcDate, todayInTimeZone } from '../../common/utils/dates.js';
import { minorUnitsToDecimalString, sumLineFees } from '../../common/utils/money.js';
import { escapeRegex, toObjectId } from '../../common/utils/mongo.js';
import { buildPaginationMeta, paginated, type PaginationMeta } from '../../common/utils/response.js';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { findUserIdsByNameSearch } from '../../auth/user.repository.js';
import { notifyRecipients } from '../notifications/notification.service.js';
import { RecyclingRecordModel } from '../recycling/recycling-record.model.js';
import { claimUploadAsset } from '../uploads/upload-asset.service.js';
import { CollectionRequestModel } from './collection-request.model.js';
import { buildCreatedDateFilter } from './request.service.js';
import { transitionRequest } from './request-transition.service.js';
import {
  buildRequestDetail,
  loadRequestById,
  serializeRequestList,
  type RequestDoc,
} from './request.serializer.js';
import type {
  CollectionRequestBody,
  OperatorListRequestsQuery,
  ScheduleRequestBody,
} from './request.validation.js';

async function loadAssignedRequest(requestId: string, operatorId: string): Promise<RequestDoc> {
  const doc = await loadRequestById(requestId);
  if (!doc || String(doc.assignedOperatorId ?? '') !== operatorId) {
    throw notFound('Collection request not found');
  }
  return doc;
}

async function safeNotify(
  recipients: Array<string | null | undefined>,
  payload: Parameters<typeof notifyRecipients>[1],
): Promise<void> {
  try {
    await notifyRecipients(recipients, payload);
  } catch (err) {
    logger.error(
      { reason: err instanceof Error ? err.message : 'unknown error', type: payload.type },
      'Notification delivery failed',
    );
  }
}

const OPERATOR_SORT_MAP: Record<string, string> = {
  createdAt: 'createdAt',
  updatedAt: 'updatedAt',
  preferredDate: 'pickup.preferredDate',
  estimatedFee: 'estimatedFee',
  finalFee: 'finalFee',
};

export async function listOperatorRequests(
  operatorId: string,
  query: OperatorListRequestsQuery,
): Promise<{ items: any[]; meta: PaginationMeta }> {
  const filter: Record<string, unknown> = { assignedOperatorId: toObjectId(operatorId) };
  if (query.status) filter.status = query.status;
  const createdRange = buildCreatedDateFilter(query.startDate, query.endDate);
  if (createdRange) filter.createdAt = createdRange;

  if (query.search?.trim()) {
    const rx = { $regex: escapeRegex(query.search.trim()), $options: 'i' };
    const matchingCustomerIds = await findUserIdsByNameSearch(query.search.trim());
    const or: Record<string, unknown>[] = [{ requestNumber: rx }, { 'pickup.address': rx }];
    if (matchingCustomerIds.length > 0) {
      or.push({ customerId: { $in: matchingCustomerIds.map(toObjectId) } });
    }
    filter.$or = or;
  }

  const sortField = OPERATOR_SORT_MAP[query.sortBy] ?? 'createdAt';
  const direction = query.sortOrder === 'asc' ? 1 : -1;
  const skip = (query.page - 1) * query.limit;
  const [docs, total] = await Promise.all([
    CollectionRequestModel.find(filter)
      .sort({ [sortField]: direction, _id: 1 })
      .skip(skip)
      .limit(query.limit),
    CollectionRequestModel.countDocuments(filter),
  ]);
  return paginated(
    await serializeRequestList(docs as unknown as RequestDoc[], 'OPERATOR'),
    buildPaginationMeta(query.page, query.limit, total),
  );
}

export async function getOperatorRequestDetail(requestId: string, operatorId: string): Promise<any> {
  const doc = await loadAssignedRequest(requestId, operatorId);
  return buildRequestDetail(doc, { id: operatorId, role: 'OPERATOR' });
}

export async function schedulePickup(
  requestId: string,
  operatorId: string,
  body: ScheduleRequestBody,
): Promise<any> {
  await loadAssignedRequest(requestId, operatorId);
  const operatorFilter = { assignedOperatorId: toObjectId(operatorId) };
  const updated = await transitionRequest({
    requestId,
    from: 'APPROVED',
    to: 'SCHEDULED',
    actor: { id: operatorId, role: 'OPERATOR' },
    match: operatorFilter,
    set: {
      'pickup.confirmedDate': dateOnlyToUtcDate(body.confirmedDate),
      'pickup.confirmedTimeSlot': body.confirmedTimeSlot,
    },
    note: `Pickup scheduled for ${body.confirmedDate} (${body.confirmedTimeSlot})`,
  });

  await safeNotify([String(updated.customerId)], {
    type: 'PICKUP_SCHEDULED',
    title: 'Pickup scheduled',
    message: `Your pickup for collection request ${updated.requestNumber} is scheduled for ${body.confirmedDate} (${body.confirmedTimeSlot}).`,
    requestId: updated._id.toString(),
  });

  return buildRequestDetail(updated as RequestDoc, { id: operatorId, role: 'OPERATOR' });
}

/**
 * Records actual collected weights and immediately calculates the final fee from
 * the saved unit-price snapshots. Transitions SCHEDULED -> COLLECTED -> AWAITING_PAYMENT
 * atomically inside a transaction; paymentStatus stays UNPAID until a payment attempt starts.
 */
export async function recordCollection(
  requestId: string,
  operatorId: string,
  body: CollectionRequestBody,
): Promise<any> {
  const existing = await loadAssignedRequest(requestId, operatorId);
  const operatorFilter = { assignedOperatorId: toObjectId(operatorId) };

  // Validate submitted categories against the request's categories.
  const requestedCategories = new Map<string, any>();
  for (const item of existing.items as any[]) requestedCategories.set(String(item.categoryId), item);
  const submitted = new Map<string, number>();
  const errors: Array<{ path: string; message: string }> = [];
  body.items.forEach((item, index) => {
    if (!requestedCategories.has(item.categoryId)) {
      errors.push({ path: `items.${index}.categoryId`, message: 'Category was not part of this request' });
      return;
    }
    submitted.set(item.categoryId, item.actualWeight);
  });
  for (const [categoryId, item] of requestedCategories) {
    if (!submitted.has(categoryId)) {
      errors.push({
        path: 'items',
        message: `Actual weight is required for requested category ${item.categoryNameSnapshot}`,
      });
    }
  }
  if (errors.length > 0) {
    throw validationError('Collection weights are incomplete or invalid', errors);
  }

  const collectedItems = (existing.items as any[]).map((item) => ({
    categoryId: item.categoryId,
    categoryNameSnapshot: item.categoryNameSnapshot,
    estimatedWeight: item.estimatedWeight,
    actualWeight: submitted.get(String(item.categoryId))!,
    savedUnitPrice: item.savedUnitPrice,
    ...(item.description ? { description: item.description } : {}),
    ...(item.wasteImageUrl ? { wasteImageUrl: item.wasteImageUrl } : {}),
    ...(item.imagePublicId ? { imagePublicId: item.imagePublicId } : {}),
  }));

  const finalFee = sumLineFees(
    collectedItems.map((item) => ({
      weightGrams: item.actualWeight,
      pricePerKgMinor: item.savedUnitPrice,
    })),
  );
  if (!Number.isSafeInteger(finalFee) || finalFee < 1) {
    throw validationError('Unable to calculate a valid final fee');
  }

  const collectionDate = body.collectionDate
    ? dateOnlyToUtcDate(body.collectionDate)
    : dateOnlyToUtcDate(todayInTimeZone(env.ANALYTICS_TIMEZONE));

  const session = await mongoose.startSession();
  let transitioned: any = null;
  try {
    await session.withTransaction(async () => {
      if (body.collectionProofPublicId && body.collectionProofUrl) {
        await claimUploadAsset({
          ownerId: operatorId,
          purpose: 'COLLECTION_PROOF',
          publicId: body.collectionProofPublicId,
          url: body.collectionProofUrl,
          requestId: existing._id.toString(),
          session,
          fieldName: 'collectionProofPublicId',
        });
      }

      await transitionRequest({
        requestId: existing._id,
        from: 'SCHEDULED',
        to: 'COLLECTED',
        actor: { id: operatorId, role: 'OPERATOR' },
        match: operatorFilter,
        session,
        set: {
          items: collectedItems,
          collectionDate,
          ...(body.collectionNotes !== undefined ? { collectionNotes: body.collectionNotes } : {}),
          ...(body.collectionProofUrl ? { collectionProofUrl: body.collectionProofUrl } : {}),
          ...(body.collectionProofPublicId ? { collectionProofPublicId: body.collectionProofPublicId } : {}),
        },
        note: 'Waste collected and actual weights recorded',
      });

      transitioned = await transitionRequest({
        requestId: existing._id,
        from: 'COLLECTED',
        to: 'AWAITING_PAYMENT',
        actor: { id: operatorId, role: 'OPERATOR' },
        match: operatorFilter,
        session,
        set: { finalFee },
        note: `Final fee calculated: ${minorUnitsToDecimalString(finalFee)} ${env.SSLCOMMERZ_CURRENCY}`,
      });
    });
  } finally {
    await session.endSession();
  }

  if (!transitioned) throw new Error('Collection transaction did not complete');

  await safeNotify([String(transitioned.customerId)], {
    type: 'WASTE_COLLECTED',
    title: 'Waste collected',
    message: `Waste has been collected for request ${transitioned.requestNumber}. Final fee: ${minorUnitsToDecimalString(finalFee)} ${env.SSLCOMMERZ_CURRENCY}. Payment is now due.`,
    requestId: transitioned._id.toString(),
  });

  const fresh = await loadRequestById(requestId);
  return buildRequestDetail((fresh ?? transitioned) as RequestDoc, { id: operatorId, role: 'OPERATOR' });
}

/**
 * Completes a PAID request only when every requested category has a valid,
 * PROCESSED recycling record whose weights reconcile with the collected weights.
 */
export async function completeRequest(requestId: string, operatorId: string): Promise<any> {
  const existing = await loadAssignedRequest(requestId, operatorId);
  if (existing.status !== 'PAID') {
    throw invalidTransition('Only paid requests can be completed', [
      { currentStatus: existing.status, requiredStatus: 'PAID' },
    ]);
  }

  const records = await RecyclingRecordModel.find({ requestId: existing._id });
  const recordByCategory = new Map(records.map((r) => [String(r.categoryId), r]));

  const missingCategories: string[] = [];
  const unprocessedCategories: string[] = [];
  const unreconciledCategories: string[] = [];
  let totalCollected = 0;
  let totalRecorded = 0;

  for (const item of existing.items as any[]) {
    const categoryId = String(item.categoryId);
    const record = recordByCategory.get(categoryId);
    if (!record) {
      missingCategories.push(categoryId);
      continue;
    }
    if (record.processingStatus !== 'PROCESSED') unprocessedCategories.push(categoryId);
    if (
      record.actualWeight !== item.actualWeight ||
      record.recyclableWeight + record.nonRecyclableWeight !== item.actualWeight
    ) {
      unreconciledCategories.push(categoryId);
    }
    totalCollected += item.actualWeight ?? 0;
    totalRecorded += record.actualWeight;
  }

  if (missingCategories.length > 0 || unprocessedCategories.length > 0 || unreconciledCategories.length > 0 || totalCollected !== totalRecorded) {
    throw invalidTransition(
      'All categories must have processed recycling records with reconciled weights before completion',
      [
        ...(missingCategories.length ? [{ reason: 'MISSING_RECORDS', categoryIds: missingCategories }] : []),
        ...(unprocessedCategories.length ? [{ reason: 'UNPROCESSED_RECORDS', categoryIds: unprocessedCategories }] : []),
        ...(unreconciledCategories.length ? [{ reason: 'UNRECONCILED_WEIGHTS', categoryIds: unreconciledCategories }] : []),
        ...(totalCollected !== totalRecorded
          ? [{ reason: 'TOTAL_WEIGHT_MISMATCH', totalCollectedGrams: totalCollected, totalRecordedGrams: totalRecorded }]
          : []),
      ],
    );
  }

  const operatorFilter = { assignedOperatorId: toObjectId(operatorId) };
  const updated = await transitionRequest({
    requestId: existing._id,
    from: 'PAID',
    to: 'COMPLETED',
    actor: { id: operatorId, role: 'OPERATOR' },
    match: operatorFilter,
    note: 'All recycling records processed; request completed',
  });

  await safeNotify([String(updated.customerId)], {
    type: 'RECYCLING_COMPLETED',
    title: 'Recycling completed',
    message: `Recycling has been completed for collection request ${updated.requestNumber}.`,
    requestId: updated._id.toString(),
  });

  return buildRequestDetail(updated as RequestDoc, { id: operatorId, role: 'OPERATOR' });
}

/** Bulk helper to make sure no collection request slips through without a linked record. */
export async function findRequestByNumber(requestNumber: string): Promise<any | null> {
  return CollectionRequestModel.findOne({ requestNumber }).lean();
}
