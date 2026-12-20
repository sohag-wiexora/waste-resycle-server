import type { Role } from '../../common/constants/index.js';
import { findAuthUserById, findAuthUsersByIds, type AuthUser } from '../../auth/user.repository.js';
import { calculateLineFee } from '../../common/utils/money.js';
import { toObjectId } from '../../common/utils/mongo.js';
import { CollectionRequestModel } from './collection-request.model.js';
import { RecyclingRecordModel } from '../recycling/recycling-record.model.js';
import { RecyclingCenterModel } from '../recycling-centers/recycling-center.model.js';

export type RequestDoc = InstanceType<typeof CollectionRequestModel> & {
  _id: { toString(): string };
  customerId: { toString(): string };
  assignedOperatorId?: { toString(): string } | null;
  requestNumber: string;
};

export async function loadRequestById(id: string): Promise<RequestDoc | null> {
  return (await CollectionRequestModel.findById(id)) as RequestDoc | null;
}

function serializeItems(items: any[]): any[] {
  return (items ?? []).map((item) => {
    const base = {
      categoryId: String(item.categoryId),
      categoryName: item.categoryNameSnapshot,
      categoryNameSnapshot: item.categoryNameSnapshot,
      estimatedWeight: item.estimatedWeight,
      actualWeight: item.actualWeight ?? null,
      savedUnitPrice: item.savedUnitPrice,
      estimatedLineFee: calculateLineFee(item.estimatedWeight, item.savedUnitPrice),
      actualLineFee:
        typeof item.actualWeight === 'number' ? calculateLineFee(item.actualWeight, item.savedUnitPrice) : null,
      description: item.description ?? null,
      wasteImageUrl: item.wasteImageUrl ?? null,
    };
    return base;
  });
}

function serializePickup(pickup: any): any {
  return {
    address: pickup.address,
    areaId: String(pickup.areaId),
    city: pickup.city,
    preferredDate: pickup.preferredDate,
    preferredTimeSlot: pickup.preferredTimeSlot,
    instructions: pickup.instructions ?? null,
    confirmedDate: pickup.confirmedDate ?? null,
    confirmedTimeSlot: pickup.confirmedTimeSlot ?? null,
  };
}

/** Common request representation (no timeline, no related user/recycling enrichment). */
export function serializeRequestBase(doc: RequestDoc): any {
  const r = (doc as any).toJSON();
  return {
    id: r.id,
    requestNumber: r.requestNumber,
    customerId: String(r.customerId),
    assignedOperatorId: r.assignedOperatorId ? String(r.assignedOperatorId) : null,
    items: serializeItems(r.items),
    pickup: serializePickup(r.pickup),
    estimatedFee: r.estimatedFee,
    finalFee: r.finalFee ?? null,
    status: r.status,
    paymentStatus: r.paymentStatus,
    rejectionReason: r.rejectionReason ?? null,
    collectionNotes: r.collectionNotes ?? null,
    collectionProofUrl: r.collectionProofUrl ?? null,
    collectionDate: r.collectionDate ?? null,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

export function serializeTimeline(doc: RequestDoc): any[] {
  const r = (doc as any).toJSON();
  return (r.timeline ?? []).map((t: any) => ({
    status: t.status,
    at: t.at,
    actorId: t.actorId ?? null,
    actorRole: t.actorRole ?? null,
    note: t.note ?? null,
  }));
}

function userSummary(user: AuthUser | undefined, includeEmail: boolean): any | null {
  if (!user) return null;
  return {
    id: user.id,
    name: user.name,
    phone: user.phone ?? null,
    ...(includeEmail ? { email: user.email } : {}),
  };
}

export interface Viewer {
  id: string;
  role: Role;
}

export async function buildRequestDetail(doc: RequestDoc, viewer: Viewer): Promise<any> {
  const base = serializeRequestBase(doc);
  const isCustomerView = viewer.role === 'CUSTOMER';

  const [customer, operator, recyclingRecords] = await Promise.all([
    isCustomerView ? Promise.resolve(null) : findAuthUserById(String(doc.customerId)),
    doc.assignedOperatorId
      ? findAuthUserById(String(doc.assignedOperatorId)).catch(() => null)
      : Promise.resolve(null),
    RecyclingRecordModel.find({ requestId: doc._id }).sort({ categoryId: 1 }),
  ]);

  const itemNames = new Map<string, string>();
  for (const item of base.items) itemNames.set(item.categoryId, item.categoryName);

  const centerIds = Array.from(
    new Set(
      recyclingRecords
        .map((rec) => (rec.recyclingCenterId ? String(rec.recyclingCenterId) : null))
        .filter((v): v is string => Boolean(v)),
    ),
  );
  const centers = centerIds.length
    ? await RecyclingCenterModel.find({ _id: { $in: centerIds.map(toObjectId) } })
    : [];
  const centerMap = new Map(centers.map((c) => [c._id.toString(), c]));

  const recycling = recyclingRecords.map((rec) => {
    const categoryId = String(rec.categoryId);
    const center = rec.recyclingCenterId ? centerMap.get(String(rec.recyclingCenterId)) : undefined;
    return {
      id: rec._id.toString(),
      categoryId,
      categoryName: itemNames.get(categoryId) ?? null,
      actualWeight: rec.actualWeight,
      recyclableWeight: rec.recyclableWeight,
      nonRecyclableWeight: rec.nonRecyclableWeight,
      recyclingCenter: center
        ? { id: center._id.toString(), name: center.name, location: center.location }
        : null,
      processingNotes: rec.processingNotes ?? null,
      processingStatus: rec.processingStatus,
      processedAt: rec.processedAt ?? null,
    };
  });

  const processed = recycling.filter((rec) => rec.processingStatus === 'PROCESSED');

  return {
    ...base,
    timeline: serializeTimeline(doc),
    ...(isCustomerView ? {} : { customer: userSummary(customer ?? undefined, true) }),
    assignedOperator: userSummary(operator ?? undefined, viewer.role === 'ADMIN'),
    recycling: {
      records: recycling,
      summary: {
        totalCategories: base.items.length,
        recordedCategories: recycling.length,
        processedCategories: processed.length,
        allProcessed: base.items.length > 0 && processed.length === base.items.length,
        totalRecyclableWeight: processed.reduce((sum, rec) => sum + rec.recyclableWeight, 0),
        totalNonRecyclableWeight: processed.reduce((sum, rec) => sum + rec.nonRecyclableWeight, 0),
      },
    },
  };
}

/** Serializes list docs, batching user lookups for customer/operator details. */
export async function serializeRequestList(
  docs: RequestDoc[],
  viewerRole: Role,
): Promise<any[]> {
  const summaries = docs.map((doc) => serializeRequestBase(doc));
  if (viewerRole === 'CUSTOMER' || summaries.length === 0) return summaries;

  const ids = new Set<string>();
  for (const s of summaries) {
    ids.add(s.customerId);
    if (s.assignedOperatorId) ids.add(s.assignedOperatorId);
  }
  const users = await findAuthUsersByIds(Array.from(ids));
  const includeEmail = viewerRole === 'ADMIN';
  return summaries.map((s) => ({
    ...s,
    customer: userSummary(users.get(s.customerId), includeEmail),
    assignedOperator: s.assignedOperatorId
      ? userSummary(users.get(s.assignedOperatorId), includeEmail)
      : null,
  }));
}
