import { rateLimit, type RateLimitRequestHandler } from 'express-rate-limit';
import { AppError } from '../errors/AppError.js';
import { env } from '../../config/env.js';

function createLimiter(limit: number, windowMs: number): RateLimitRequestHandler {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, _res, next) => {
      next(new AppError(429, 'RATE_LIMITED', 'Too many requests. Please try again later.'));
    },
  });
}

const FIFTEEN_MINUTES = 15 * 60 * 1000;

export const globalApiLimiter = createLimiter(env.RATE_LIMIT_MAX, FIFTEEN_MINUTES);
export const authLimiter = createLimiter(env.AUTH_RATE_LIMIT_MAX, FIFTEEN_MINUTES);
export const paymentSessionLimiter = createLimiter(env.PAYMENT_RATE_LIMIT_MAX, FIFTEEN_MINUTES);
export const uploadLimiter = createLimiter(60, FIFTEEN_MINUTES);
export const aiLimiter = createLimiter(env.AI_RATE_LIMIT_MAX, 60 * 1000);

/** Test helper: clears local-host hit counters for the AI limiter between tests. */
export async function resetAiRateLimiter(): Promise<void> {
  for (const key of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) {
    await aiLimiter.resetKey(key);
  }
}
