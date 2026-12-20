# LOOPWISE Backend — Architecture

> Smart Waste Collection & Recycling Platform — Express 5 + TypeScript (ESM) + MongoDB/Mongoose + Better Auth.

## 1. High-level overview

```
┌──────────────────────────────────────────────────────────────────────────┐
│                        Next.js Frontend (separate)                        │
│   • Calls Better Auth endpoints for signup / signin / social / password   │
│   • Obtains short-lived JWT (GET /api/auth/token, session cookie)         │
│   • Calls business API with  Authorization: Bearer <jwt>                  │
└───────────────────────────────┬──────────────────────────────────────────┘
                                │ HTTPS (CORS allowlist)
┌───────────────────────────────▼──────────────────────────────────────────┐
│                         Express 5 Application (src/app.ts)                │
│  helmet → cors → requestLogger → /api/health → rate limits → json parser  │
│                                                                           │
│  /api/auth/me   (custom JWT-protected identity endpoint)                   │
│  /api/auth/*    (Better Auth node handler — mounted BEFORE express.json)   │
│  /api/*         (globalApiLimiter + business routers)                      │
│  notFoundHandler → errorHandler (standard envelopes, no leaks)            │
└───────┬───────────────────────┬────────────────────────┬──────────────────┘
        │                       │                        │
        ▼                       ▼                        ▼
  Middleware chain       Service layer              Integrations
  authenticate           business rules             Better Auth (Mongo adapter,
  requireActiveUser      transitions, fees           JWT plugin + JWKS)
  requirePasswordChanged aggregations               MongoDB (Mongoose + native Db)
  requireRole(...)       idempotency, tx            SSLCommerz client (sandbox/live)
  requireResourceOwnership                          Cloudinary client
  validate (Zod)                                    Gemini client (@google/genai)
        │                                           Notification side effects
        ▼
   MongoDB replica set (transactions)
   └─ Better Auth collections: user, session, account, verification, jwks
   └─ Business collections: wastecategories, serviceareas, collectionrequests,
      payments, recyclingrecords, recyclingcenters, notifications, uploadassets
```

## 2. Directory structure

