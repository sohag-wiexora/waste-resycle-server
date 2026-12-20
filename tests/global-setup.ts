import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

/**
 * Starts a single-node MongoDB replica set (required for transactions) once
 * for the whole test run and stores its URI in a temp file consumed by
 * `tests/setup-env.ts`.
 *
 * Binary resolution order:
 * 1. `MONGOMS_SYSTEM_BINARY` environment variable
 * 2. Pre-extracted local binary in the mongodb-memory-server cache (`MONGOMS_VERSION`, default 4.4.29)
 * 3. Automatic download by mongodb-memory-server
 */
const URI_FILE = path.join(os.tmpdir(), 'loopwise-vitest-mongo-uri.txt');

let replSet: MongoMemoryReplSet | null = null;

function resolveLocalBinary(version: string): string | undefined {
  if (process.env.MONGOMS_SYSTEM_BINARY) return process.env.MONGOMS_SYSTEM_BINARY;
  const cacheDir = path.join(os.homedir(), '.cache', 'mongodb-binaries');
  const candidates = [
    path.join(cacheDir, `mongodb-${version}`, `mongodb-win32-x86_64-windows-${version}`, 'bin', 'mongod.exe'),
    path.join(cacheDir, `mongodb-${version}`, `mongodb-win32-x86_64-2008plus-ssl-${version}`, 'bin', 'mongod.exe'),
  ];
  return candidates.find((p) => fs.existsSync(p));
}

export async function setup(): Promise<void> {
  const version = process.env.MONGOMS_VERSION ||= '4.4.29';
  const systemBinary = resolveLocalBinary(version);

  replSet = await MongoMemoryReplSet.create({
    binary: systemBinary ? { systemBinary, version } : { version },
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  const uri = replSet.getUri();
  fs.writeFileSync(URI_FILE, uri, 'utf8');
}

export async function teardown(): Promise<void> {
  try {
    fs.rmSync(URI_FILE, { force: true });
  } catch {
    // ignore cleanup failures
  }
  if (replSet) {
    await replSet.stop();
    replSet = null;
  }
}
