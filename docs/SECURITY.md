# LOOPWISE Backend — Security Model & Controls

> Threat-model-driven summary of every security control in the backend, where it lives in code, and how it is verified.

## 1. Roles & authorization

- **Exactly three roles**: `ADMIN`, `OPERATOR`, `CUSTOMER`. No fourth role, no public role selection.
- **Public registration is always `CUSTOMER`.** The Better Auth `user` model declares `role`, `isActive`, `mustChangePassword`, `imagePublicId` with `input: false`, so privilege fields in registration/social payloads are ignored by Better Auth; a `user.create.before` hook additionally forces `role='CUSTOMER'`, `isActive=true`, `mustChangePassword=false`. Tests cover injected `role: 'ADMIN'`, `isAdmin: true`, `isOperator: true`.
- **Only Admin provisions Operators** via `POST /api/admin/operators` (Admin role required, strict body). The account is created through Better Auth's server-side sign-up (`signUpEmail`) so password hashing/session management stays inside Better Auth; role `OPERATOR` and `mustChangePassword=true` are set server-side afterwards, sessions are removed, and any failure rolls back the account (`deleteAuthUserCascade`).
- **Admin bootstrap is CLI-only** (`scripts/bootstrap-admin.ts`): refuses to run if any ADMIN exists or if the email is already registered, requires `BOOTSTRAP_ADMIN_NAME/EMAIL` and a strong password (≥8 chars, letter+number; env or hidden interactive prompt), never prints the password, verifies the role update, deletes sessions and rolls back on failure. No HTTP endpoint can create or promote an Admin.
- **Users can never change their own role or activation.** Profile update (`PATCH /api/customer/profile`) accepts only `name`, `phone`, `imageUrl`+`imagePublicId`; operator update accepts only `name`, `phone`, `isActive`. Both use strict Zod objects, so unknown fields (`role`, `isActive`, `email`, `password`, …) are rejected with `422`.
- **Centralized middleware** (`src/auth/middleware.ts`):
  - `authenticate` — requires `Authorization: Bearer <jwt>`, verifies the token, loads the current DB user, attaches `req.user`.
  - `requireActiveUser` — rejects `isActive === false` with `403 ACCOUNT_INACTIVE` on every request (DB is checked each time, so deactivation is immediate even for already-issued tokens).
  - `requirePasswordChanged` — blocks Operators still on the temporary password from all business APIs (`403 FORBIDDEN`, `errors:[{reason:'PASSWORD_CHANGE_REQUIRED'}]`).
  - `requireRole(...roles)` — compares against the **database** role (never the token claim or request body).
  - `requireResourceOwnership(loader, isOwner)` — returns the identical `404` for missing and non-owned resources (no existence oracle); used for customer request/payment details and operator assigned requests.

### Route protection matrix

| Area | Middleware stack |
| --- | --- |
| `GET /` | public, unrate-limited (service metadata only) |
| `GET /health`, `GET /api/health` | public, unrate-limited (DB ping; no secrets) |
| `/api/auth/*` (Better Auth) | rate-limited (non-GET) via `authLimiter`; Better Auth handles auth |
| `GET /api/auth/me` | `authenticate`, `requireActiveUser` |
| `GET /api/categories*`, `GET /api/areas` | public catalog (active rows only) |
| `GET /api/recycling-centers` | `authenticate`, `requireActiveUser`, `requirePasswordChanged` (any active role) |
| `POST /api/uploads`, `GET/PATCH /api/notifications*` | `authenticate`, `requireActiveUser`, `requirePasswordChanged` + `uploadLimiter` for uploads |
| `POST /api/ai/chat` | `authenticate`, `requireActiveUser`, `requirePasswordChanged`, `aiLimiter` (any active role) |
| `/api/customer/*` | `authenticate`, `requireActiveUser`, `requirePasswordChanged`, `requireRole('CUSTOMER')` + ownership guards on `/requests/:id`, `/payments/:id` |
| `/api/operator/*` | `authenticate`, `requireActiveUser`, `requirePasswordChanged`, `requireRole('OPERATOR')` + assignment guard on `/requests/:id*` |
| `/api/admin/*` | `authenticate`, `requireActiveUser`, `requireRole('ADMIN')` |
| `POST /api/payments/sslcommerz/{success,fail,cancel,ipn}` | public gateway callbacks; verified server-side; global API limiter |

