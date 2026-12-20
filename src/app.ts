import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { toNodeHandler } from 'better-auth/node';
import { getAuth } from './auth/auth.js';
import { errorHandler } from './common/middleware/errorHandler.js';
import { notFoundHandler } from './common/middleware/notFound.js';
import { globalApiLimiter, authLimiter } from './common/middleware/rateLimiters.js';
import { requestLogger } from './common/middleware/requestLogger.js';
import { env } from './config/env.js';
import { authMeRouter } from './modules/users/user.routes.js';
import { healthCheckHandler, healthRouter } from './routes/health.routes.js';
import { rootHandler } from './routes/root.routes.js';
import { apiRouter } from './routes/index.js';

export function createApp(): Express {
  const app = express();

  app.disable('x-powered-by');
  if (env.TRUST_PROXY > 0) app.set('trust proxy', env.TRUST_PROXY);

  app.use(helmet());
  app.use(
    cors({
      origin: (origin, callback) => {
        // Allow same-origin/server-to-server requests without an Origin header.
        if (!origin || env.corsOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      credentials: true,
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Request-Id'],
      exposedHeaders: ['X-Request-Id'],
    }),
  );
  app.use(requestLogger);

  // Public service discovery and health checks are unauthenticated and excluded
  // from the general API rate limit. `/health` is an alias for `/api/health`.
  app.get('/', rootHandler);
  app.get('/health', healthCheckHandler);
  app.use('/api/health', healthRouter);

  // Better Auth handles its own body parsing, so its handler must be registered
  // BEFORE express.json(). Stricter rate limiting applies to credential-changing
  // (non-GET) auth requests such as sign-up, sign-in and password changes.
  app.use('/api/auth', (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      next();
      return;
    }
    authLimiter(req, res, next);
  });
  // Our own JWT-protected identity endpoint takes precedence over Better Auth routes.
  app.use('/api/auth', authMeRouter);
  app.all('/api/auth/{*splat}', toNodeHandler(getAuth()));

  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));

  app.use('/api', globalApiLimiter, apiRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
