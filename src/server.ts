import type { Server } from 'node:http';
import mongoose from 'mongoose';
import { createApp } from './app.js';
import { ensureAuthIndexes } from './auth/auth.js';
import { connectDatabase, disconnectDatabase } from './config/database.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';

async function main(): Promise<void> {
  await connectDatabase();
  await ensureAuthIndexes();

  const app = createApp();
  // Ensure every business model's declared indexes (including payment uniqueness
  // constraints) exist before accepting traffic. Model modules are registered by
  // the time `createApp()` has loaded the routers.
  await Promise.all(Object.values(mongoose.models).map((model) => model.createIndexes()));
  const server: Server = app.listen(env.PORT, () => {
    logger.info(
      {
        port: env.PORT,
        environment: env.NODE_ENV,
        cloudinaryConfigured: env.cloudinaryEnabled,
        geminiConfigured: env.geminiEnabled,
        sslcommerzConfigured: env.sslcommerzEnabled,
        googleOAuthConfigured: env.googleEnabled,
      },
      'LOOPWISE backend server started',
    );
  });

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'Graceful shutdown started');
    const forceExit = setTimeout(() => {
      logger.error('Graceful shutdown timed out; forcing exit');
      process.exit(1);
    }, 10_000);
    forceExit.unref();
    server.close(async (err) => {
      try {
        if (err) logger.error({ err: err.message }, 'HTTP server close error');
        await disconnectDatabase();
        logger.info('Graceful shutdown complete');
        process.exit(0);
      } catch (shutdownErr) {
        logger.error(
          { err: shutdownErr instanceof Error ? shutdownErr.message : String(shutdownErr) },
          'Error during shutdown',
        );
        process.exit(1);
      }
    });
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  process.on('unhandledRejection', (reason) => {
    logger.error(
      { reason: reason instanceof Error ? reason.message : String(reason) },
      'Unhandled promise rejection',
    );
  });
  process.on('uncaughtException', (err) => {
    logger.fatal({ err: { name: err.name, message: err.message } }, 'Uncaught exception; shutting down');
    process.exit(1);
  });
}

main().catch((err) => {
  logger.fatal(
    { err: err instanceof Error ? { name: err.name, message: err.message } : String(err) },
    'Failed to start LOOPWISE backend server',
  );
  process.exit(1);
});