```
docs/                       Requirement docs, audit, contract, data model, runbooks
scripts/
  bootstrap-admin.ts        One-time secure ADMIN creation (CLI only, never a route)
  seed-recycling-centers.ts  Idempotent demo recycling centers (isDemoData: true)
  seed-demo-data.ts         Idempotent demo categories, areas and centers (--refresh overwrites)
  lib/seed-data.ts          Shared demo center seed definitions
src/
  app.ts                    Express app assembly (order-sensitive: auth before JSON)
  server.ts                 Bootstrap: env → DB connect → ensureAuthIndexes → listen → graceful shutdown
  config/
    env.ts                  Zod-validated environment (fails fast; derived feature flags)
    database.ts             Mongoose connection, pingDatabase(), connection event logs
    logger.ts               Pino logger with redaction
  auth/
    auth.ts                 Better Auth config (Mongo adapter, JWT plugin, hooks, fields)
    jwt.ts                  Remote JWKS verification (jose): alg/iss/aud/exp checks + cache
    middleware.ts           authenticate, requireActiveUser, requireRole,
                            requirePasswordChanged, requireResourceOwnership
    user.repository.ts      Native MongoDB access to Better Auth `user`/auth collections
    types.ts                PublicUser / AuthUser types
  common/
    constants/index.ts      Roles, status enums, limits, notification/upload types, error codes
    errors/AppError.ts      AppError + helpers (validationError, notFound, forbidden, conflict, …)
    middleware/
      validate.ts           Zod validation for params/query/body → req.validated
      errorHandler.ts       Central error envelope mapper
      notFound.ts           404 envelope
      requestLogger.ts      pino-http with request id + redaction
      rateLimiters.ts       globalApiLimiter, authLimiter, paymentSessionLimiter,
                            uploadLimiter, aiLimiter (+ test reset helper)
    utils/
      money.ts              Integer minor units arithmetic + fee rounding
      dates.ts              Asia/Dhaka-safe date-only & month helpers
      imageType.ts          Magic-byte image detection + extension mapping
      mongo.ts              ObjectId helpers, regex escape, duplicate-key detection
      normalize.ts          Name normalization for uniqueness
      requestNumber.ts      Unique human request numbers (LW-YYYYMMDD-XXXXXX)
      response.ts           sendSuccess, pagination meta, paginated()
    validators/common.ts    Shared Zod primitives (email, phone, ObjectId, pagination, dates)
  modules/
    users/                  Customer profile, Admin operator management (controller/service/router/validation)
    categories/             WasteCategory model/service/controller/routes/validation
    areas/                  ServiceArea model/service/controller/routes/validation
    requests/               CollectionRequest model, serializers, transition service,
                            customer/operator/admin services+controllers+routes, validation
    recycling/              RecyclingRecord model, recycling service, validation
    recycling-centers/      Minimal RecyclingCenter model + active list route
    payments/               Payment model, SSLCommerz client, payment service/controller/routes/validation
    uploads/                UploadAsset model, Cloudinary client, uploads service/controller/routes/validation
    notifications/          Notification model, service/controller/routes/validation
    analytics/              Role-scoped aggregation service + dashboard/analytics routes
    ai/                     Gemini client, AI service/controller/routes/validation
  routes/
    index.ts                Aggregates every `/api/*` router (mount order matters)
    root.routes.ts          GET / (safe service discovery metadata)
    health.routes.ts        Shared handler for GET /health and GET /api/health
tests/
  global-setup.ts           Starts mongodb-memory-server replica set, writes URI
  setup-env.ts              Test-only env vars (dummy provider creds, high limits)
  helpers/app.ts            Server lifecycle, DB reset, users, workflow API helpers, seeds, TINY_PNG
  auth-rbac.test.ts         Auth/JWT/RBAC/deactivation/password-change/health
  customer-workflow.test.ts Catalog, request creation/pricing, listing, cancel, profile, dashboard
  operator-workflow.test.ts Approval/assignment, listing/ownership, schedule, collection, recycling, complete
  payments.test.ts          Sessions, idempotency, gateway errors, callbacks/IPN, settlement, retries
  admin.test.ts             Category/area/operator CRUD & guards, admin request management
  shared.test.ts            Notifications, uploads (Cloudinary mocked), AI (Gemini mocked)
  analytics.test.ts         Role-scoped aggregations, verified revenue, empty-dataset shapes
```

## 3. Request lifecycle

1. `helmet()` sets security headers; `cors()` allows configured origins (`FRONTEND_URL` + extras) with credentials and `Authorization`, `Idempotency-Key`, `X-Request-Id` headers.
2. `requestLogger` assigns/propagates `X-Request-Id` and logs structured request metadata (authorization/cookie redacted).
3. `/`, `/health` and `/api/health` bypass rate limits and auth; health probes use the shared `pingDatabase` handler and are excluded from request logs.
4. Non-GET `/api/auth/*` passes `authLimiter`. `/api/auth/me` is served by our JWT middleware; everything else under `/api/auth` is the Better Auth node handler (before `express.json()`).
5. `express.json()` / `express.urlencoded()` parse bodies (1 MB limit).
6. `/api` applies `globalApiLimiter`, then `apiRouter` (see route table in `docs/API_CONTRACT.md`).
7. Each protected router runs:
   `authenticate` (verify Bearer JWT via JWKS + load DB user) → `requireActiveUser` → (for Operator business APIs) `requirePasswordChanged` → `requireRole(...)`.
8. `validate` parses `params`/`query`/`body` with strict Zod schemas and stores results in `req.validated`.
9. `requireResourceOwnership` loads the target document and verifies ownership/assignment; mismatch or missing → the same **404**.
10. Controller calls the service; business rules, transactions and notifications live in the service.
11. `sendSuccess` sends `{ success: true, message, data }`; any error goes to `errorHandler` which produces `{ success: false, message, code, errors }` with no stack traces or secret leakage.

## 4. Authentication architecture

- **Better Auth** is the single authentication system, using the official MongoDB adapter on the same database (`mongodbAdapter(getDb())`).
- Fields: `name, email, phone` (client-settable, phone validated), and server-controlled `role` (default `CUSTOMER`), `isActive` (default `true`), `mustChangePassword` (default `false`), `imagePublicId` — all declared with `input: false` so clients can never set them. A `user.create.before` hook additionally forces `role='CUSTOMER'`, `isActive=true`, `mustChangePassword=false` on every Better Auth signup.
- A `session.create.before` hook rejects sessions for missing/inactive users, so deactivated accounts cannot sign in even through social login flows.
- An `account.update.after` hook clears `mustChangePassword` once a credential password is set/changed (Operator first-login flow).
- **JWT plugin**: `jwt({ jwt: { issuer, audience, expirationTime, definePayload } })` issues EdDSA (Ed25519) JWTs via `GET /api/auth/token` and exposes the public key set at `GET /api/auth/jwks`. Payload includes `sub`, `id`, `email`, `name`, `role`.
- **Express verification** (`src/auth/jwt.ts`): `jose.createRemoteJWKSet(new URL(env.effectiveJwksUrl))` with caching, `jwtVerify` enforcing signature, `iss`, `aud`, `exp`; rejects non-`Bearer` headers and malformed tokens.
- After signature verification, `authenticate` loads the user **from the database** and attaches `req.user`; `requireActiveUser` rejects `isActive === false` with `403 ACCOUNT_INACTIVE`. Roles are never read from the token or request body for authorization decisions.

## 5. Data access & transactions

- Mongoose models hold business data; Better Auth collections (`user`, `session`, `account`, `verification`, `jwks`) are owned by Better Auth and accessed read/whitelist-update only through `src/auth/user.repository.ts` using the native driver (`mongoose.connection.getClient().db(MONGODB_DB_NAME)`).
- **Money** is stored as integer minor units (poisha for BDT). **Weights** are integer grams. Line fee = `ceil(weightGrams * pricePerKgMinor / 1000)`, summed per line (`src/common/utils/money.ts`). No floating point fee math, no client-supplied values.
- **Multi-document transactions** (`mongoose.startSession()` + `withTransaction`) are used for: request creation with upload claims, collection `SCHEDULED→COLLECTED→AWAITING_PAYMENT`, recycling batch upserts, payment settlement (`Payment PAID` + `Request PAID` + notification), and payment session initiation. Requires a replica set (Atlas or `mongodb-memory-server` replset in tests).
- **Atomic transitions**: `transitionRequest()` in `src/modules/requests/request-transition.service.ts` performs one conditional `findOneAndUpdate({_id, status: {$in: from}, ...match})` with `$set` + `$push timeline`. If no document matches, it inspects the current state and throws `404` (operator no longer assigned) or `409 INVALID_TRANSITION` with current/allowed statuses.

## 6. Module responsibilities

| Module | Key responsibilities |
| --- | --- |
| `auth` | Better Auth config, JWKS verification, auth middleware, auth-user repository, cascade delete |
| `users` | Customer profile read/update; Admin operator CRUD/statistics; rollback on provisioning failure |
| `categories` | Admin CRUD with duplicate-name handling, usage guards, upload-claim for images, public active catalog |
| `areas` | Admin CRUD, uniqueness per city, usage guards, public active list |
| `requests` | Creation with price snapshots & estimated fee; customer list/cancel; operator schedule/collection/complete; admin list/detail/approve/reject/reassign/cancel/delete; central transition service; detail/list serializers |
| `recycling` | Per-category recycling records (PENDING/PROCESSED), weight reconciliation, PROCESSED immutability, operator paid-processing list |
| `recycling-centers` | Minimal active center list for operators (seeded demo data) |
| `payments` | SSLCommerz session init, callback/IPN verification via validator API, idempotent settlement, retries, customer payment history |
| `uploads` | Strict multipart validation, magic-byte sniffing, size limits, Cloudinary upload/destroy, `UploadAsset` registry & claim |
| `notifications` | Own-scoped listing/reads; workflow notifications with derived recipients |
| `analytics` | Role-scoped aggregation pipelines for dashboards and `/analytics` |
| `ai` | System instruction with authoritative catalog injection, Gemini call with timeout, reply sanitization, error mapping |

## 7. External integrations design

All three third-party clients are thin, mutable objects with an `isConfigured()` check and clearly typed methods, so they can be stubbed in tests and swapped without touching business logic:

- `sslcommerzClient` (`initSession`, `validateTransaction`) — sandbox host by default (`SSLCOMMERZ_IS_LIVE=false`), official session + validator endpoints.
- `cloudinaryClient` (`uploadImage`, `destroy`) — stream upload with size-capped transformation, `destroy` with `invalidate:true` (best-effort for cleanup).
- `geminiClient` (`generateReply`) — official `@google/genai` SDK (`models.generateContent` with `config.systemInstruction` + `abortSignal`).

## 8. Error handling & envelopes

```
Success: { "success": true, "message": "…", "data": { … } }
Error:   { "success": false, "message": "…", "code": "MACHINE_CODE", "errors": [ … ] }
Paginated data: { "items": [...], "meta": { page, limit, total, totalPages, hasNextPage, hasPreviousPage } }
```

Error codes: `VALIDATION_ERROR` (422), `UNAUTHENTICATED` (401), `FORBIDDEN` (403), `ACCOUNT_INACTIVE` (403), `NOT_FOUND` (404), `CONFLICT` (409), `INVALID_TRANSITION` (409), `PAYMENT_PENDING` (409), `RATE_LIMITED` (429), `UPLOAD_ERROR` (413/422), `UPLOAD` payload too large (413), `PAYMENT_GATEWAY_ERROR` (502), `AI_PROVIDER_ERROR` (502), `AI_TIMEOUT` (504), `SERVICE_UNAVAILABLE` (503), `INTERNAL_ERROR` (500). The list of codes is the source of truth in `src/common/constants/index.ts`.

## 9. Configuration & startup

`src/config/env.ts` validates all environment variables with Zod at import time and fails fast with a readable list of missing/invalid keys. Derived flags (`googleEnabled`, `cloudinaryEnabled`, `geminiEnabled`, `sslcommerzEnabled`, `corsOrigins`, `allowedImageTypes`, effective JWT issuer/audience/JWKS URL) drive runtime behavior. Optional integrations left unconfigured return `503 SERVICE_UNAVAILABLE` on their endpoints instead of crashing the server.

`src/server.ts` connects MongoDB (retries/fails fast), ensures auth indexes (`ensureAuthIndexes`), starts listening on `PORT`, logs startup, and handles `SIGINT`/`SIGTERM` + unhandled errors with graceful shutdown.

## 10. Design decisions & trade-offs

- **Deactivate instead of delete** for used categories, areas and operators to preserve historical integrity (request snapshots remain valid even if a category name/price changes later).
- **Two partial unique indexes on `Payment`** (`{requestId, status:'PAID'}` and `{requestId}` with `status:'PENDING'`) enforce at most one successful and one live attempt per request at the database level, using distinct key patterns for MongoDB 4.4+ compatibility.
- **Gateway initiation happens outside the DB transaction**: the PENDING attempt is committed first (with a unique pending index preventing concurrent double-init), then SSLCommerz is called; failure marks the attempt FAILED and the request paymentStatus FAILED so the customer can retry. Stale PENDING attempts past `PAYMENT_SESSION_TTL_MINUTES` are lazily expired on the next session request.
- **Uploads are two-step**: `POST /api/uploads` stores a verified `UploadAsset` bound to the authenticated user and purpose; business writes (category image, profile image, waste image, collection proof) must claim that asset via `claimUploadAsset` (atomic conditional claim on `consumedAt: null`), preventing attachment of arbitrary external URLs or concurrent reuse of one upload. Request/collection claims run inside MongoDB transactions; category/profile claims release on a failed record write.
- **Analytics query real collections** with role scope applied at the pipeline level (`ADMIN`: all; `OPERATOR`: `assignedOperatorId` / payment lookup to assigned requests / recycling `operatorId`; `CUSTOMER`: own requests/payments). Zero-filled 12-month series use `ANALYTICS_TIMEZONE` and always end with the current month.
- **Directory note**: The spec's suggested `src/database/` and `modules/operators`, `modules/collection` are consolidated into `src/config/database.ts`, `src/modules/users/` (operator accounts) and `src/modules/requests/` (collection lifecycle), keeping each module's model/validation/service/controller/routes split intact.
