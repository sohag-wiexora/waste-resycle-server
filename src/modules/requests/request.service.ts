import mongoose from 'mongoose';
import { CUSTOMER_CANCELLABLE_STATUSES } from '../../common/constants/index.js';
import { notFound, validationError } from '../../common/errors/AppError.js';
import { addDaysToDateOnly, dateOnlyToUtcDate } from '../../common/utils/dates.js';
import { sumLineFees } from '../../common/utils/money.js';
import { escapeRegex, toObjectId } from '../../common/utils/mongo.js';
import { buildPaginationMeta, paginated, type PaginationMeta } from '../../common/utils/response.js';
import { generateRequestNumber } from '../../common/utils/requestNumber.js';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { findActiveUserIdsByRole } from '../../auth/user.repository.js';
import { ServiceAreaModel } from '../areas/area.model.js';
import { WasteCategoryModel } from '../categories/category.model.js';
import { notifyRecipients } from '../notifications/notification.service.js';
import { UploadAssetModel } from '../uploads/upload-asset.model.js';
import { claimUploadAsset } from '../uploads/upload-asset.service.js';
import { CollectionRequestModel } from './collection-request.model.js';
import { transitionRequest } from './request-transition.service.js';
import {
  buildRequestDetail,
  loadRequestById,
  serializeRequestList,
  type RequestDoc,
} from './request.serializer.js';
import type { CustomerListRequestsQuery, CreateRequestBody } from './request.validation.js';

async function uniqueRequestNumber(): Promise<string> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const candidate = generateRequestNumber(env.REQUEST_NUMBER_PREFIX, env.ANALYTICS_TIMEZONE);
    const exists = await CollectionRequestModel.exists({ requestNumber: candidate });
    if (!exists) return candidate;
  }
  return generateRequestNumber(env.REQUEST_NUMBER_PREFIX, env.ANALYTICS_TIMEZONE);
}

/**
 * Creates a collection request for the authenticated customer.
 * All prices, fees, statuses and ownership are derived server-side.
 */
export async function createRequest(customerId: string, input: CreateRequestBody): Promise<any> {
  const categoryIds = input.items.map((item) => item.categoryId);
  const [categories, area] = await Promise.all([
    WasteCategoryModel.find({ _id: { $in: categoryIds.map(toObjectId) } }),
    ServiceAreaModel.findById(input.pickup.areaId),
  ]);
  const categoryMap = new Map(categories.map((c) => [c._id.toString(), c]));

  const errors: Array<{ path: string; message: string }> = [];
  input.items.forEach((item, index) => {
    const category = categoryMap.get(item.categoryId);
    if (!category) {
      errors.push({ path: `items.${index}.categoryId`, message: 'Waste category does not exist' });
    } else if (category.status !== 'ACTIVE') {
      errors.push({ path: `items.${index}.categoryId`, message: 'Waste category is inactive and cannot be requested' });
    }
  });
  if (!area || area.status !== 'ACTIVE') {
    errors.push({ path: 'pickup.areaId', message: 'Service area does not exist or is inactive' });
  }
  if (errors.length > 0) {
    throw validationError('One or more selected categories or the service area are invalid', errors);
  }

  const activeArea = area!;
  const items = input.items.map((item) => {
    const category = categoryMap.get(item.categoryId)!;
    return {
      categoryId: category._id,
      categoryNameSnapshot: category.name,
      estimatedWeight: item.estimatedWeight,
      // Price snapshot comes from the database, never from client input.
      savedUnitPrice: category.pricePerKg,
      ...(item.description ? { description: item.description } : {}),
      ...(item.wasteImageUrl ? { wasteImageUrl: item.wasteImageUrl } : {}),
      ...(item.imagePublicId ? { imagePublicId: item.imagePublicId } : {}),
    };
  });

  const estimatedFee = sumLineFees(
    items.map((item) => ({ weightGrams: item.estimatedWeight, pricePerKgMinor: item.savedUnitPrice })),
  );
  if (!Number.isSafeInteger(estimatedFee) || estimatedFee < 1) {
    throw validationError('Unable to calculate a valid estimated fee for the selected items');
  }

  const requestNumber = await uniqueRequestNumber();
  const now = new Date();
  const preferredDate = dateOnlyToUtcDate(input.pickup.preferredDate);

  let createdDoc: RequestDoc | null = null;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const claimedAssetIds: Array<{ toString(): string }> = [];
      for (const item of input.items) {
        if (item.imagePublicId && item.wasteImageUrl) {
          const asset = await claimUploadAsset({
            ownerId: customerId,
            purpose: 'WASTE_IMAGE',
            publicId: item.imagePublicId,
            url: item.wasteImageUrl,
            session,
            fieldName: 'imagePublicId',
          });
          claimedAssetIds.push(asset._id as { toString(): string });
        }
      }

      const docs = await CollectionRequestModel.create(
        [
          {
            requestNumber,
            customerId: toObjectId(customerId),
            assignedOperatorId: null,
            items,
            pickup: {
              address: input.pickup.address,
              areaId: activeArea._id,
              city: input.pickup.city,
              preferredDate,
              preferredTimeSlot: input.pickup.preferredTimeSlot,
              ...(input.pickup.instructions ? { instructions: input.pickup.instructions } : {}),
            },
            estimatedFee,
            status: 'REQUESTED',
            paymentStatus: 'UNPAID',
            timeline: [
              {
                status: 'REQUESTED',
                at: now,
                actorId: customerId,
                actorRole: 'CUSTOMER',
                note: 'Collection request created',
              },
            ],
          },
        ],
        { session },
      );
      createdDoc = docs[0] as unknown as RequestDoc;

      if (claimedAssetIds.length > 0) {
        await UploadAssetModel.updateMany(
          { _id: { $in: claimedAssetIds } },
          { $set: { requestId: (createdDoc as any)._id } },
          { session },
        );
      }
    });
  } finally {
    await session.endSession();
  }

  const doc = createdDoc as RequestDoc | null;
  if (!doc) throw new Error('Request creation transaction did not return a document');

  // Notifications happen after the commit so a notification failure never
  // invalidates an accepted request.
  try {
    const adminIds = await findActiveUserIdsByRole('ADMIN');
    await notifyRecipients(adminIds, {
      type: 'REQUEST_CREATED',
      title: 'New collection request',
      message: `Collection request ${doc.requestNumber} was submitted and is awaiting review.`,
      requestId: (doc as any)._id.toString(),
    });
  } catch (err) {
    logger.error(
      { reason: err instanceof Error ? err.message : 'unknown error' },
      'Failed to notify admins about new request',
    );
  }

  return buildRequestDetail(doc, { id: customerId, role: 'CUSTOMER' });
}

