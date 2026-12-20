import { v2 as cloudinary, type UploadApiResponse } from 'cloudinary';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { serviceUnavailable } from '../../common/errors/AppError.js';

export interface CloudinaryUploadResult {
  url: string;
  publicId: string;
  bytes: number;
  format?: string;
}

let configured = false;

function ensureConfigured(): void {
  if (!env.cloudinaryEnabled) {
    throw serviceUnavailable('Image hosting (Cloudinary) is not configured on the server');
  }
  if (!configured) {
    cloudinary.config({
      cloud_name: env.CLOUDINARY_CLOUD_NAME,
      api_key: env.CLOUDINARY_API_KEY,
      api_secret: env.CLOUDINARY_API_SECRET,
      secure: true,
    });
    configured = true;
  }
}

export interface UploadImageOptions {
  folder: string;
  mimeType: string;
  filename?: string;
}

/**
 * Thin wrapper around the official Cloudinary SDK. Exported as a mutable object so
 * automated tests can stub upload/destroy without real Cloudinary credentials.
 */
export const cloudinaryClient = {
  isConfigured(): boolean {
    return env.cloudinaryEnabled;
  },

  async uploadImage(buffer: Buffer, options: UploadImageOptions): Promise<CloudinaryUploadResult> {
    ensureConfigured();
    const result = await new Promise<UploadApiResponse>((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          folder: options.folder,
          resource_type: 'image',
          unique_filename: true,
          overwrite: false,
          transformation: [{ width: 1600, height: 1600, crop: 'limit' }],
        },
        (error, response) => {
          if (error || !response) {
            reject(error ?? new Error('Cloudinary upload failed'));
            return;
          }
          resolve(response);
        },
      );
      stream.end(buffer);
    });
    return {
      url: result.secure_url,
      publicId: result.public_id,
      bytes: result.bytes,
      format: result.format,
    };
  },

  async destroy(publicId: string): Promise<void> {
    if (!publicId || !env.cloudinaryEnabled) return;
    try {
      ensureConfigured();
      await cloudinary.uploader.destroy(publicId, { resource_type: 'image', invalidate: true });
    } catch (err) {
      logger.warn(
        { publicId, err: err instanceof Error ? err.message : 'unknown error' },
        'Cloudinary asset cleanup failed (best effort)',
      );
    }
  },
};
