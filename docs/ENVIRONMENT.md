# LOOPWISE Backend — Environment Configuration

> Source of truth: `src/config/env.ts` (Zod validation at startup) synchronized with `.env.example` (placeholders only). Copy `.env.example` → `.env` and fill in real values locally or via your hosting provider's secret manager.

**Rules**
- `.env` is git-ignored (`.gitignore` ignores `.env` and `.env.*`, except `.env.example`). **Never commit real secrets.**
- `.env.example` contains placeholders only and lists every key the server reads.
- The server fails fast at startup with a readable list of invalid/missing keys (it never starts with an invalid configuration).
- Optional integrations that are left unconfigured do **not** crash the server; their endpoints return `503 SERVICE_UNAVAILABLE`.

---

## 1. Complete key reference

### Application

| Key | Required | Default / format | Purpose |
| --- | --- | --- | --- |
| `NODE_ENV` | No | `development`; `development\|test\|production` | Runtime environment; production suppresses verbose errors |
| `PORT` | No | `5000` (1–65535) | HTTP listen port |
| `FRONTEND_URL` | **Yes** | URL, e.g. `http://localhost:3000` | Public frontend URL; used for CORS allowlist, Better Auth trusted origins, and payment result redirects (`/payment/success`, `/payment/failed`, `/payment/cancelled`) |
| `BACKEND_URL` | **Yes** | URL, e.g. `http://localhost:5000` | Public base URL of this API; used to build SSLCommerz `success_url`, `fail_url`, `cancel_url`, `ipn_url` (`${BACKEND_URL}/api/payments/sslcommerz/*`) |
| `CORS_ADDITIONAL_ORIGINS` | No | Comma-separated origins, empty | Extra origins allowed by CORS besides `FRONTEND_URL` |
| `TRUST_PROXY` | No | `0` (0–10) | Number of trusted reverse-proxy hops; set correctly so rate limiting keys on the real client IP |

### Database

| Key | Required | Default / format | Purpose |
| --- | --- | --- | --- |
| `MONGODB_URI` | **Yes** | `mongodb+srv://…` or `mongodb://…` | Connection string. **Must be a replica set** (Atlas is by default; local `mongod --replSet` or memory-server replset for tests) because multi-document transactions are used. |
| `MONGODB_DB_NAME` | No | e.g. `loopwise` | Explicit database name (recommended; otherwise the DB from the URI/default) |

### Better Auth / JWT

| Key | Required | Default / format | Purpose |
| --- | --- | --- | --- |
| `BETTER_AUTH_SECRET` | **Yes** | String **≥ 32 chars** | Better Auth signing/encryption secret. Generate: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` |
| `BETTER_AUTH_URL` | **Yes** | URL, e.g. `http://localhost:5000` | Base URL where Better Auth is mounted (`/api/auth`). Default issuer/audience/JWKS base. |
| `BETTER_AUTH_JWT_ISSUER` | No | Defaults to `BETTER_AUTH_URL` | `iss` expected when verifying Bearer JWTs |
| `BETTER_AUTH_JWT_AUDIENCE` | No | Defaults to `BETTER_AUTH_URL` | `aud` expected when verifying Bearer JWTs |
| `BETTER_AUTH_JWKS_URL` | No | Defaults to `${BETTER_AUTH_URL}/api/auth/jwks` | JWKS endpoint that the Express API fetches public keys from (`jose.createRemoteJWKSet`). Must be reachable from the API server. |
| `BETTER_AUTH_JWT_EXPIRATION` | No | `15m` | Lifetime of issued JWTs (e.g. `15m`, `1h`) |
| `GOOGLE_CLIENT_ID` | No | empty disables Google login | Google OAuth client id (Better Auth social provider) |
| `GOOGLE_CLIENT_SECRET` | No | empty disables Google login | Google OAuth client secret. Authorized redirect URI: `${BETTER_AUTH_URL}/api/auth/callback/google`. |

### One-time Admin bootstrap (CLI only)

