import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Runs before every test file (before its imports are evaluated) and sets a
 * complete, deterministic test environment. No real credentials are used.
 */
const URI_FILE = path.join(os.tmpdir(), 'loopwise-vitest-mongo-uri.txt');
const mongoUri = fs.readFileSync(URI_FILE, 'utf8').trim();

process.env.NODE_ENV = 'test';
process.env.PORT = '4599';
process.env.FRONTEND_URL = 'http://localhost:3000';
process.env.BACKEND_URL = 'http://127.0.0.1:4599';
process.env.CORS_ADDITIONAL_ORIGINS = '';
process.env.TRUST_PROXY = '0';

process.env.MONGODB_URI = mongoUri;
process.env.MONGODB_DB_NAME = 'loopwise_test';

process.env.BETTER_AUTH_SECRET = 'test-only-secret-change-me-0123456789abcdef0123456789';
process.env.BETTER_AUTH_URL = 'http://127.0.0.1:4599';
process.env.BETTER_AUTH_JWT_ISSUER = 'http://127.0.0.1:4599';
process.env.BETTER_AUTH_JWT_AUDIENCE = 'http://127.0.0.1:4599';
process.env.BETTER_AUTH_JWKS_URL = 'http://127.0.0.1:4599/api/auth/jwks';
process.env.BETTER_AUTH_JWT_EXPIRATION = '15m';

process.env.GOOGLE_CLIENT_ID = '';
process.env.GOOGLE_CLIENT_SECRET = '';

process.env.BOOTSTRAP_ADMIN_EMAIL = '';
process.env.BOOTSTRAP_ADMIN_NAME = '';
process.env.BOOTSTRAP_ADMIN_PASSWORD = '';

process.env.CLOUDINARY_CLOUD_NAME = 'test-cloud';
process.env.CLOUDINARY_API_KEY = 'test-key';
process.env.CLOUDINARY_API_SECRET = 'test-secret';
process.env.MAX_UPLOAD_SIZE_MB = '1';
process.env.ALLOWED_IMAGE_TYPES = 'image/jpeg,image/png,image/webp';

process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.GEMINI_MODEL = 'gemini-3.5-flash-lite';
process.env.GEMINI_TIMEOUT_MS = '2000';
process.env.AI_RATE_LIMIT_MAX = '3';

process.env.SSLCOMMERZ_STORE_ID = 'testbox';
process.env.SSLCOMMERZ_STORE_PASSWORD = 'testboxpass';
process.env.SSLCOMMERZ_IS_LIVE = 'false';
process.env.SSLCOMMERZ_CURRENCY = 'BDT';
process.env.PAYMENT_SESSION_TTL_MINUTES = '30';

process.env.REQUEST_NUMBER_PREFIX = 'LW';
process.env.ANALYTICS_TIMEZONE = 'Asia/Dhaka';
process.env.MAX_ADVANCE_BOOKING_DAYS = '60';

process.env.LOG_LEVEL = 'silent';
process.env.RATE_LIMIT_MAX = '100000';
process.env.AUTH_RATE_LIMIT_MAX = '100000';
process.env.PAYMENT_RATE_LIMIT_MAX = '100000';
