import { ADMIN_ASSIGNABLE_STATUSES, ADMIN_CANCELLABLE_STATUSES, ADMIN_REJECTABLE_STATUSES } from '../../common/constants/index.js';
import { conflict, invalidTransition, notFound, validationError } from '../../common/errors/AppError.js';
import { escapeRegex, toObjectId } from '../../common/utils/mongo.js';
import { buildPaginationMeta, paginated, type PaginationMeta } from '../../common/utils/response.js';
import { logger } from '../../config/logger.js';
import { findAuthUserById, findUserIdsByNameSearch, type AuthUser } from '../../auth/user.repository.js';
import { notifyRecipients } from '../notifications/notification.service.js';
import { PaymentModel } from '../payments/payment.model.js';
import { RecyclingRecordModel } from '../recycling/recycling-record.model.js';
import { CollectionRequestModel, type RequestTimelineEntry } from './collection-request.model.js';
import { buildCreatedDateFilter } from './request.service.js';
import { transitionRequest } from './request-transition.service.js';
import {
  buildRequestDetail,
  loadRequestById,
  serializeRequestList,
  type RequestDoc,
} from './request.serializer.js';
import type {
  AdminListRequestsQuery,
  CancelRequestBody,
  ReassignRequestBody,
  RejectRequestBody,
} from './request.validation.js';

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

async function requireActiveOperator(operatorId: string): Promise<AuthUser> {
  const operator = await findAuthUserById(operatorId);
  if (!operator || operator.role !== 'OPERATOR') {
    throw validationError('Selected operator is invalid', [
      { path: 'operatorId', message: 'Operator account does not exist' },
    ]);
  }
  if (!operator.isActive) {
    throw validationError('Selected operator is inactive and cannot be assigned', [
      { path: 'operatorId', message: 'Operator account is inactive' },
    ]);
  }
  return operator;
}

const ADMIN_SORT_MAP: Record<string, string> = {
  createdAt: 'createdAt',
  updatedAt: 'updatedAt',
  preferredDate: 'pickup.preferredDate',
  estimatedFee: 'estimatedFee',
  finalFee: 'finalFee',
  status: 'status',
};

export async function listAdminRequests(
  query: AdminListRequestsQuery,
): Promise<{ items: any[]; meta: PaginationMeta }> {
  const filter: Record<string, unknown> = {};
  if (query.status) filter.status = query.status;
  if (query.paymentStatus) filter.paymentStatus = query.paymentStatus;
  const createdRange = buildCreatedDateFilter(query.startDate, query.endDate);
  if (createdRange) filter.createdAt = createdRange;

  if (query.search?.trim()) {
    const rx = { $regex: escapeRegex(query.search.trim()), $options: 'i' };
    const matchingCustomerIds = await findUserIdsByNameSearch(query.search.trim());
    const or: Record<string, unknown>[] = [{ requestNumber: rx }];
    if (matchingCustomerIds.length > 0) {
      or.push({ customerId: { $in: matchingCustomerIds.map(toObjectId) } });
    }
    filter.$or = or;
  }

  const sortField = ADMIN_SORT_MAP[query.sortBy] ?? 'createdAt';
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
    await serializeRequestList(docs as unknown as RequestDoc[], 'ADMIN'),
    buildPaginationMeta(query.page, query.limit, total),
  );
}

export async function getAdminRequestDetail(requestId: string, adminId: string): Promise<any> {
  const doc = await loadRequestById(requestId);
  if (!doc) throw notFound('Collection request not found');
  const [detail, payments] = await Promise.all([
    buildRequestDetail(doc, { id: adminId, role: 'ADMIN' }),
    PaymentModel.find({ requestId: doc._id }).sort({ createdAt: -1 }),
  ]);
  return {
    ...detail,
    payments: payments.map((p) => {
      const obj = p.toJSON() as any;
      return {
        id: obj.id,
        transactionId: obj.transactionId,
        amount: obj.amount,
        currency: obj.currency,
        status: obj.status,
        method: obj.method ?? null,
        gatewayValidationReference: obj.gatewayValidationReference ?? null,
        paidAt: obj.paidAt ?? null,
        failureReason: obj.failureReason ?? null,
        gatewayPageUrl: obj.gatewayMetadata?.gatewayPageUrl ?? null,
        createdAt: obj.createdAt,
        updatedAt: obj.updatedAt,
      };
    }),
  };
}

export async function approveRequest(requestId: string, adminId: string, operatorId: string): Promise<any> {
  const operator = await requireActiveOperator(operatorId);
  const updated = await transitionRequest({
    requestId,
    from: 'REQUESTED',
    to: 'APPROVED',
    actor: { id: adminId, role: 'ADMIN' },
    set: { assignedOperatorId: toObjectId(operator.id) },
    note: `Approved and assigned to ${operator.name}`,
  });

  await safeNotify([String(updated.customerId)], {
    type: 'REQUEST_APPROVED',
    title: 'Request approved',
    message: `Your collection request ${updated.requestNumber} has been approved and assigned to an operator.`,
    requestId: updated._id.toString(),
  });
  await safeNotify([operator.id], {
    type: 'REQUEST_APPROVED',
    title: 'New collection request assigned',
    message: `You have been assigned to collection request ${updated.requestNumber}.`,
    requestId: updated._id.toString(),
  });

  return getAdminRequestDetail(updated._id.toString(), adminId);
}

