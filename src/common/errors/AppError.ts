import type { ErrorCode } from '../constants/index.js';

/**
 * Application-level operational error. The global error middleware turns
 * this into the standard error envelope without exposing stack traces.
 */
export class AppError extends Error {
  readonly statusCode: number;
  readonly code: ErrorCode;
  readonly errors: unknown[];

  constructor(statusCode: number, code: ErrorCode, message: string, errors: unknown[] = []) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.errors = errors;
    Error.captureStackTrace?.(this, AppError);
  }
}

export const badRequest = (message: string, errors: unknown[] = []) =>
  new AppError(400, 'VALIDATION_ERROR', message, errors);

export const validationError = (message: string, errors: unknown[] = []) =>
  new AppError(422, 'VALIDATION_ERROR', message, errors);

export const unauthenticated = (message = 'Authentication required') =>
  new AppError(401, 'UNAUTHENTICATED', message);

export const forbidden = (message = 'You do not have permission to perform this action') =>
  new AppError(403, 'FORBIDDEN', message);

export const accountInactive = () =>
  new AppError(403, 'ACCOUNT_INACTIVE', 'Your account is inactive. Please contact an administrator.');

export const notFound = (message = 'Resource not found') =>
  new AppError(404, 'NOT_FOUND', message);

export const conflict = (message: string, errors: unknown[] = []) =>
  new AppError(409, 'CONFLICT', message, errors);

export const invalidTransition = (message: string, errors: unknown[] = []) =>
  new AppError(409, 'INVALID_TRANSITION', message, errors);

export const serviceUnavailable = (message: string) =>
  new AppError(503, 'SERVICE_UNAVAILABLE', message);
