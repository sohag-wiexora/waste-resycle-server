import { Router } from 'express';
import multer from 'multer';
import { authenticate, requireActiveUser, requirePasswordChanged } from '../../auth/middleware.js';
import { uploadLimiter } from '../../common/middleware/rateLimiters.js';
import { env } from '../../config/env.js';
import { uploadImageController } from './uploads.controller.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: env.MAX_UPLOAD_SIZE_MB * 1024 * 1024,
    files: 1,
    fields: 5,
    fieldSize: 1024,
  },
});

/** Base path: /api/uploads */
export const uploadRouter = Router();
uploadRouter.post(
  '/',
  authenticate,
  requireActiveUser,
  requirePasswordChanged,
  uploadLimiter,
  upload.single('file'),
  uploadImageController,
);
