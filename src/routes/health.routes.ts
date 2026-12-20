import { Router, type RequestHandler } from 'express';
import { pingDatabase } from '../config/database.js';
import { env } from '../config/env.js';

/**
 * Liveness/readiness probe that never exposes credentials, database URIs or
 * infrastructure details. Shared by `GET /health` and `GET /api/health`.
 */
export const healthCheckHandler: RequestHandler = async (_req, res) => {
  const dbOk = await pingDatabase();
  const status = dbOk ? 'ok' : 'degraded';
  res.status(dbOk ? 200 : 503).json({
    success: true,
    message: dbOk ? 'Service is healthy' : 'Service is degraded',
    data: {
      status,
      environment: env.NODE_ENV,
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
      database: dbOk ? 'connected' : 'unavailable',
    },
  });
};

/** GET /api/health — canonical API-prefixed health probe. */
export const healthRouter = Router();

healthRouter.get('/', healthCheckHandler);
