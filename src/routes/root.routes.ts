import type { RequestHandler } from 'express';
import { sendSuccess } from '../common/utils/response.js';
import { env } from '../config/env.js';

/**
 * GET / — public service metadata. Deliberately exposes only non-sensitive
 * routing information so clients can discover the health probe and API base.
 */
export const rootHandler: RequestHandler = (_req, res) => {
  sendSuccess(
    res,
    {
      service: 'LOOPWISE Backend API',
      status: 'ok',
      environment: env.NODE_ENV,
      timestamp: new Date().toISOString(),
      endpoints: {
        health: '/health',
        api: '/api',
      },
    },
    'LOOPWISE API is running',
  );
};
