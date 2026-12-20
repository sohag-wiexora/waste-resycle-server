import type { ClientSession, Types } from 'mongoose';
import type { UploadPurpose } from '../../common/constants/index.js';
import { validationError } from '../../common/errors/AppError.js';
import { isValidObjectIdString, toObjectId } from '../../common/utils/mongo.js';
import { logger } from '../../config/logger.js';
import { UploadAssetModel, type UploadAssetAttrs } from './upload-asset.model.js';

export interface ClaimUploadAssetParams {
  ownerId: string;
  purpose: UploadPurpose;
  publicId: string;
  url: string;
  requestId?: string | null;
  session?: ClientSession;
  fieldName?: string;
}

/**
 * Verifies that an image reference points to a real, unused upload owned by the
 * caller for the expected purpose (and request, for collection proofs), then marks
 * it consumed. This blocks attaching arbitrary external URLs or other users' uploads.
 */
export async function claimUploadAsset(
  params: ClaimUploadAssetParams,
): Promise<UploadAssetAttrs & { _id: Types.ObjectId }> {
  const field = params.fieldName ?? 'imagePublicId';
  if (!isValidObjectIdString(params.ownerId)) {
    throw validationError('Uploaded image could not be verified', [
      { path: field, message: 'Uploaded image must belong to the authenticated user' },
    ]);
  }
  const filter: Record<string, unknown> = {
    publicId: params.publicId,
    purpose: params.purpose,
    ownerId: toObjectId(params.ownerId),
  };
  if (params.requestId) {
    if (!isValidObjectIdString(params.requestId)) {
      throw validationError('Invalid request reference for upload', [{ path: 'requestId', message: 'Invalid identifier' }]);
    }
    filter.requestId = toObjectId(params.requestId);
  }
  const asset = await UploadAssetModel.findOne(filter).session(params.session ?? null);
  if (!asset) {
    throw validationError('Image must be uploaded through the verified upload endpoint first', [
      { path: field, message: 'Unknown or unauthorized image upload' },
    ]);
  }
  if (asset.url !== params.url) {
    throw validationError('Image URL does not match the uploaded image', [
      { path: 'imageUrl', message: 'URL does not match the uploaded image' },
    ]);
  }
  if (asset.consumedAt) {
    throw validationError('This uploaded image has already been used', [
      { path: field, message: 'Image already used by another record' },
    ]);
  }
  // Atomic conditional claim: concurrent requests referencing the same upload
  // race on `consumedAt: null`, so only one record can claim the asset.
  const claimedAt = new Date();
  const claimed = await UploadAssetModel.findOneAndUpdate(
    { _id: asset._id, url: params.url, consumedAt: null },
    { $set: { consumedAt: claimedAt } },
    { returnDocument: 'after', session: params.session ?? null },
  );
  if (!claimed) {
    throw validationError('This uploaded image has already been used', [
      { path: field, message: 'Image already used by another record' },
    ]);
  }
  return claimed.toObject() as UploadAssetAttrs & { _id: Types.ObjectId };
}

/**
 * Best-effort rollback for a claim made outside a transaction when the
 * following business-record write fails, so the upload can be retried.
 */
export async function releaseUploadAsset(publicId: string, consumedAt: Date): Promise<void> {
  try {
    await UploadAssetModel.updateOne({ publicId, consumedAt }, { $set: { consumedAt: null } });
  } catch (err) {
    logger.warn(
      { publicId, reason: err instanceof Error ? err.message : 'unknown error' },
      'Failed to release upload asset claim',
    );
  }
}