## 2. Authentication & JWT

- **Better Auth** with the official MongoDB adapter is the only credential/session system. Password hashing, email/password signin/signup, Google OAuth (enabled only when `GOOGLE_CLIENT_ID/SECRET` exist), sign-out and password change are handled by Better Auth.
- **JWT** via Better Auth's official `jwt()` plugin: EdDSA (Ed25519) keys in the `jwks` collection; `GET /api/auth/token` issues a short-lived token (`BETTER_AUTH_JWT_EXPIRATION`, default `15m`) carrying `sub`, `id`, `email`, `name`, `role`; `GET /api/auth/jwks` publishes public keys.
- **Verification** (`src/auth/jwt.ts`): `jose.createRemoteJWKSet` + `jwtVerify` with `issuer`, `audience` (`BETTER_AUTH_JWT_ISSUER/AUDIENCE`, defaulting to `BETTER_AUTH_URL`) and `exp`/`nbf` checks (`clockTolerance: 5s`). Missing `Bearer` scheme, malformed tokens, forged signatures, wrong issuer/audience, expired tokens all produce `401 UNAUTHENTICATED`.
- No shared JWT secret is used for API verification; the authorization server public key set (JWKS) is the trust root.
- **Session invalidation**: deactivated users are blocked at session creation (`databaseHooks.session.create.before` throws `APIError('FORBIDDEN')`), Admin updates deleting operator sessions remove all Better Auth sessions for that user, and `authenticate` re-checks `isActive` for existing JWTs.
- **Subject integrity**: after verifying the JWT, the user record is reloaded from the DB by `payload.sub`; the role/status used downstream always comes from the DB.

## 3. Input validation & injection resistance

- Every endpoint declares Zod schemas for params, query and body; `validate` replaces raw input with parsed `req.validated` values and controllers only read `req.validated`.
- Object schemas use `z.strictObject`, so unexpected/privileged fields are rejected (`422 VALIDATION_ERROR`) instead of silently mass-assigned. Update schemas require at least one allowed field; paired fields (`imageUrl`/`imagePublicId`, `collectionProofUrl`/`collectionProofPublicId`) must be supplied together.
- Identifiers are validated as 24-hex ObjectIds before conversion (`objectIdSchema`, `toObjectId`); no raw query/body objects are passed into Mongo filters. Sort fields come from whitelists/enums. Search terms are passed through `escapeRegex` before building `$regex` filters.
- Numeric business inputs are bounded (weights: integer grams 1..1,000,000; prices: integer 1..10,000,000 minor units; page size ≤100; message lengths; upload MB limit 1–20).
- Date-only strings are strict `YYYY-MM-DD` with calendar validation (`isValidDateOnly`) and business-range refinements (preferred date window, schedule date not in past, collection date not in future).

## 4. Business-integrity controls (server-side truth)

- **Fees are always derived server-side.** Unit-price snapshots come from the DB at request creation; estimated fee uses those prices; final fee uses actual collected weights × **saved** unit prices; payment amount always uses the stored `finalFee`. Client-supplied prices/fees/amounts are not part of any schema.
- **Ownership is derived from the verified token** for customer creation/lists/cancel/profile/payments and operator assignment checks; `customerId`, `operatorId`, `recipientId`, `status`, `paymentStatus` are never accepted from client bodies.
- **Atomic state transitions** via `transitionRequest` (conditional `findOneAndUpdate`) prevent lost updates and concurrent invalid transitions; every transition appends an immutable timeline entry. Generic status patches do not exist.
- **Payment integrity**:
  - `Payment` has DB-level partial unique indexes: at most one `PAID` and one `PENDING` attempt per request, unique `transactionId`, unique `idempotencyKey`, unique non-null `gatewaySessionId`.
  - Successful settlement requires server-side validator API confirmation (`VALID`/`VALIDATED`), matching `tran_id`, exact amount and currency, store id, and session key when present. Browser redirects are never treated as proof of payment.
  - Settlement is an idempotent transaction (`Payment PAID` + `Request PAID` + notification); replays and concurrent callbacks are safe, and unique-index conflicts are resolved as idempotent success when the payment is already `PAID`.
  - Fail/cancel only move a `PENDING` attempt to `FAILED` and can never mark a request paid or downgrade a `PAID` attempt. Pending attempts expire after `PAYMENT_SESSION_TTL_MINUTES`. Customers can retry with a new session.
  - No card data is stored; only sanitized gateway metadata and `gatewayValidationReference`.
