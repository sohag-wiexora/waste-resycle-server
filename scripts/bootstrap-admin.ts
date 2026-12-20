/**
 * One-time secure Admin bootstrap script.
 *
 * Usage:
 *   1. Set BOOTSTRAP_ADMIN_NAME, BOOTSTRAP_ADMIN_EMAIL and optionally
 *      BOOTSTRAP_ADMIN_PASSWORD (minimum 8 chars with a letter and a number)
 *      in `.env` or the shell environment.
 *   2. Run `npm run bootstrap:admin`.
 *
 * Security properties:
 *   - The running web server NEVER creates Admins.
 *   - Public registration always creates CUSTOMER accounts only.
 *   - Refuses to run if any ADMIN already exists (one-time bootstrap).
 *   - Refuses to promote an existing non-admin account.
 *   - Never prints the password.
 */
import { createInterface } from 'node:readline';
import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import { env } from '../src/config/env.js';
import { logger } from '../src/config/logger.js';
import { getAuth } from '../src/auth/auth.js';
import {
  countUsersByRole,
  deleteAuthSessionsForUser,
  findAuthUserByEmailAnyCase,
  updateAuthUser,
} from '../src/auth/user.repository.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function promptHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const write = (rl as unknown as { _writeToOutput?: (text: string) => void })._writeToOutput;
    (rl as unknown as { _writeToOutput: (text: string) => void })._writeToOutput = (text: string) => {
      if (text.includes(question)) write?.call(rl, text);
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

async function resolvePassword(): Promise<string> {
  const fromEnv = env.BOOTSTRAP_ADMIN_PASSWORD;
  if (fromEnv) return fromEnv;
  if (!process.stdin.isTTY) {
    throw new Error('BOOTSTRAP_ADMIN_PASSWORD is required when running non-interactively');
  }
  const first = await promptHidden('Admin password: ');
  const second = await promptHidden('Confirm admin password: ');
  if (first !== second) throw new Error('Passwords do not match');
  return first;
}

function validateInputs(name: string, email: string, password: string): void {
  if (name.trim().length < 2 || name.trim().length > 100) {
    throw new Error('BOOTSTRAP_ADMIN_NAME must be 2-100 characters');
  }
  if (!EMAIL_RE.test(email.trim())) {
    throw new Error('BOOTSTRAP_ADMIN_EMAIL must be a valid email address');
  }
  if (password.length < 8 || password.length > 128) {
    throw new Error('Admin password must be between 8 and 128 characters');
  }
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    throw new Error('Admin password must contain at least one letter and one number');
  }
}

async function main(): Promise<void> {
  const name = env.BOOTSTRAP_ADMIN_NAME?.trim() ?? '';
  const email = env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase() ?? '';
  if (!name || !email) {
    throw new Error('BOOTSTRAP_ADMIN_NAME and BOOTSTRAP_ADMIN_EMAIL are required');
  }
  const password = await resolvePassword();
  validateInputs(name, email, password);

  await connectDatabase();
  try {
    const existingAdmins = await countUsersByRole('ADMIN');
    if (existingAdmins > 0) {
      throw new Error('Bootstrap refused: an ADMIN account already exists. This script is one-time only.');
    }
    const existingAccount = await findAuthUserByEmailAnyCase(email);
    if (existingAccount) {
      throw new Error(
        'Bootstrap refused: an account with this email already exists. Use a different admin email.',
      );
    }

    let createdId: string | undefined;
    try {
      const result: any = await getAuth().api.signUpEmail({
        body: { name, email, password } as any,
      });
      createdId = result?.user?.id;
      if (!createdId) throw new Error('Better Auth did not return a created user id');
    } catch (err) {
      throw new Error(
        `Failed to create admin account: ${err instanceof Error ? err.message : 'unknown error'}`,
      );
    }

    try {
      const updated = await updateAuthUser(createdId, {
        role: 'ADMIN',
        isActive: true,
        emailVerified: true,
        mustChangePassword: false,
      });
      if (!updated || updated.role !== 'ADMIN') {
        throw new Error('Failed to assign ADMIN role');
      }
      await deleteAuthSessionsForUser(createdId);
    } catch (err) {
      // Roll back the half-provisioned account so bootstrap can be retried safely.
      const { deleteAuthUserCascade } = await import('../src/auth/user.repository.js');
      await deleteAuthUserCascade(createdId);
      throw err;
    }

    logger.info({ adminEmail: email }, 'ADMIN account bootstrapped successfully. Remove BOOTSTRAP_ADMIN_PASSWORD from the environment.');
  } finally {
    await disconnectDatabase();
  }
}

main().catch((err) => {
  logger.error({ reason: err instanceof Error ? err.message : String(err) }, 'Admin bootstrap failed');
  process.exitCode = 1;
});
