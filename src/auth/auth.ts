import { APIError } from 'better-auth/api';
import { betterAuth } from 'better-auth';
import { mongodbAdapter } from 'better-auth/adapters/mongodb';
import { jwt } from 'better-auth/plugins';
import { z } from 'zod';
import { env } from '../config/env.js';
import { getDb } from '../config/database.js';
import { clearMustChangePasswordByUserId, findAuthUserById } from './user.repository.js';

const phoneInputSchema = z
  .string()
  .trim()
  .min(6, 'Phone number must be at least 6 characters')
  .max(20, 'Phone number must be at most 20 characters')
  .regex(/^[+]?[0-9\-\s()]{6,20}$/, 'Invalid phone number format');

function createAuthInstance() {
  const db = getDb();

  return betterAuth({
    appName: 'LOOPWISE',
    baseURL: env.BETTER_AUTH_URL,
    basePath: '/api/auth',
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: env.corsOrigins,
    database: mongodbAdapter(db),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
    },
    socialProviders: env.googleEnabled
      ? {
          google: {
            clientId: env.GOOGLE_CLIENT_ID as string,
            clientSecret: env.GOOGLE_CLIENT_SECRET as string,
          },
        }
      : undefined,
    user: {
      additionalFields: {
        // Privilege, activation and security flags are never accepted from client input.
        role: {
          type: 'string',
          required: false,
          defaultValue: 'CUSTOMER',
          input: false,
        },
        phone: {
          type: 'string',
          required: false,
          input: true,
          validator: { input: phoneInputSchema },
        },
        isActive: {
          type: 'boolean',
          required: false,
          defaultValue: true,
          input: false,
        },
        mustChangePassword: {
          type: 'boolean',
          required: false,
          defaultValue: false,
          input: false,
        },
        imagePublicId: {
          type: 'string',
          required: false,
          input: false,
        },
      },
    },
    plugins: [
      jwt({
        jwt: {
          issuer: env.effectiveJwtIssuer,
          audience: env.effectiveJwtAudience,
          expirationTime: env.BETTER_AUTH_JWT_EXPIRATION,
          definePayload: ({ user }) => ({
            id: user.id,
            email: user.email,
            name: user.name,
            role: (user as Record<string, unknown>).role ?? 'CUSTOMER',
          }),
        },
      }),
    ],
    databaseHooks: {
      session: {
        create: {
          // Deactivated accounts (e.g. Operators disabled by an Admin) must not be
          // able to establish new sessions through any Better Auth sign-in flow.
          before: async (session) => {
            const user = await findAuthUserById(String((session as { userId?: unknown }).userId ?? ''));
            if (!user || !user.isActive) {
              throw new APIError('FORBIDDEN', {
                message: 'This account has been deactivated. Please contact support.',
              });
            }
            return { data: session };
          },
        },
      },
      user: {
        create: {
          // Defense in depth: every user created through Better Auth starts as a CUSTOMER
          // with safe defaults. Admin/Operator roles are assigned only by trusted server-side
          // provisioning after creation (bootstrap script / ADMIN-only endpoint).
          before: async (user) => {
            return {
              data: {
                ...user,
                role: 'CUSTOMER',
                isActive: true,
                mustChangePassword: false,
              },
            };
          },
        },
      },
      account: {
        update: {
          after: async (account) => {
            // A credential password update (Better Auth change-password/reset) completes
            // the forced "change temporary password on first login" step for Operators.
            const password = (account as Record<string, unknown>).password;
            const userId = (account as Record<string, unknown>).userId;
            if (typeof password === 'string' && password.length > 0 && userId) {
              await clearMustChangePasswordByUserId(String(userId));
            }
          },
        },
      },
    },
  });
}

export type LoopwiseAuth = ReturnType<typeof createAuthInstance>;

let authInstance: LoopwiseAuth | null = null;

/** Returns the singleton Better Auth instance (requires an active MongoDB connection). */
export function getAuth(): LoopwiseAuth {
  if (!authInstance) {
    authInstance = createAuthInstance();
  }
  return authInstance;
}

/** Test-only: reset singleton so a fresh database/auth instance can be created. */
export function resetAuthInstance(): void {
  authInstance = null;
}

/**
 * Ensures database-level uniqueness/performance indexes exist for the
 * Better Auth-owned collections. Safe to call on every startup.
 */
export async function ensureAuthIndexes(): Promise<void> {
  const db = getDb();
  // A failure here must reject so startup fails fast rather than serving
  // traffic without the required uniqueness/index guarantees.
  await Promise.all([
    // Names/options intentionally match the Better Auth MongoDB adapter's own
    // indexes so that these calls are idempotent when Better Auth initializes
    // the same collections.
    db.collection('user').createIndex({ email: 1 }, { unique: true, name: 'user_email_uidx' }),
    db.collection('session').createIndex({ token: 1 }, { unique: true, name: 'session_token_uidx' }),
    db.collection('session').createIndex({ userId: 1 }, { name: 'session_userId_idx' }),
    db.collection('account').createIndex({ userId: 1 }, { name: 'account_userId_idx' }),
    db.collection('verification').createIndex({ identifier: 1 }, { name: 'verification_identifier_idx' }),
  ]);
}