- **Recycling integrity**: unique `{requestId, categoryId}`, exact integer reconciliation `recyclable + nonRecyclable === actualWeight`, collected-weight equality, `PROCESSED` immutability, active center requirement, all-or-nothing validation in a transaction, and completion requires all categories `PROCESSED` with reconciled totals.
- **Upload verification**: magic-byte MIME detection (JPEG/PNG/WebP), declared MIME must equal detected type, file extension must match the type, size enforced by multer and service, folder chosen per purpose. A durable `UploadAsset` registry requires business writes to **claim** an asset owned by the same user with the right purpose (and request binding for collection proofs), blocking arbitrary external URLs. Claims use an atomic conditional update on `consumedAt: null`, so only one concurrent record can claim an upload; failed non-transactional category/profile record writes release the claim. Cloudinary asset creation failure or DB persist failure triggers best-effort Cloudinary destroy to avoid orphans. Collection proof uploads are restricted to the assigned Operator for requests in `APPROVED`/`SCHEDULED`.

## 5. HTTP hardening

- **Helmet** defaults on all responses; `x-powered-by` disabled.
- **CORS allowlist**: only `FRONTEND_URL` (normalized) and `CORS_ADDITIONAL_ORIGINS` are allowed, with `credentials: true`; allowed headers limited to `Content-Type`, `Authorization`, `Idempotency-Key`, `X-Request-Id`; exposed header `X-Request-Id`. Requests without an `Origin` header (server-to-server/curl) are not granted CORS response headers but still need valid auth.
- **Rate limiting** (`express-rate-limit` v8, standardized `draft-8` headers, custom `429 RATE_LIMITED` envelope):
  - Global API `RATE_LIMIT_MAX` / 15 min (`/api`).
  - Auth non-GET `/api/auth/*` `AUTH_RATE_LIMIT_MAX` / 15 min.
  - Payment sessions `PAYMENT_RATE_LIMIT_MAX` / 15 min (before authentication to blunt flooding).
  - Uploads 60 / 15 min; AI chat `AI_RATE_LIMIT_MAX` / 60 s per IP (applied before validation; tested).
  - `TRUST_PROXY` controls Express `trust proxy` so rate limits key on the real client IP behind a known number of proxies; set it correctly in production.
- **Body limits**: JSON/urlencoded 1 MB; multipart memory storage with `fileSize = MAX_UPLOAD_SIZE_MB` and 1 file max, 5 fields max, 1 KB field size. Oversized files → `413 UPLOAD_ERROR`.
- **Error hygiene**: `errorHandler` maps known errors to safe envelopes; unknown errors are logged server-side with stack only in logs and return `500 { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' }`. Never returns stack traces, MongoDB errors, or provider raw payloads to clients. Duplicate-key errors → `409 CONFLICT` without exposing index internals.
- **Logging redaction**: Pino redacts `authorization`, `cookie`, `set-cookie`, `password`, `newPassword`, `secret`, `apiKey`, `token`, `store_passwd`, `GEMINI_API_KEY`, `BETTER_AUTH_SECRET`. Logs emit only metadata/reasons for provider/payment failures. `GET /`, `/health` and `/api/health` never expose environment variable values, credentials, URIs or keys (only non-sensitive status, environment name, timestamps and routing links).

## 6. Secrets & configuration