export function buildCreatedDateFilter(startDate?: string, endDate?: string): Record<string, Date> | undefined {
  if (!startDate && !endDate) return undefined;
  const filter: Record<string, Date> = {};
  if (startDate) filter.$gte = dateOnlyToUtcDate(startDate);
  if (endDate) filter.$lt = dateOnlyToUtcDate(addDaysToDateOnly(endDate, 1));
  return filter;
}

const CUSTOMER_SORT_MAP: Record<string, string> = {
  createdAt: 'createdAt',
  updatedAt: 'updatedAt',
  preferredDate: 'pickup.preferredDate',
  estimatedFee: 'estimatedFee',
  finalFee: 'finalFee',
};

export async function listCustomerRequests(
  customerId: string,
  query: CustomerListRequestsQuery,
): Promise<{ items: any[]; meta: PaginationMeta }> {
  const filter: Record<string, unknown> = { customerId: toObjectId(customerId) };
  if (query.status) filter.status = query.status;
  if (query.search?.trim()) {
    filter.requestNumber = { $regex: escapeRegex(query.search.trim()), $options: 'i' };
  }
  const createdRange = buildCreatedDateFilter(query.startDate, query.endDate);
  if (createdRange) filter.createdAt = createdRange;

  const sortField = CUSTOMER_SORT_MAP[query.sortBy] ?? 'createdAt';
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
    await serializeRequestList(docs as unknown as RequestDoc[], 'CUSTOMER'),
    buildPaginationMeta(query.page, query.limit, total),
  );
}

export async function getCustomerRequestDetail(requestId: string, customerId: string): Promise<any> {
  const doc = await loadRequestById(requestId);
  if (!doc || String(doc.customerId) !== customerId) throw notFound('Collection request not found');
  return buildRequestDetail(doc, { id: customerId, role: 'CUSTOMER' });
}

export async function cancelCustomerRequest(
  requestId: string,
  customerId: string,
  reason?: string,
): Promise<any> {
  const existing = await loadRequestById(requestId);
  if (!existing || String(existing.customerId) !== customerId) {
    throw notFound('Collection request not found');
  }

  const updated = await transitionRequest({
    requestId: existing._id,
    from: CUSTOMER_CANCELLABLE_STATUSES,
    to: 'CANCELLED',
    actor: { id: customerId, role: 'CUSTOMER' },
    note: reason ? `Cancelled by customer: ${reason}` : 'Cancelled by customer',
  });

  try {
    const adminIds = await findActiveUserIdsByRole('ADMIN');
    const recipients = [...adminIds];
    if (updated.assignedOperatorId) recipients.push(String(updated.assignedOperatorId));
    await notifyRecipients(recipients, {
      type: 'REQUEST_CANCELLED',
      title: 'Collection request cancelled',
      message: `Collection request ${updated.requestNumber} was cancelled by the customer.`,
      requestId: updated._id.toString(),
    });
  } catch (err) {
    logger.error(
      { reason: err instanceof Error ? err.message : 'unknown error' },
      'Failed to send cancellation notifications',
    );
  }

  return buildRequestDetail(updated as RequestDoc, { id: customerId, role: 'CUSTOMER' });
}
