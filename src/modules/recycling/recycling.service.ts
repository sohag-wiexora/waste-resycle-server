import mongoose from 'mongoose';
import { conflict, invalidTransition, notFound, validationError } from '../../common/errors/AppError.js';
import { isDuplicateKeyError, toObjectId, escapeRegex } from '../../common/utils/mongo.js';
import { buildPaginationMeta, paginated, type PaginationMeta } from '../../common/utils/response.js';
import { RecyclingCenterModel } from '../recycling-centers/recycling-center.model.js';
import { CollectionRequestModel } from '../requests/collection-request.model.js';
import {
  buildRequestDetail,
  loadRequestById,
  serializeRequestList,
  type RequestDoc,
} from '../requests/request.serializer.js';
import { RecyclingRecordModel } from './recycling-record.model.js';
import type { OperatorRecyclingListQuery, UpdateRecyclingBody } from './recycling.validation.js';

/** Only the assigned Operator can access a request's processing data. */
async function loadAssignedPaidRequest(requestId: string, operatorId: string): Promise<RequestDoc> {
  const doc = await loadRequestById(requestId);
  if (!doc || String(doc.assignedOperatorId ?? '') !== operatorId) {
    throw notFound('Collection request not found');
  }
  return doc;
}

export async function listOperatorRecycling(
  operatorId: string,
  query: OperatorRecyclingListQuery,
): Promise<{ items: any[]; meta: PaginationMeta }> {
  const filter: Record<string, unknown> = {
    assignedOperatorId: toObjectId(operatorId),
    status: 'PAID',
  };
  if (query.search?.trim()) {
    filter.requestNumber = { $regex: escapeRegex(query.search.trim()), $options: 'i' };
  }
  const sortField = query.sortBy === 'updatedAt' ? 'updatedAt' : 'createdAt';
  const direction = query.sortOrder === 'asc' ? 1 : -1;
  const skip = (query.page - 1) * query.limit;

  const [docs, total] = await Promise.all([
    CollectionRequestModel.find(filter)
      .sort({ [sortField]: direction, _id: 1 })
      .skip(skip)
      .limit(query.limit),
    CollectionRequestModel.countDocuments(filter),
  ]);

  const summaries = await serializeRequestList(docs as unknown as RequestDoc[], 'OPERATOR');
  const requestIds = docs.map((d) => d._id);
  const records = await RecyclingRecordModel.find({ requestId: { $in: requestIds } });

  const progressByRequest = new Map<string, { total: number; processed: number; pending: number }>();
  for (const rec of records) {
    const key = String(rec.requestId);
    const progress = progressByRequest.get(key) ?? { total: 0, processed: 0, pending: 0 };
    progress.total += 1;
    if (rec.processingStatus === 'PROCESSED') progress.processed += 1;
    else progress.pending += 1;
    progressByRequest.set(key, progress);
  }

  const items = summaries.map((summary, index) => {
    const requestId = docs[index]!._id.toString();
    const progress = progressByRequest.get(requestId) ?? { total: 0, processed: 0, pending: 0 };
    return {
      ...summary,
      recycling: {
        categoriesRequested: summary.items.length,
        recordedCategories: progress.total,
        processedCategories: progress.processed,
        pendingCategories: progress.pending,
        allProcessed: progress.processed === summary.items.length && summary.items.length > 0,
      },
    };
  });

  return paginated(items, buildPaginationMeta(query.page, query.limit, total));
}

/**
 * Creates or updates recycling records for a PAID request.
 * - Only the assigned Operator may modify processing data.
 * - Each category must belong to the request and reconcile to the collected weight.
 * - At most one record per request/category (enforced by code and unique index).
 */