| Key | Required | Default / format | Purpose |
| --- | --- | --- | --- |
| `BOOTSTRAP_ADMIN_EMAIL` | Only for `bootstrap:admin` | Valid email | Email for the bootstrap Admin account |
| `BOOTSTRAP_ADMIN_NAME` | Only for `bootstrap:admin` | 2–100 chars | Display name |
| `BOOTSTRAP_ADMIN_PASSWORD` | Only for `bootstrap:admin` (or hidden prompt) | ≥ 8 chars (8–128), at least one letter and one number | Initial Admin password. Prefer entering via the hidden interactive prompt or setting temporarily in the shell; **never** commit. Remove after bootstrap. The web server never reads these keys for routes. |

### Cloudinary (uploads)

| Key | Required | Default / format | Purpose |
| --- | --- | --- | --- |
| `CLOUDINARY_CLOUD_NAME` | Optional integration (all 3 needed) | Cloud name | Enables `POST /api/uploads` when all three Cloudinary keys are set; otherwise uploads return `503 SERVICE_UNAVAILABLE` |
| `CLOUDINARY_API_KEY` | Optional integration | API key | — |
| `CLOUDINARY_API_SECRET` | Optional integration | API secret | Server-side only |
| `MAX_UPLOAD_SIZE_MB` | No | `5` (1–20) | Max image upload size in MB (enforced by multer and the service) |
| `ALLOWED_IMAGE_TYPES` | No | `image/jpeg,image/png,image/webp` | Comma-separated allowed detected MIME types. Only those three are supported; unsupported values fail startup. |

### Google Gemini (AI assistant)

| Key | Required | Default / format | Purpose |
| --- | --- | --- | --- |
| `GEMINI_API_KEY` | Optional integration | Gemini API key | Enables `POST /api/ai/chat`; otherwise `503 SERVICE_UNAVAILABLE`. Used only via the official `@google/genai` SDK on the server. |
| `GEMINI_MODEL` | No | `gemini-3.5-flash-lite` | Model identifier passed to the SDK / returned as `model` (Gemini 2.5 Flash is not available to new API keys; override here if your key still supports it) |
| `GEMINI_TIMEOUT_MS` | No | `20000` (1000–120000) | Request timeout (`AbortController`); on timeout → `504 AI_TIMEOUT` |
| `AI_RATE_LIMIT_MAX` | No | `15` (1–1000) | Max AI chat requests per IP per 60 seconds → `429 RATE_LIMITED` |

### SSLCommerz (payments)

| Key | Required | Default / format | Purpose |
| --- | --- | --- | --- |
| `SSLCOMMERZ_STORE_ID` | Optional integration (both store keys needed) | Sandbox/live store id | Enables payment session creation and callback verification; if missing → session returns `503 SERVICE_UNAVAILABLE` |
| `SSLCOMMERZ_STORE_PASSWORD` | Optional integration | Store password | Server-side only; sent only to SSLCommerz API over HTTPS |
| `SSLCOMMERZ_IS_LIVE` | No | `false` (boolean: `true/false/1/0/yes/no/on/off`) | `false` = sandbox `https://sandbox.sslcommerz.com`; `true` = live `https://securepay.sslcommerz.com`. Keep `false` unless live credentials are used. |
| `SSLCOMMERZ_CURRENCY` | No | `BDT` (3 uppercase letters) | ISO currency code stored on payments and sent to the gateway |
| `PAYMENT_SESSION_TTL_MINUTES` | No | `30` (5–1440) | A `PENDING` payment attempt older than this is lazily expired to `FAILED` on the next session request |

### Business configuration

| Key | Required | Default / format | Purpose |
| --- | --- | --- | --- |
| `REQUEST_NUMBER_PREFIX` | No | `LW` (1–10 alphanumerics) | Prefix for generated request numbers (`LW-YYYYMMDD-XXXXXX`) |
| `ANALYTICS_TIMEZONE` | No | `Asia/Dhaka` (valid IANA timezone) | Timezone for "today" (request date window, schedule dates, collection date default), request-number date, and analytics month/day grouping |
| `MAX_ADVANCE_BOOKING_DAYS` | No | `60` (1–365) | How far ahead `preferredDate` may be for new requests |

