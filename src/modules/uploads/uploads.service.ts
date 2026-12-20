import { UPLOAD_FOLDERS, type UploadPurpose } from '../../common/constants/index.js';
import { invalidTransition, notFound, serviceUnavailable, validationError } from '../../common/errors/AppError.js';
import {
  IMAGE_EXTENSIONS,
  detectImageMime,
  extractExtension,
  normalizeDeclaredMime,
  type SupportedImageMime,
} from '../../common/utils/imageType.js';
import { toObjectId } from '../../common/utils/mongo.js';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { CollectionRequestModel } from '../requests/collection-request.model.js';
import { UploadAssetModel } from './upload-asset.model.js';
import { cloudinaryClient } from './cloudinary.client.js';
import type { UploadFields } from './upload.validation.js';

export interface IncomingFile {
  buffer: Buffer;
  mimetype: string;
  originalname: string;
  size: number;
}

export interface UploadResult {
  id: string;
  url: string;
  publicId: string;
  purpose: UploadPurpose;
  mimeType: string;
  bytes: number;
  originalName: string;
  requestId: string | null;
}

function sanitizeFilename(name: string): string {
  const base = name.replace(/\\/g, '/').split('/').pop() ?? 'image';
  return base.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 255) || 'image';
}

/**
 * Validates and stores an uploaded image in Cloudinary, then records the asset
 * so business modules can verify ownership/purpose before referencing it.
 */
export async function uploadImage(
  user: { id: string; role: string },
  fields: UploadFields,
  file: IncomingFile | undefined,
): Promise<UploadResult> {
  if (!file || !file.buffer || file.buffer.length === 0) {
    throw validationError('An image file is required in the "file" field', [
      { path: 'file', message: 'Image file is required' },
    ]);
  }

  const maxBytes = env.MAX_UPLOAD_SIZE_MB * 1024 * 1024;
  if (file.size <= 0 || file.buffer.length > maxBytes) {
    throw validationError(`Image must be at most ${env.MAX_UPLOAD_SIZE_MB} MB`, [
      { path: 'file', message: 'File size is not allowed' },
    ]);
  }

  const originalName = sanitizeFilename(file.originalname);
  const extension = extractExtension(originalName);
  const declaredMime = normalizeDeclaredMime(file.mimetype);
  const detectedMime = detectImageMime(file.buffer);

  if (!detectedMime) {
    throw validationError('Unsupported or invalid image file content', [
      { path: 'file', message: 'Only JPEG, PNG and WebP images are supported' },
    ]);
  }
  if (!env.allowedImageTypes.includes(detectedMime)) {
    throw validationError('This image type is not allowed on the server', [
      { path: 'file', message: `Detected type ${detectedMime} is not allowed` },
    ]);
  }
  if (declaredMime !== detectedMime) {
    throw validationError('File content does not match the declared image type', [
      { path: 'file', message: 'Declared MIME type does not match file content' },
    ]);
  }
  const allowedExtensions = IMAGE_EXTENSIONS[detectedMime as SupportedImageMime] ?? [];
  if (!extension || !allowedExtensions.includes(extension)) {
    throw validationError('File extension does not match the image content', [
      { path: 'file', message: `Allowed extensions for ${detectedMime}: ${allowedExtensions.join(', ')}` },
    ]);
  }

  let linkedRequestId: string | null = null;
  if (fields.purpose === 'COLLECTION_PROOF' && fields.requestId) {
    if (user.role !== 'OPERATOR') {
      throw validationError('Only the assigned operator can upload collection proof images', [
        { path: 'purpose', message: 'Collection proofs are restricted to operators' },
      ]);
    }
    const request = await CollectionRequestModel.findById(fields.requestId);
    if (!request || String(request.assignedOperatorId ?? '') !== user.id) {
      throw notFound('Collection request not found');
    }
    if (!['APPROVED', 'SCHEDULED'].includes(request.status)) {
      throw invalidTransition('Collection proof can only be uploaded before collection is recorded', [
        { currentStatus: request.status, allowedFrom: ['APPROVED', 'SCHEDULED'] },
      ]);
    }
    linkedRequestId = fields.requestId;
  }

  if (!cloudinaryClient.isConfigured()) {
    throw serviceUnavailable('Image hosting (Cloudinary) is not configured on the server');
  }

  const uploaded = await cloudinaryClient.uploadImage(file.buffer, {
    folder: UPLOAD_FOLDERS[fields.purpose],
    mimeType: detectedMime,
    filename: originalName,
  });

  try {
    const asset = await UploadAssetModel.create({
      ownerId: toObjectId(user.id),
      purpose: fields.purpose,
      url: uploaded.url,
      publicId: uploaded.publicId,
      mimeType: detectedMime,
      bytes: file.size,
      originalName,
      requestId: linkedRequestId ? toObjectId(linkedRequestId) : null,
    });
    return {
      id: asset._id.toString(),
      url: asset.url,
      publicId: asset.publicId,
      purpose: asset.purpose,
      mimeType: asset.mimeType,
      bytes: asset.bytes,
      originalName: asset.originalName ?? originalName,
      requestId: linkedRequestId,
    };
  } catch (err) {
    // Avoid orphaned Cloudinary assets when the database record cannot be created.
    await cloudinaryClient.destroy(uploaded.publicId);
    logger.error(
      { publicId: uploaded.publicId, reason: err instanceof Error ? err.message : 'unknown error' },
      'Failed to persist upload asset record; Cloudinary asset cleanup attempted',
    );
    throw err;
  }
}