export async function rejectRequest(requestId: string, adminId: string, body: RejectRequestBody): Promise<any> {
  const updated = await transitionRequest({
    requestId,
    from: ADMIN_REJECTABLE_STATUSES,
    to: 'REJECTED',
    actor: { id: adminId, role: 'ADMIN' },
    set: { rejectionReason: body.reason },
    note: `Rejected: ${body.reason}`,
  });

  await safeNotify([String(updated.customerId)], {
    type: 'REQUEST_REJECTED',
    title: 'Request rejected',
    message: `Your collection request ${updated.requestNumber} was rejected. Reason: ${body.reason}`,
    requestId: updated._id.toString(),
  });

  return getAdminRequestDetail(updated._id.toString(), adminId);
}

export async function reassignRequest(
  requestId: string,
  adminId: string,
  body: ReassignRequestBody,
): Promise<any> {
  const operator = await requireActiveOperator(body.operatorId);
  const existing = await loadRequestById(requestId);
  if (!existing) throw notFound('Collection request not found');
  if (!ADMIN_ASSIGNABLE_STATUSES.includes(existing.status)) {
    throw invalidTransition(`Operators cannot be reassigned while the request status is ${existing.status}`, [
      { currentStatus: existing.status, allowedFrom: ADMIN_ASSIGNABLE_STATUSES },
    ]);
  }
  const previousOperatorId = existing.assignedOperatorId ? String(existing.assignedOperatorId) : null;
  const now = new Date();
  const timelineEntry: RequestTimelineEntry = {
    status: existing.status,
    at: now,
    actorId: adminId,
    actorRole: 'ADMIN',
    note: `Reassigned to ${operator.name}`,
  };

  const updated = await CollectionRequestModel.findOneAndUpdate(
    { _id: existing._id, status: existing.status },
    {
      $set: { assignedOperatorId: toObjectId(operator.id), updatedAt: now },
      $push: { timeline: timelineEntry },
    },
    { returnDocument: 'after' },
  );
  if (!updated) {
    const current = await loadRequestById(requestId);
    if (!current) throw notFound('Collection request not found');
    throw invalidTransition(`Operators cannot be reassigned while the request status is ${current.status}`, [
      { currentStatus: current.status, allowedFrom: ADMIN_ASSIGNABLE_STATUSES },
    ]);
  }

  await safeNotify([String(updated.customerId)], {
    type: 'REQUEST_REASSIGNED',
    title: 'Request reassigned',
    message: `Your collection request ${updated.requestNumber} has been assigned to a new operator.`,
    requestId: updated._id.toString(),
  });
  await safeNotify([operator.id], {
    type: 'REQUEST_REASSIGNED',
    title: 'Collection request assigned',
    message: `You have been assigned to collection request ${updated.requestNumber}.`,
    requestId: updated._id.toString(),
  });
  if (previousOperatorId && previousOperatorId !== operator.id) {
    await safeNotify([previousOperatorId], {
      type: 'REQUEST_REASSIGNED',
      title: 'Request reassigned',
      message: `Collection request ${updated.requestNumber} has been reassigned to another operator.`,
      requestId: updated._id.toString(),
    });
  }

  return getAdminRequestDetail(updated._id.toString(), adminId);
}

export async function cancelRequestByAdmin(
  requestId: string,
  adminId: string,
  body: CancelRequestBody,
): Promise<any> {
  const updated = await transitionRequest({
    requestId,
    from: ADMIN_CANCELLABLE_STATUSES,
    to: 'CANCELLED',
    actor: { id: adminId, role: 'ADMIN' },
    note: body.reason ? `Cancelled by admin: ${body.reason}` : 'Cancelled by admin',
  });

  const recipients: Array<string | null | undefined> = [String(updated.customerId)];
  if (updated.assignedOperatorId) recipients.push(String(updated.assignedOperatorId));
  await safeNotify(recipients, {
    type: 'REQUEST_CANCELLED',
    title: 'Collection request cancelled',
    message: `Collection request ${updated.requestNumber} was cancelled by an administrator.`,
    requestId: updated._id.toString(),
  });

  return getAdminRequestDetail(updated._id.toString(), adminId);
}

/**
 * Deletes a request only when it has no collection data, no payment records and
 * no recycling records. All other requests must be kept for financial/audit history.
 */
export async function deleteRequest(requestId: string): Promise<{ id: string; deleted: true }> {
  const existing = await loadRequestById(requestId);
  if (!existing) throw notFound('Collection request not found');

  const hasCollectionData =
    Boolean(existing.collectionDate) ||
    existing.items.some((item) => typeof item.actualWeight === 'number') ||
    ['AWAITING_PAYMENT', 'PAID', 'COMPLETED'].includes(existing.status);
  if (hasCollectionData) {
    throw conflict('Requests with collection records cannot be deleted');
  }

  const [paymentCount, recyclingCount] = await Promise.all([
    PaymentModel.countDocuments({ requestId: existing._id }),
    RecyclingRecordModel.countDocuments({ requestId: existing._id }),
  ]);
  if (paymentCount > 0) throw conflict('Requests with payment records cannot be deleted');
  if (recyclingCount > 0) throw conflict('Requests with recycling records cannot be deleted');

  await CollectionRequestModel.deleteOne({ _id: existing._id });
  return { id: existing._id.toString(), deleted: true };
}