export async function upsertRecyclingRecords(
  requestId: string,
  operatorId: string,
  body: UpdateRecyclingBody,
): Promise<any> {
  const existingRequest = await loadAssignedPaidRequest(requestId, operatorId);
  if (existingRequest.status !== 'PAID') {
    throw invalidTransition('Recycling can only be recorded for paid requests', [
      { currentStatus: existingRequest.status, requiredStatus: 'PAID' },
    ]);
  }

  const itemByCategory = new Map<string, any>();
  for (const item of existingRequest.items as any[]) {
    itemByCategory.set(String(item.categoryId), item);
  }

  // Validate every submitted record before writing anything.
  const errors: Array<{ path: string; message: string }> = [];
  body.records.forEach((record, index) => {
    const item = itemByCategory.get(record.categoryId);
    if (!item) {
      errors.push({ path: `records.${index}.categoryId`, message: 'Category does not belong to this collection request' });
      return;
    }
    const collectedWeight = item.actualWeight;
    if (typeof collectedWeight !== 'number' || collectedWeight < 1) {
      errors.push({ path: `records.${index}.categoryId`, message: 'No collected weight exists for this category' });
      return;
    }
    if (record.actualWeight !== undefined && record.actualWeight !== collectedWeight) {
      errors.push({
        path: `records.${index}.actualWeight`,
        message: `actualWeight must equal the collected weight (${collectedWeight} grams)`,
      });
    }
    if (record.recyclableWeight + record.nonRecyclableWeight !== collectedWeight) {
      errors.push({
        path: `records.${index}.nonRecyclableWeight`,
        message: `recyclableWeight + nonRecyclableWeight must equal the collected actualWeight (${collectedWeight} grams)`,
      });
    }
  });
  if (errors.length > 0) {
    throw validationError('One or more recycling records are inconsistent', errors);
  }

  // Validate recycling centers are active and exist.
  const centerIds = Array.from(
    new Set(body.records.map((r) => r.recyclingCenterId).filter((v): v is string => Boolean(v))),
  );
  const centers = centerIds.length
    ? await RecyclingCenterModel.find({ _id: { $in: centerIds.map(toObjectId) } })
    : [];
  const centerMap = new Map(centers.map((c) => [c._id.toString(), c]));
  body.records.forEach((record, index) => {
    if (record.recyclingCenterId) {
      const center = centerMap.get(record.recyclingCenterId);
      if (!center || center.status !== 'ACTIVE') {
        throw validationError('Selected recycling center is unavailable', [
          { path: `records.${index}.recyclingCenterId`, message: 'Recycling center does not exist or is inactive' },
        ]);
      }
    }
  });

  const existingRecords = await RecyclingRecordModel.find({ requestId: existingRequest._id });
  const existingByCategory = new Map(existingRecords.map((r) => [String(r.categoryId), r]));

  for (const [index, record] of body.records.entries()) {
    const item = itemByCategory.get(record.categoryId)!;
    const existing = existingByCategory.get(record.categoryId);
    const targetStatus = record.processingStatus ?? existing?.processingStatus ?? 'PENDING';

    if (existing && existing.processingStatus === 'PROCESSED') {
      if (targetStatus !== 'PROCESSED') {
        throw conflict('Processed recycling records cannot be reverted to pending', [
          { path: `records.${index}.processingStatus`, message: 'Record is already processed' },
        ]);
      }
      const sameCenter =
        record.recyclingCenterId === undefined
          ? true
          : record.recyclingCenterId === String(existing.recyclingCenterId ?? '');
      const sameNotes =
        record.processingNotes === undefined
          ? true
          : record.processingNotes === (existing.processingNotes ?? '');
      const same =
        existing.recyclableWeight === record.recyclableWeight &&
        existing.nonRecyclableWeight === record.nonRecyclableWeight &&
        existing.actualWeight === item.actualWeight &&
        sameCenter &&
        sameNotes;
      if (!same) {
        throw conflict('Processed recycling records cannot be modified', [
          { path: `records.${index}`, message: 'Record is already processed with different values' },
        ]);
      }
    }
  }

  const session = await mongoose.startSession();
  const now = new Date();
  try {
    await session.withTransaction(async () => {
      for (const record of body.records) {
        const item = itemByCategory.get(record.categoryId)!;
        const existing = existingByCategory.get(record.categoryId);
        const status = record.processingStatus ?? existing?.processingStatus ?? 'PENDING';
        const centerId = record.recyclingCenterId ? toObjectId(record.recyclingCenterId) : null;

        if (!existing) {
          await RecyclingRecordModel.create(
            [
              {
                requestId: existingRequest._id,
                categoryId: item.categoryId,
                operatorId: toObjectId(operatorId),
                actualWeight: item.actualWeight,
                recyclableWeight: record.recyclableWeight,
                nonRecyclableWeight: record.nonRecyclableWeight,
                recyclingCenterId: centerId,
                ...(record.processingNotes !== undefined ? { processingNotes: record.processingNotes } : {}),
                processingStatus: status,
                processedAt: status === 'PROCESSED' ? now : null,
              },
            ],
            { session },
          );
        } else if (existing.processingStatus === 'PENDING') {
          const set: Record<string, unknown> = {
            recyclableWeight: record.recyclableWeight,
            nonRecyclableWeight: record.nonRecyclableWeight,
            operatorId: toObjectId(operatorId),
          };
          if (record.recyclingCenterId !== undefined) set.recyclingCenterId = centerId;
          if (record.processingNotes !== undefined) set.processingNotes = record.processingNotes;
          if (status === 'PROCESSED') {
            set.processingStatus = 'PROCESSED';
            set.processedAt = now;
          }
          const res = await RecyclingRecordModel.updateOne(
            { _id: existing._id, processingStatus: 'PENDING' },
            { $set: set },
            { session },
          );
          if (res.matchedCount === 0) {
            throw conflict('Recycling record was modified concurrently. Please reload and try again.');
          }
        }
      }
    });
  } catch (err) {
    if (isDuplicateKeyError(err)) {
      throw conflict('A recycling record for this request and category already exists');
    }
    throw err;
  } finally {
    await session.endSession();
  }

  const fresh = await loadRequestById(requestId);
  if (!fresh) throw notFound('Collection request not found');
  return buildRequestDetail(fresh, { id: operatorId, role: 'OPERATOR' });
}

export type { UpdateRecyclingBody };
