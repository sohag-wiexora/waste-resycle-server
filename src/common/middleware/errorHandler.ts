import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import mongoose from 'mongoose';
import multer from 'multer';
import { AppError } from '../errors/AppError.js';
import { logger } from '../../config/logger.js';
import { isDuplicateKeyError } from '../utils/mongo.js';

function errorBody(code: string, message: string, errors: unknown[] = []) {
  return { success: false, message, code, errors };
}

/**
 * Centralized error handler. Converts known error types into the standard
 * error envelope and never leaks stack traces or internal details.
 */
export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (res.headersSent) {
    return;
  }

  const requestId = req.id;

  if (err instanceof ZodError) {
    const errors = err.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
      code: issue.code,
    }));
    res.status(422).json(errorBody('VALIDATION_ERROR', 'Validation failed', errors));
    return;
  }

  if (err instanceof AppError) {
    if (err.statusCode >= 500) {
      logger.error({ requestId, code: err.code, message: err.message }, 'Application error');
    }
    res.status(err.statusCode).json(errorBody(err.code, err.message, err.errors));
    return;
  }

  if (err instanceof multer.MulterError) {
    const message =
      err.code === 'LIMIT_FILE_SIZE'
        ? 'Uploaded image exceeds the maximum allowed size'
        : `Upload error: ${err.message}`;
    res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 422).json(errorBody('UPLOAD_ERROR', message, [{ field: err.field, reason: err.code }]));
    return;
  }

  if (err instanceof mongoose.Error.ValidationError) {
    const errors = Object.values(err.errors).map((e) => ({ path: e.path, message: e.message }));
    res.status(422).json(errorBody('VALIDATION_ERROR', 'Validation failed', errors));
    return;
  }

  if (err instanceof mongoose.Error.CastError) {
    res.status(400).json(errorBody('VALIDATION_ERROR', 'Invalid identifier or value', [{ path: err.path, message: 'Invalid value' }]));
    return;
  }

  if (isDuplicateKeyError(err)) {
    res.status(409).json(errorBody('CONFLICT', 'A record with the same unique value already exists'));
    return;
  }

  // Body parser errors (invalid JSON / payload too large)
  const anyErr = err as { type?: string; status?: number } | null;
  if (anyErr && anyErr.type === 'entity.parse.failed') {
    res.status(400).json(errorBody('VALIDATION_ERROR', 'Invalid JSON in request body'));
    return;
  }
  if (anyErr && anyErr.type === 'entity.too.large') {
    res.status(413).json(errorBody('VALIDATION_ERROR', 'Request body is too large'));
    return;
  }

  logger.error(
    {
      requestId,
      err: err instanceof Error ? { name: err.name, message: err.message, stack: err.stack } : err,
    },
    'Unhandled error',
  );
  res.status(500).json(errorBody('INTERNAL_ERROR', 'An unexpected error occurred'));
};
