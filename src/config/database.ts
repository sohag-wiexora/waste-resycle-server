import mongoose from 'mongoose';
import type { Db } from 'mongodb';
import { env } from './env.js';
import { logger } from './logger.js';

let listenersAttached = false;

function attachConnectionMonitoring(): void {
  if (listenersAttached) return;
  listenersAttached = true;
  const conn = mongoose.connection;
  conn.on('connected', () => logger.info('MongoDB connected'));
  conn.on('disconnected', () => logger.warn('MongoDB disconnected'));
  conn.on('reconnected', () => logger.info('MongoDB reconnected'));
  conn.on('error', (err) => logger.error({ err: { name: err.name, message: err.message } }, 'MongoDB connection error'));
}

export async function connectDatabase(uri: string = env.MONGODB_URI): Promise<void> {
  if (mongoose.connection.readyState === 1) return;
  attachConnectionMonitoring();
  await mongoose.connect(uri, {
    dbName: env.MONGODB_DB_NAME || undefined,
    serverSelectionTimeoutMS: 10_000,
  });
}

export async function disconnectDatabase(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}

export function getDb(): Db {
  const db = mongoose.connection.db;
  if (!db) throw new Error('Database is not connected');
  // Mongoose bundles its own mongodb driver version; the runtime Db is compatible.
  return db as unknown as Db;
}

export async function pingDatabase(timeoutMs = 2000): Promise<boolean> {
  try {
    const db = getDb();
    const result = await Promise.race([
      db.command({ ping: 1 }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Database ping timeout')), timeoutMs).unref?.(),
      ),
    ]);
    return Boolean(result && (result as { ok?: number }).ok === 1);
  } catch {
    return false;
  }
}