### Logging

| Key | Required | Default / format | Purpose |
| --- | --- | --- | --- |
| `LOG_LEVEL` | No | `info`; `fatal\|error\|warn\|info\|debug\|trace\|silent` | Pino log level (`silent` in tests) |

### Rate limiting

| Key | Required | Default / format | Purpose |
| --- | --- | --- | --- |
| `RATE_LIMIT_MAX` | No | `600` (1–1,000,000) | Global API requests per IP per 15 minutes (`/api`, health excluded) |
| `AUTH_RATE_LIMIT_MAX` | No | `60` (1–1,000,000) | Non-GET `/api/auth/*` requests per IP per 15 minutes |
| `PAYMENT_RATE_LIMIT_MAX` | No | `30` (1–1,000,000) | Payment session creation requests per IP per 15 minutes (applied before authentication) |

---

## 2. Minimum local `.env` to start

```dotenv
NODE_ENV=development
PORT=5000
FRONTEND_URL=http://localhost:3000
BACKEND_URL=http://localhost:5000
MONGODB_URI=mongodb+srv://USER:PASSWORD@cluster0.example.mongodb.net/?retryWrites=true&w=majority
MONGODB_DB_NAME=loopwise
BETTER_AUTH_SECRET=<at-least-32-random-characters>
BETTER_AUTH_URL=http://localhost:5000
```

This starts the API; authentication and business APIs work; external integrations stay disabled (`503`) until their keys are filled. Add the Cloudinary/Gemini/SSLCommerz/Google keys to enable those features. Add `BOOTSTRAP_ADMIN_*` only for the one-time `npm run bootstrap:admin` run.

## 3. Production checklist

- Set `NODE_ENV=production`, real `FRONTEND_URL` and `BACKEND_URL` (HTTPS), a fresh 48+ byte `BETTER_AUTH_SECRET`.
- Point `MONGODB_URI` at a production Atlas cluster with a least-privilege user and IP allowlist; replica set required.
- `SSLCOMMERZ_IS_LIVE=true` only with live store credentials; configure the IPN URL (`${BACKEND_URL}/api/payments/sslcommerz/ipn`) in the SSLCommerz merchant panel if required.
- Set `TRUST_PROXY` to the number of proxies in front of the app (e.g. `1` behind Render/Nginx) so rate limits use real client IPs.
- Keep `.env` only on the server/secret manager; never commit it. `.env.example` has placeholders only.
- `BETTER_AUTH_JWKS_URL` and `BETTER_AUTH_URL` must be reachable from the API process itself (the app fetches its own JWKS endpoint to verify tokens).

## 4. Test environment

Tests never read `.env`. `tests/setup-env.ts` sets deterministic test values before importing `src/config/env.ts`: `PORT=4599`, `MONGODB_DB_NAME=loopwise_test`, `MONGODB_URI=<memory-server replset>`, `AI_RATE_LIMIT_MAX=3`, `MAX_UPLOAD_SIZE_MB=1`, `ANALYTICS_TIMEZONE=Asia/Dhaka`, dummy provider credentials, high rate limits, `LOG_LEVEL=silent`. External providers are stubbed in tests; no real credentials are needed.

## 5. Secret hygiene

- Logs redact `authorization`, `cookie`, `set-cookie`, `password`, `newPassword`, `secret`, `apiKey`, `token`, `store_passwd`, `GEMINI_API_KEY`, `BETTER_AUTH_SECRET`.
- Health endpoint and error envelopes never include env values or stack traces.
- If a secret is ever pasted into a ticket/chat/commit, rotate it immediately (Better Auth secret rotation invalidates sessions/JWT keys; regenerate provider keys in their dashboards).