- `.env.example` contains placeholders only; `.gitignore` excludes `.env`, `.env.*` (except `.env.example`), `dist/`, `coverage/`, `node_modules/`, logs.
- All required env keys are validated at startup (`src/config/env.ts`); the server refuses to start with missing/invalid values (e.g. `BETTER_AUTH_SECRET < 32 chars`). Optional provider credentials gate their features; unconfigured integrations return `503 SERVICE_UNAVAILABLE` rather than leaking or crashing.
- Bootstrap admin password is read from `BOOTSTRAP_ADMIN_PASSWORD` (recommended to be set only for the one-time run and removed afterwards) or entered via a hidden interactive prompt; never logged.
- Provider credentials (SSLCommerz store password, Gemini key, Cloudinary secret, Google secret, Better Auth secret) are only used server-side in their clients and sent only to official provider endpoints over HTTPS.

## 7. Third-party integration security notes

- **SSLCommerz**: `SSLCOMMERZ_IS_LIVE=false` default (sandbox). Live mode must only be enabled with real credentials. Store password is sent only to SSLCommerz over HTTPS (POST body for session init, query string for validator, as required by the API). Only whitelisted metadata is persisted. The validator response is the sole source of truth for payment success.
- **Cloudinary**: API secret stays server-side; uploads use unsigned-in-server stream with server-side configuration. Only secure URLs and public IDs are stored/returned. Allowed MIME types are restricted and re-validated server-side.
- **Gemini**: API key only in server env and the official `@google/genai` SDK. Only the user's chat messages and public catalog data (active category names/descriptions/prices/examples and active area names/cities) are sent — never account, request, payment or notification data. System instruction is server-controlled; replies are sanitized and length-capped (≤8000 chars); errors are mapped to generic `502`/`504` messages; timeout via `AbortController` (`GEMINI_TIMEOUT_MS`).

## 8. Known limitations / operational guidance

- Rate limit storage is in-memory per process; for multi-instance deployments place a shared limiter (or API gateway rate limiting) in front. Configure `TRUST_PROXY` accurately.
- MongoDB must be a replica set for transactions (Atlas by default). Ensure network access/TLS and least-privilege DB credentials.
- The `GET /api/auth/jwks` endpoint must be reachable by the backend itself at `BETTER_AUTH_JWKS_URL` (in split deployments, point it at the public backend URL).
- Deactivated accounts remain in the auth database (soft-disabled) to preserve relational history; hard deletion is only done for unused Operators.
- No refresh-token endpoint is implemented in this backend; the frontend re-obtains a fresh JWT via `GET /api/auth/token` with the Better Auth session cookie (or re-authenticates). JWT expiry is intentionally short.
- Optional email verification/password reset flows rely on Better Auth's defaults; no transactional email provider is configured in this deliverable.

## 9. Security test evidence

| Control | Test |
| --- | --- |
| Public signup always CUSTOMER; injected privilege fields ignored | `tests/auth-rbac.test.ts` |
| Duplicate email rejected; inactive account cannot sign in / use valid token | `tests/auth-rbac.test.ts`, `tests/admin.test.ts` |
| Malformed/missing/forged JWT rejected; JWKS flow works; logout invalidates session | `tests/auth-rbac.test.ts` |
| Role boundaries for every area; unauthenticated 401; operator temp-password block; cross-owner 404 | `tests/auth-rbac.test.ts`, `customer-workflow.test.ts`, `operator-workflow.test.ts`, `payments.test.ts` |
| Privilege/mass-assignment fields rejected (profile, registration, requests) | `tests/customer-workflow.test.ts`, `tests/auth-rbac.test.ts` |
| Payment forgery: amount/currency/tran/status/session/store mismatch, missing val_id, validator outage, replays, fail/cancel cannot pay | `tests/payments.test.ts` |
| Upload spoofing: magic bytes, MIME mismatch, extension mismatch, size limit, unknown fields, ownership/purpose claims, intended cleanup | `tests/shared.test.ts`, `tests/admin.test.ts` |
| AI validation, provider errors/timeouts, rate limit, deactivated user blocked | `tests/shared.test.ts` |
| Admin CRUD guards (used records cannot be deleted; inactive operators cannot be assigned; request deletion blocked with records) | `tests/admin.test.ts` |
