import pino from 'pino';
import { env } from './env.js';

/**
 * Structured application logger with secret redaction.
 * Never log credentials, tokens, cookies, passwords or raw gateway/provider payloads.
 */
export const logger = pino({
  level: env.LOG_LEVEL,
  base: { service: 'loopwise-backend', env: env.NODE_ENV },
  timestamp: pino.stdTimeFunctions.isoTime,
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'res.headers["set-cookie"]',
      'password',
      '*.password',
      'newPassword',
      '*.newPassword',
      'secret',
      '*.secret',
      'apiKey',
      '*.apiKey',
      'token',
      '*.token',
      'authorization',
      '*.authorization',
      'store_passwd',
      '*.store_passwd',
      'GEMINI_API_KEY',
      'BETTER_AUTH_SECRET',
    ],
    censor: '[REDACTED]',
  },
});
