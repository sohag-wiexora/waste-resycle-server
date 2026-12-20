import { getAuth } from '../../auth/auth.js';
import { toPublicUser } from '../../auth/user.repository.js';
import {
  deleteAuthUserCascade,
  deleteAuthSessionsForUser,
  findAuthUserByEmailAnyCase,
  findAuthUserById,
  listAuthUsers,
  updateAuthUser,
  type AuthUser,
} from '../../auth/user.repository.js';
import type { PublicUser } from '../../auth/types.js';
import { conflict, notFound } from '../../common/errors/AppError.js';
import { logger } from '../../config/logger.js';
import { toObjectId } from '../../common/utils/mongo.js';
import { buildPaginationMeta, paginated, type PaginationMeta } from '../../common/utils/response.js';
import { CollectionRequestModel } from '../requests/collection-request.model.js';
import { RecyclingRecordModel } from '../recycling/recycling-record.model.js';
import { UploadAssetModel } from '../uploads/upload-asset.model.js';
import { claimUploadAsset, releaseUploadAsset } from '../uploads/upload-asset.service.js';
import { cloudinaryClient } from '../uploads/cloudinary.client.js';
import type {
  AdminListOperatorsQuery,
  CreateOperatorBody,
  UpdateOperatorBody,
  UpdateProfileBody,
} from './user.validation.js';

export async function listOperators(
  query: AdminListOperatorsQuery,
): Promise<{ items: PublicUser[]; meta: PaginationMeta }> {
  const { users, total } = await listAuthUsers({
    role: 'OPERATOR',
    search: query.search,
    isActive: query.isActive,
    sortBy: query.sortBy,
    sortOrder: query.sortOrder,
    page: query.page,
    limit: query.limit,
  });
  return paginated(users.map(toPublicUser), buildPaginationMeta(query.page, query.limit, total));
}

async function getOperatorOrThrow(id: string): Promise<AuthUser> {
  const user = await findAuthUserById(id);
  if (!user || user.role !== 'OPERATOR') throw notFound('Operator not found');
  return user;
}

async function getOperatorStatistics(operatorId: string): Promise<{
  totalAssignedRequests: number;
  completedRequests: number;
  collectedRequests: number;
  totalCollectedWeightGrams: number;
}> {
  const oid = toObjectId(operatorId);
  const [totalAssignedRequests, completedRequests, collectedRequests, weightAgg] = await Promise.all([
    CollectionRequestModel.countDocuments({ assignedOperatorId: oid }),
    CollectionRequestModel.countDocuments({ assignedOperatorId: oid, status: 'COMPLETED' }),
    CollectionRequestModel.countDocuments({
      assignedOperatorId: oid,
      status: { $in: ['AWAITING_PAYMENT', 'PAID', 'COMPLETED'] },
    }),
    CollectionRequestModel.aggregate<{ total: number }>([
      { $match: { assignedOperatorId: oid, status: { $in: ['AWAITING_PAYMENT', 'PAID', 'COMPLETED'] } } },
      { $unwind: '$items' },
      { $match: { 'items.actualWeight': { $type: 'number' } } },
      { $group: { _id: null, total: { $sum: '$items.actualWeight' } } },
    ]),
  ]);
  return {
    totalAssignedRequests,
    completedRequests,
    collectedRequests,
    totalCollectedWeightGrams: weightAgg[0]?.total ?? 0,
  };
}

export async function getOperatorDetail(id: string): Promise<Record<string, unknown>> {
  const operator = await getOperatorOrThrow(id);
  const oid = toObjectId(operator.id);
  const [statistics, recentAssignedRequests] = await Promise.all([
    getOperatorStatistics(operator.id),
    CollectionRequestModel.find({ assignedOperatorId: oid })
      .sort({ createdAt: -1, _id: -1 })
      .limit(10)
      .select({ requestNumber: 1, status: 1, estimatedFee: 1, finalFee: 1, createdAt: 1, 'items.actualWeight': 1 }),
  ]);
  return {
    operator: { ...toPublicUser(operator), createdAt: operator.createdAt, updatedAt: operator.updatedAt },
    statistics,
    recentAssignedRequests: recentAssignedRequests.map((r) => {
      const obj = r.toJSON() as unknown as Record<string, any>;
      return {
        id: obj.id,
        requestNumber: obj.requestNumber,
        status: obj.status,
        estimatedFee: obj.estimatedFee,
        finalFee: obj.finalFee ?? null,
        createdAt: obj.createdAt,
      };
    }),
  };
}

/**
 * Creates an OPERATOR through Better Auth's own server-side registration API so
 * credentials are hashed and stored by Better Auth (no manual password handling).
 * The role is assigned only after creation by this ADMIN-only service.
 */
