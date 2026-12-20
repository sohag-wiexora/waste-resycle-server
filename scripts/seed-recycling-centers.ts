/**
 * Seeds minimal demo recycling-center records used by Operators when recording
 * recycling. Idempotent. Run with: `npm run seed:centers`.
 * These records are marked `isDemoData: true`.
 */
import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import { env } from '../src/config/env.js';
import { logger } from '../src/config/logger.js';
import { seedRecyclingCenters } from './lib/seed-data.js';

async function main(): Promise<void> {
  await connectDatabase();
  try {
    const result = await seedRecyclingCenters();
    logger.info({ ...result, environment: env.NODE_ENV }, 'Demo recycling centers seeded');
  } finally {
    await disconnectDatabase();
  }
}

main().catch((err) => {
  logger.error({ reason: err instanceof Error ? err.message : String(err) }, 'Seeding recycling centers failed');
  process.exitCode = 1;
});
