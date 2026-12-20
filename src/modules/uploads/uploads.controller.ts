import type { Request, Response } from 'express';
import { validationError } from '../../common/errors/AppError.js';
import { sendSuccess } from '../../common/utils/response.js';
import { uploadImage } from './uploads.service.js';
import { uploadFieldsSchema } from './upload.validation.js';

export async function uploadImageController(req: Request, res: Response): Promise<void> {
  // Validate ALL multipart text fields strictly (unknown fields are rejected).
  const rawBody = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? { ...(req.body as Record<string, unknown>) } : {};
  const fields = uploadFieldsSchema.parse(rawBody);
  if (!req.file) {
    throw validationError('An image file is required in the "file" field', [
      { path: 'file', message: 'Image file is required' },
    ]);
  }
  const result = await uploadImage(req.user!, fields, {
    buffer: req.file.buffer,
    mimetype: req.file.mimetype,
    originalname: req.file.originalname,
    size: req.file.size,
  });
  sendSuccess(res, { upload: result }, 'Image uploaded successfully', 201);
}
