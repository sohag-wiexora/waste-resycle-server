import { randomUUID } from 'node:crypto';
import { pinoHttp } from 'pino-http';
import { logger } from '../../config/logger.js';

/**
 * HTTP request logging with correlation request IDs.
 * Sets/propagates `x-request-id` and logs without authorization headers or cookies.
 */
export const requestLogger = pinoHttp({
  logger,
  genReqId: (req, res) => {
    const header = req.headers['x-request-id'];
    const incoming = Array.isArray(header) ? header[0] : header;
    const id = incoming && incoming.trim().length > 0 && incoming.length <= 100 ? incoming.trim() : randomUUID();
    res.setHeader('x-request-id', id);
    return id;
  },
  customLogLevel: (_req, res, err) => {
    if (err || res.statusCode >= 500) return 'error';
    if (res.statusCode >= 400) return 'warn';
    return 'info';
  },
  customSuccessMessage: (req, res) => `${req.method} ${req.url} completed with ${res.statusCode}`,
  autoLogging: {
    ignore: (req) => {
      const pathname = (req.url ?? '').split('?')[0];
      return pathname === '/api/health' || pathname === '/health';
    },
  },
  redact: {
    paths: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
    censor: '[REDACTED]',
  },
});