export async function createOperator(input: CreateOperatorBody): Promise<PublicUser> {
  const existing = await findAuthUserByEmailAnyCase(input.email);
  if (existing) throw conflict('An account with this email already exists');

  const auth = getAuth();
  let createdId: string;
  try {
    const result: any = await auth.api.signUpEmail({
      body: {
        name: input.name,
        email: input.email,
        password: input.temporaryPassword,
        phone: input.phone,
      } as any,
    });
    createdId = result?.user?.id;
    if (!createdId) throw new Error('Better Auth did not return a user id');
  } catch (err) {
    const status = (err as { statusCode?: number; status?: string })?.statusCode;
    const message = err instanceof Error ? err.message : 'Unable to create account';
    if (status === 422 || /exist/i.test(message)) {
      throw conflict('An account with this email already exists');
    }
    throw err;
  }

  try {
    const updated = await updateAuthUser(createdId, {
      role: 'OPERATOR',
      isActive: true,
      mustChangePassword: true,
    });
    if (!updated) throw new Error('Operator provisioning failed');
    // The server-side sign-up may create a session that nobody uses; remove it.
    await deleteAuthSessionsForUser(createdId);
    return toPublicUser(updated);
  } catch (err) {
    await deleteAuthUserCascade(createdId);
    throw err;
  }
}

export async function updateOperator(id: string, input: UpdateOperatorBody): Promise<PublicUser> {
  const operator = await getOperatorOrThrow(id);
  const updated = await updateAuthUser(operator.id, {
    name: input.name,
    phone: input.phone,
    isActive: input.isActive,
  });
  if (!updated) throw notFound('Operator not found');
  if (input.isActive === false) {
    await deleteAuthSessionsForUser(operator.id);
  }
  return toPublicUser(updated);
}

export async function deleteOperator(id: string): Promise<{ id: string; deleted: true }> {
  const operator = await getOperatorOrThrow(id);
  const oid = toObjectId(operator.id);
  const [requestCount, recyclingCount] = await Promise.all([
    CollectionRequestModel.countDocuments({ assignedOperatorId: oid }),
    RecyclingRecordModel.countDocuments({ operatorId: oid }),
  ]);
  if (requestCount > 0 || recyclingCount > 0) {
    throw conflict(
      'This operator has assigned requests or collection records and cannot be deleted. Deactivate the account instead.',
    );
  }
  await deleteAuthUserCascade(operator.id);
  return { id: operator.id, deleted: true };
}

/** Customer (or any authenticated user through profile route) safe profile read. */
export function getProfile(user: AuthUser): PublicUser {
  return toPublicUser(user);
}

export async function updateProfile(user: AuthUser, input: UpdateProfileBody): Promise<PublicUser> {
  const updates: Parameters<typeof updateAuthUser>[1] = {};
  if (input.name !== undefined) updates.name = input.name;
  if (input.phone !== undefined) updates.phone = input.phone;

  let oldPublicId: string | null = null;
  let newClaim: { publicId: string; consumedAt: Date } | null = null;
  if (input.imagePublicId !== undefined && input.imageUrl !== undefined) {
    const changed = input.imagePublicId !== user.imagePublicId || input.imageUrl !== user.image;
    if (changed) {
      const claimed = await claimUploadAsset({
        ownerId: user.id,
        purpose: 'PROFILE_IMAGE',
        publicId: input.imagePublicId,
        url: input.imageUrl,
        fieldName: 'imagePublicId',
      });
      newClaim = { publicId: claimed.publicId, consumedAt: claimed.consumedAt as Date };
      oldPublicId = user.imagePublicId ?? null;
      updates.image = input.imageUrl;
      updates.imagePublicId = input.imagePublicId;
    }
  }

  if (Object.keys(updates).length === 0) {
    // Nothing changed (e.g. identical image); return current profile.
    return toPublicUser(user);
  }

  let updated: AuthUser | null;
  try {
    updated = await updateAuthUser(user.id, updates);
  } catch (err) {
    if (newClaim) await releaseUploadAsset(newClaim.publicId, newClaim.consumedAt);
    throw err;
  }
  if (!updated) {
    if (newClaim) await releaseUploadAsset(newClaim.publicId, newClaim.consumedAt);
    throw notFound('User profile not found');
  }

  if (oldPublicId && oldPublicId !== input.imagePublicId) {
    try {
      await UploadAssetModel.deleteOne({ publicId: oldPublicId, ownerId: toObjectId(user.id) });
      await cloudinaryClient.destroy(oldPublicId);
    } catch (err) {
      logger.warn(
        { reason: err instanceof Error ? err.message : 'unknown error' },
        'Old profile image cleanup failed (best effort)',
      );
    }
  }
  return toPublicUser(updated);
}

/** Exposed for services that need an operator's public identity. */
export async function findOperatorById(id: string): Promise<AuthUser | null> {
  const user = await findAuthUserById(id);
  if (!user || user.role !== 'OPERATOR') return null;
  return user;
}
