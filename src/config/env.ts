import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config({ quiet: true });

const trimToUndefined = (v: unknown): unknown => {
  if (typeof v === 'string' && v.trim() === '') return undefined;
  return v;
};

const optionalString = z.preprocess(trimToUndefined, z.string().optional());

const optionalUrl = z.preprocess(trimToUndefined, z.url().optional());

const booleanFromEnv = z.preprocess((v) => {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    if (['true', '1', 'yes', 'on'].includes(s)) return true;
    if (['false', '0', 'no', 'off', ''].includes(s)) return false;
  }
  return v;
}, z.boolean());

const intFromEnv = (def: number, min: number, max: number) =>
  z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.coerce.number().int().min(min).max(max).default(def),
  );

const timezoneString = z
  .string()
  .default('Asia/Dhaka')
  .refine(
    (tz) => {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    },
    { message: 'ANALYTICS_TIMEZONE must be a valid IANA timezone' },
  );

const SUPPORTED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: intFromEnv(5000, 1, 65535),
    FRONTEND_URL: z.url(),
    BACKEND_URL: z.url(),
    CORS_ADDITIONAL_ORIGINS: optionalString,
    TRUST_PROXY: intFromEnv(0, 0, 10),

    MONGODB_URI: z.string().min(1, 'MONGODB_URI is required'),
    MONGODB_DB_NAME: optionalString,

    BETTER_AUTH_SECRET: z.string().min(32, 'BETTER_AUTH_SECRET must be at least 32 characters'),
    BETTER_AUTH_URL: z.url(),
    BETTER_AUTH_JWT_ISSUER: optionalString,
    BETTER_AUTH_JWT_AUDIENCE: optionalString,
    BETTER_AUTH_JWKS_URL: optionalUrl,
    BETTER_AUTH_JWT_EXPIRATION: z.string().default('15m'),

    GOOGLE_CLIENT_ID: optionalString,
    GOOGLE_CLIENT_SECRET: optionalString,

    BOOTSTRAP_ADMIN_EMAIL: optionalString,
    BOOTSTRAP_ADMIN_NAME: optionalString,
    BOOTSTRAP_ADMIN_PASSWORD: optionalString,

    CLOUDINARY_CLOUD_NAME: optionalString,
    CLOUDINARY_API_KEY: optionalString,
    CLOUDINARY_API_SECRET: optionalString,
    MAX_UPLOAD_SIZE_MB: intFromEnv(5, 1, 20),
    ALLOWED_IMAGE_TYPES: z.string().default(SUPPORTED_IMAGE_TYPES.join(',')),

    GEMINI_API_KEY: optionalString,
    GEMINI_MODEL: z.string().default('gemini-3.5-flash-lite'),
    GEMINI_TIMEOUT_MS: intFromEnv(20000, 1000, 120000),
    AI_RATE_LIMIT_MAX: intFromEnv(15, 1, 1000),

    SSLCOMMERZ_STORE_ID: optionalString,
    SSLCOMMERZ_STORE_PASSWORD: optionalString,
    SSLCOMMERZ_IS_LIVE: booleanFromEnv.default(false),
    SSLCOMMERZ_CURRENCY: z
      .string()
      .default('BDT')
      .refine((c) => /^[A-Z]{3}$/.test(c), 'SSLCOMMERZ_CURRENCY must be a 3-letter ISO code'),
    PAYMENT_SESSION_TTL_MINUTES: intFromEnv(30, 5, 1440),

    REQUEST_NUMBER_PREFIX: z
      .string()
      .default('LW')
      .refine((p) => /^[A-Za-z0-9]{1,10}$/.test(p), 'REQUEST_NUMBER_PREFIX must be 1-10 alphanumerics'),
    ANALYTICS_TIMEZONE: timezoneString,
    MAX_ADVANCE_BOOKING_DAYS: intFromEnv(60, 1, 365),

    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),

    RATE_LIMIT_MAX: intFromEnv(600, 1, 1000000),
    AUTH_RATE_LIMIT_MAX: intFromEnv(60, 1, 1000000),
    PAYMENT_RATE_LIMIT_MAX: intFromEnv(30, 1, 1000000),
  })
  .superRefine((val, ctx) => {
    const types = val.ALLOWED_IMAGE_TYPES.split(',')
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);
    if (types.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['ALLOWED_IMAGE_TYPES'],
        message: 'At least one allowed image type is required',
      });
      return;
    }
    for (const t of types) {
      if (!(SUPPORTED_IMAGE_TYPES as readonly string[]).includes(t)) {
        ctx.addIssue({
          code: 'custom',
          path: ['ALLOWED_IMAGE_TYPES'],
          message: `Unsupported image type "${t}". Supported: ${SUPPORTED_IMAGE_TYPES.join(', ')}`,
        });
      }
    }
  });

export type Env = z.infer<typeof envSchema> & {
  allowedImageTypes: string[];
  corsOrigins: string[];
  googleEnabled: boolean;
  cloudinaryEnabled: boolean;
  geminiEnabled: boolean;
  sslcommerzEnabled: boolean;
  effectiveJwtIssuer: string;
  effectiveJwtAudience: string;
  effectiveJwksUrl: string;
};

function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

function loadEnv(): Env {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${details}\n\nSee .env.example for all required keys.`);
  }
  const v = parsed.data;
  const baseAuthUrl = stripTrailingSlash(v.BETTER_AUTH_URL);
  const frontendUrl = stripTrailingSlash(v.FRONTEND_URL);
  const extraOrigins = (v.CORS_ADDITIONAL_ORIGINS ?? '')
    .split(',')
    .map((o) => stripTrailingSlash(o.trim()))
    .filter(Boolean);

  return {
    ...v,
    FRONTEND_URL: frontendUrl,
    BACKEND_URL: stripTrailingSlash(v.BACKEND_URL),
    BETTER_AUTH_URL: baseAuthUrl,
    allowedImageTypes: Array.from(
      new Set(
        v.ALLOWED_IMAGE_TYPES.split(',')
          .map((t) => t.trim().toLowerCase())
          .filter(Boolean),
      ),
    ),
    corsOrigins: Array.from(new Set([frontendUrl, ...extraOrigins])),
    googleEnabled: Boolean(v.GOOGLE_CLIENT_ID && v.GOOGLE_CLIENT_SECRET),
    cloudinaryEnabled: Boolean(
      v.CLOUDINARY_CLOUD_NAME && v.CLOUDINARY_API_KEY && v.CLOUDINARY_API_SECRET,
    ),
    geminiEnabled: Boolean(v.GEMINI_API_KEY),
    sslcommerzEnabled: Boolean(v.SSLCOMMERZ_STORE_ID && v.SSLCOMMERZ_STORE_PASSWORD),
    effectiveJwtIssuer: v.BETTER_AUTH_JWT_ISSUER || baseAuthUrl,
    effectiveJwtAudience: v.BETTER_AUTH_JWT_AUDIENCE || baseAuthUrl,
    effectiveJwksUrl: stripTrailingSlash(v.BETTER_AUTH_JWKS_URL || `${baseAuthUrl}/api/auth/jwks`),
  };
}

export const env: Env = loadEnv();
