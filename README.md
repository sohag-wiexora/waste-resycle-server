# LOOPWISE — Smart Waste Collection & Recycling Platform (Backend)

**Waste. Reimagined.**

Production-ready backend for **LOOPWISE**, built with **Express 5 + TypeScript (ESM) + MongoDB/Mongoose + Better Auth (JWT/JWKS)**. It covers the full Assignment 10 specification: role-based access control, waste category and service-area management, the collection request lifecycle, SSLCommerz payments, recycling records, notifications, Cloudinary uploads, a Google Gemini AI assistant, real MongoDB aggregation analytics and structured observability.

## Live deployment

| Service | URL |
| --- | --- |
| Frontend (Next.js) | https://waste-resycle-frontend.vercel.app |
| Backend API | https://waste-resycle-server.onrender.com |
| Health check | https://waste-resycle-server.onrender.com/health |

The frontend talks to `/api/*` through its own origin (Vercel rewrite to the backend), and the backend verifies every protected request with a Better Auth-issued Bearer JWT.

---

## Features

### Authentication, roles & security
- Exactly three roles: `ADMIN`, `OPERATOR`, `CUSTOMER`.
- **Better Auth** with the MongoDB adapter: email/password registration and login, optional Google OAuth, secure logout, session handling, and the JWT plugin (EdDSA/Ed25519 keys exposed through JWKS).
- Public registration always creates a `CUSTOMER`; privilege fields (`role`, `isActive`, `isAdmin`, etc.) are never accepted from clients.
- The Express API verifies every Bearer JWT against JWKS (`iss`, `aud`, `exp`, signature), loads the current database user, checks `isActive` and enforces roles/ownership server-side on every private route.
- One-time **Admin bootstrap** CLI only (no HTTP endpoint creates Admins). Admins create Operators with a temporary password; Operators must change it on first login before using business APIs.
- Central middleware: `authenticate`, `requireActiveUser`, `requirePasswordChanged`, `requireRole`, `requireResourceOwnership`.
- Helmet, CORS allowlist, per-IP rate limiting (global/auth/payment/AI), Zod validation for params/query/body, structured Pino logs with secret redaction, request IDs, centralized error envelope, no stack traces in production responses.

### Catalog
- **Waste Categories** (Admin-managed; power all public category/service displays): name, description, required Cloudinary image (`imageUrl` + `imagePublicId`), accepted waste examples, price per kg, `ACTIVE/INACTIVE` status, search/filter/sort/pagination.
- Used categories cannot be deleted; deactivate instead. Historical requests keep category name and unit-price snapshots.
- **Service Areas**: area name, city/district, description, status. Customers can select active areas only; used areas are deactivated rather than deleted.
- Public catalog endpoints: `GET /api/categories`, `GET /api/categories/:id`, `GET /api/areas`.

### Collection request lifecycle
- Customer creates a request with active categories, estimated weights, pickup address, active area, preferred date/time slot and optional instructions.
- Backend fetches real category prices, calculates the estimated fee, stores name/price snapshots, generates a unique request number (`LW-...`), sets status `REQUESTED` and payment status `UNPAID`, and notifies Admins.
- **Admin**: search/filter requests, approve and assign an active Operator, reject with reason, reassign before collection, cancel before collection.
- **Operator** (assigned requests only): view assigned work, confirm pickup schedule, record actual weights/collection notes/proof; backend calculates the final fee from saved unit-price snapshots.
- **Customer**: list/search/filter own requests, view full detail with timeline, scheduled pickup and recycling summary; cancel only in `REQUESTED`, `APPROVED`, `SCHEDULED`.
- Central transition service validates current status, requested transition, actor, role, ownership, required fields and related payment state using atomic conditional updates; every transition is recorded in the request timeline.

### Request workflow
```text
REQUESTED → APPROVED → SCHEDULED → COLLECTED → AWAITING_PAYMENT → PAID → COMPLETED
                 ↘ REJECTED          ↘ CANCELLED (before collection only)
```
- **Request statuses:** `REQUESTED`, `APPROVED`, `REJECTED`, `SCHEDULED`, `COLLECTED`, `AWAITING_PAYMENT`, `PAID`, `COMPLETED`, `CANCELLED`.
- **Payment statuses (separate field):** `UNPAID`, `PENDING`, `PAID`, `FAILED`.
- **Recycling processing statuses:** `PENDING`, `PROCESSED`.

### Payments (SSLCommerz only)
- Session creation: `POST /api/payments/:requestId/session` — Customer-owned request in `AWAITING_PAYMENT` with a positive stored `finalFee`; amount and currency always come from the database.
- Supports `Idempotency-Key` header or body key (8–100 chars), server-generated fallback key, stale `PENDING` expiry (`PAYMENT_SESSION_TTL_MINUTES`), and `409 PAYMENT_PENDING` when a live session already exists.
- Public gateway callbacks:
  - `POST /api/payments/sslcommerz/success`
  - `POST /api/payments/sslcommerz/fail`
  - `POST /api/payments/sslcommerz/cancel`
  - `POST /api/payments/sslcommerz/ipn`
- Browser redirects are never trusted. A successful callback/IPN is verified through the SSLCommerz validator API (status `VALID`/`VALIDATED`, `tran_id`, exact amount, currency, store and session match) before settlement.
- Settlement is idempotent and transactional: payment `PAID`, request `AWAITING_PAYMENT → PAID`, `paymentStatus=PAID`, timeline entry and `PAYMENT_COMPLETED` notification commit together.
- Duplicate prevention: unique `transactionId`, unique `idempotencyKey`, partial unique `gatewaySessionId`, at most one `PENDING` and one `PAID` payment per request, plus conflict checks in the settlement transaction.
- Fail/cancel callbacks can only fail a `PENDING` attempt; they never mark anything paid or downgrade a `PAID` payment. Failed/cancelled attempts can be retried with a new session; a later valid callback for a `PENDING`/`FAILED` attempt can still settle it.
- Customer payment history: `GET /api/customer/payments`, `GET /api/customer/payments/:id` (own records only).
- The frontend result pages (`/payment/success`, `/payment/failed`, `/payment/cancelled`) re-fetch authoritative state from the API.

### Recycling & completion
- `GET /api/operator/recycling` lists assigned paid requests requiring processing.
- `PATCH /api/operator/requests/:id/recycling` records per-category actual, recyclable and non-recyclable weights, optional active recycling center and processing notes.
- One record per `(requestId, categoryId)` (unique compound index); `recyclableWeight + nonRecyclableWeight === actualWeight` is enforced in integer grams.
- Recycling is allowed only on `PAID` requests assigned to the Operator.
- `PATCH /api/operator/requests/:id/complete` requires every requested category to have a valid `PROCESSED` recycling record; then the request becomes `COMPLETED` and the Customer is notified.

### Notifications
- MongoDB notifications (no WebSockets): new request → Admins; approval → Customer + Operator; rejection/schedule/collection/payment/recycling completion → Customer.
- Endpoints: `GET /api/notifications`, `PATCH /api/notifications/:id/read`, `PATCH /api/notifications/read-all`. Recipient identity is always derived from the authenticated user; ownership is enforced.

### AI Waste Management Assistant (Google Gemini)
- `POST /api/ai/chat` on the Express backend using the official `@google/genai` SDK (`GEMINI_MODEL`, default `gemini-3.5-flash-lite`).
- Injects the live active category catalog into the system instruction; accepts multi-turn conversation messages; strict Zod validation, message length limits, per-IP rate limiting, timeout handling and upstream error mapping.
- Refuses to invent requests, payments, records, operators or statistics; no private account/payment data is sent to Gemini.

### Cloudinary uploads
- Authenticated `POST /api/uploads` (`multipart/form-data`) for `CATEGORY_IMAGE`, `PROFILE_IMAGE`, `WASTE_IMAGE`, `COLLECTION_PROOF`.
- Folders: `loopwise/categories`, `loopwise/profiles`, `loopwise/waste`, `loopwise/collection-proofs`.
- Magic-byte content detection, declared MIME + extension match, allowed type and size limits (`MAX_UPLOAD_SIZE_MB`, `ALLOWED_IMAGE_TYPES`).
- Ownership/purpose registry (`UploadAsset`); category and profile writes claim the uploaded asset atomically, so arbitrary or already-used URLs cannot be attached. Old assets are cleaned up from Cloudinary and the registry on replacement/deletion where applicable.

### Analytics (real MongoDB aggregations)
- Role-scoped dashboards and analytics: `/api/admin/dashboard`, `/api/admin/analytics`, `/api/operator/dashboard`, `/api/operator/analytics`, `/api/customer/dashboard`, `/api/customer/analytics`.
- Metrics: total collected waste by category, recyclable vs non-recyclable waste, monthly waste collection, monthly revenue, area-wise collection, recycling-center performance, request status distribution.
- Only actual recorded weights count as collected; only `PROCESSED` recycling records count as recycled/non-recycled; only verified `PAID` payments count as revenue. Grouping uses the configured `ANALYTICS_TIMEZONE` (`Asia/Dhaka` by default).

### Health & observability
- `GET /` returns safe service metadata.
- `GET /health` and `GET /api/health` ping MongoDB and return `200` (`status`, `database`, `environment`, `timestamp`, `uptimeSeconds`) or `503` when the database is unreachable. No secrets, URIs or keys are exposed.
- Structured logs include request IDs; sensitive headers/fields are redacted.

---

## Tech stack

| Area | Technology |
| --- | --- |
| Runtime / language | Node.js ≥ 20.19, TypeScript (strict, ESM) |
| Web framework | Express 5 |
| Database | MongoDB (replica set) + Mongoose |
| Authentication | Better Auth (MongoDB adapter + JWT plugin via JWKS), `jose` |
| Validation | Zod |
| Payments | SSLCommerz (session API v4 + validator API) — no Stripe |
| Images | Cloudinary |
| AI | Google Gemini via `@google/genai` |
| Logging / security | Pino, Helmet, CORS, express-rate-limit |
| Testing | Vitest, Supertest, `mongodb-memory-server` (replica set) |

---

## Project structure

```text
src/
  app.ts                    Express app wiring (security, parsing, routes, errors)
  server.ts                 Startup: DB connect, indexes, listen
  config/                   Env schema, database, logger
  auth/                     Better Auth config, JWT/JWKS verification, auth middleware, user repository
  common/
    constants/              Roles, statuses, limits, upload folders
    errors/                 AppError helpers
    middleware/             Validation, auth guards, rate limiters, request logger, error/404 handlers
    utils/                  Money, dates, Mongo helpers, response envelope, image type detection
    validators/             Shared Zod validators
  modules/
    users/                  Customer/Admin/Operator profile & operator management
    categories/             Waste categories (public + admin)
    areas/                  Service areas (public + admin)
    requests/               Collection requests, workflow transitions, admin/operator/customer services
    recycling/              Recycling records & completion
    recycling-centers/      Minimal seeded/configured active recycling centers
    payments/               SSLCommerz session, callbacks/IPN, verification, settlement, history
    notifications/          Notification service & routes
    uploads/                Cloudinary client, upload validation, UploadAsset registry
    ai/                     Gemini assistant client, prompt/instruction builder, chat route
    analytics/              Admin/Operator/Customer dashboards & aggregation pipelines
  routes/                   API router aggregation, root metadata, health handler
  types/                    Shared TypeScript types
scripts/                    Admin bootstrap + idempotent seed scripts
tests/                      Integration test suites (Vitest + Supertest)
docs/                       Architecture, API contract, data model, security, env, test plan, deployment, traceability, audits
```

---

## API overview

- Base path: all business endpoints are under `/api`.
- **Success envelope:** `{ "success": true, "message": "...", "data": { ... } }`
- **Error envelope:** `{ "success": false, "message": "...", "code": "ERROR_CODE", "errors": [] }`
- **Full contract:** [`docs/API_CONTRACT.md`](docs/API_CONTRACT.md) — 62 endpoints with methods, guards, request/response schemas, error cases, ownership rules and pagination format.

| Area | Representative endpoints |
| --- | --- |
| Public | `GET /`, `GET /health`, `GET /api/health`, `GET /api/categories`, `GET /api/categories/:id`, `GET /api/areas` |
| Auth | `/api/auth/*` (Better Auth), `GET /api/auth/me`, `GET /api/auth/token`, `GET /api/auth/jwks` |
| Customer | `/api/customer/profile`, `/api/customer/requests`, `/api/customer/requests/:id`, `/api/customer/requests/:id/cancel`, `/api/customer/dashboard`, `/api/customer/analytics`, `/api/customer/payments`, `/api/customer/payments/:id` |
| Operator | `/api/operator/dashboard`, `/api/operator/analytics`, `/api/operator/requests`, `/api/operator/requests/:id`, `/api/operator/requests/:id/schedule`, `/api/operator/requests/:id/collection`, `/api/operator/requests/:id/recycling`, `/api/operator/requests/:id/complete`, `/api/operator/recycling` |
| Admin | `/api/admin/dashboard`, `/api/admin/analytics`, `/api/admin/categories*`, `/api/admin/areas*`, `/api/admin/operators*`, `/api/admin/requests*`, `/api/admin/requests/:id/{approve,reject,reassign}` |
| Shared | `/api/uploads`, `/api/notifications*`, `/api/ai/chat`, `/api/recycling-centers` |
| Payments | `POST /api/payments/:requestId/session`, `POST /api/payments/sslcommerz/{success,fail,cancel,ipn}` |

### Authentication flow (summary)
1. Frontend signs in through Better Auth (`/api/auth/sign-in/email` or Google OAuth) and holds the session cookie on the same origin.
2. Frontend calls `GET /api/auth/token` (session-authenticated) to obtain a short-lived JWT.
3. Frontend sends `Authorization: Bearer <jwt>` on API requests.
4. Express verifies the JWT via JWKS (`BETTER_AUTH_JWKS_URL`), checks `iss`/`aud`/`exp`, then loads the current user from MongoDB and enforces role, active status, password-change gate and ownership.

---

## Quick start (local)

**Prerequisites:** Node.js ≥ 20.19, npm, and a **MongoDB replica set** (MongoDB Atlas or a local replica set — transactions will not work on a standalone `mongod`).

```bash
git clone <repository-url>
cd waste-resycle-server
npm ci
cp .env.example .env      # fill in real values (never commit .env)
npm run dev               # http://localhost:5000
```

> On Windows PowerShell, if `npm` is blocked by execution policy, use `npm.cmd` (for example `npm.cmd run dev`).

Verify the server:

```bash
curl http://localhost:5000/health
```

Minimum variables needed to boot: `FRONTEND_URL`, `BACKEND_URL`, `MONGODB_URI`, `MONGODB_DB_NAME`, `BETTER_AUTH_SECRET` (≥ 32 chars) and `BETTER_AUTH_URL`. Optional provider keys enable uploads (Cloudinary), AI (Gemini), payments (SSLCommerz) and Google login.

---

## Environment variables

Copy `.env.example` to `.env` and fill in real values. Full reference: [`docs/ENVIRONMENT.md`](docs/ENVIRONMENT.md).

### Required to boot

| Variable | Notes |
| --- | --- |
| `NODE_ENV` | `development`, `test` or `production` |
| `PORT` | API port (default `5000`) |
| `FRONTEND_URL` | Public frontend URL; CORS allowlist, Better Auth trusted origins, payment result redirects |
| `BACKEND_URL` | Public base URL of this API; builds SSLCommerz callback/IPN URLs |
| `MONGODB_URI` | MongoDB **replica set** connection string |
| `MONGODB_DB_NAME` | Database name (e.g. `loopwise`) |
| `BETTER_AUTH_SECRET` | Strong random secret, ≥ 32 chars (`node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`) |
| `BETTER_AUTH_URL` | Base URL where Better Auth is mounted (same origin as the API) |

### Auth / JWT

| Variable | Notes |
| --- | --- |
| `BETTER_AUTH_JWT_ISSUER` | Expected JWT `iss` (defaults to `BETTER_AUTH_URL`) |
| `BETTER_AUTH_JWT_AUDIENCE` | Expected JWT `aud` (defaults to `BETTER_AUTH_URL`) |
| `BETTER_AUTH_JWKS_URL` | JWKS endpoint (defaults to `${BETTER_AUTH_URL}/api/auth/jwks`); must be reachable from the API process |
| `BETTER_AUTH_JWT_EXPIRATION` | JWT lifetime — **must include a unit**, e.g. `15m`, `1h`, `900s` (default `15m`). A value like `15` makes token signing fail with `Invalid time string format`. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Optional Google OAuth. Authorized redirect URI: `${BETTER_AUTH_URL}/api/auth/callback/google` |

### Bootstrap-only (CLI, never read by the web server)

| Variable | Notes |
| --- | --- |
| `BOOTSTRAP_ADMIN_NAME` | Admin display name (2–100 chars) |
| `BOOTSTRAP_ADMIN_EMAIL` | Admin email |
| `BOOTSTRAP_ADMIN_PASSWORD` | Initial password (8–128 chars, at least one letter and one number). If unset, the script prompts with hidden input. Remove after bootstrapping. |

### Feature integrations (optional; endpoint returns `503` until configured)

| Feature | Variables | Defaults / notes |
| --- | --- | --- |
| Cloudinary uploads | `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | `MAX_UPLOAD_SIZE_MB=5` (1–20), `ALLOWED_IMAGE_TYPES=image/jpeg,image/png,image/webp` |
| Gemini AI | `GEMINI_API_KEY` | `GEMINI_MODEL=gemini-3.5-flash-lite`, `GEMINI_TIMEOUT_MS=20000`, `AI_RATE_LIMIT_MAX=15` per IP/min |
| SSLCommerz | `SSLCOMMERZ_STORE_ID`, `SSLCOMMERZ_STORE_PASSWORD` | `SSLCOMMERZ_IS_LIVE=false` (sandbox; only `true` with live credentials), `SSLCOMMERZ_CURRENCY=BDT`, `PAYMENT_SESSION_TTL_MINUTES=30` |

### Operational / tuning

| Variable | Default | Notes |
| --- | --- | --- |
| `CORS_ADDITIONAL_ORIGINS` | empty | Comma-separated extra allowed origins |
| `TRUST_PROXY` | `0` | Number of proxy hops to trust (use `1` behind Render/Nginx) |
| `REQUEST_NUMBER_PREFIX` | `LW` | Prefix for generated request numbers |
| `ANALYTICS_TIMEZONE` | `Asia/Dhaka` | Timezone for analytics grouping and date-only validation |
| `MAX_ADVANCE_BOOKING_DAYS` | `60` | How far ahead Customers can book a pickup |
| `LOG_LEVEL` | `info` | `fatal`/`error`/`warn`/`info`/`debug`/`trace`/`silent` |
| `RATE_LIMIT_MAX` | `600` | Global API requests per IP per 15 minutes |
| `AUTH_RATE_LIMIT_MAX` | `60` | Auth requests per IP per 15 minutes |
| `PAYMENT_RATE_LIMIT_MAX` | `30` | Payment session attempts per IP per 15 minutes |

Never commit `.env` or real credentials. `.env.example` contains placeholders only.

---

## Database setup, seed & Admin bootstrap

### 1. Database
1. Create a MongoDB Atlas cluster (or a local `mongod --replSet`) and a least-privilege database user; allow the server IP.
2. Set `MONGODB_URI` and `MONGODB_DB_NAME` in `.env`.
3. On startup the app ensures Better Auth indexes and all business model indexes (including payment uniqueness constraints) **before listening**; startup fails fast if an index cannot be created. On managed environments without index privileges, pre-create them with an admin DB user.

### 2. Seed demo data (optional, idempotent)

```bash
npm run seed:demo              # 5 demo categories, 5 areas, 3 demo recycling centers
npm run seed:demo -- --refresh # refresh existing demo records to seed values
npm run seed:centers           # only the 3 demo recycling centers
```

Seeded recycling centers are sample data flagged `isDemoData: true` and are not presented as verified business partners.

> Note: demo-seeded category images use placeholder URLs (`placehold.co`) with dummy `seed/categories/...` public IDs. To use real images, upload files through the Admin UI or `POST /api/uploads` (`purpose=CATEGORY_IMAGE`) and assign the returned `imageUrl` + `imagePublicId` to the category.

### 3. Bootstrap the first Admin (one-time CLI only)

There is **no HTTP endpoint** to create an Admin. Run the script exactly once:

```bash
# Option A: set BOOTSTRAP_ADMIN_NAME / BOOTSTRAP_ADMIN_EMAIL (and optionally BOOTSTRAP_ADMIN_PASSWORD) in the environment or .env
npm run bootstrap:admin

# Option B: interactive — prompts for the password with hidden input
export BOOTSTRAP_ADMIN_NAME="LOOPWISE Administrator"
export BOOTSTRAP_ADMIN_EMAIL="admin@yourdomain.com"
npm run bootstrap:admin
```

The script refuses to run if any Admin already exists or the email is already registered, creates the account through Better Auth, sets `role=ADMIN`, `isActive=true`, `emailVerified=true`, removes created sessions, rolls back on failure, and never logs the password. Remove `BOOTSTRAP_ADMIN_PASSWORD` from `.env` after the run.

### 4. Create Operators
- Sign in as Admin in the frontend and open **Admin → Operators** (`/admin/operators`), or call `POST /api/admin/operators` with the Admin Bearer JWT and `{ name, email, phone, temporaryPassword }`.
- The new account is `role=OPERATOR`, `isActive=true`, `mustChangePassword=true`. The temporary password is never returned by the API — communicate it out-of-band.
- On first login the Operator is redirected to `/operator/profile?changePassword=1`; business APIs return `403 PASSWORD_CHANGE_REQUIRED` until the password is changed.

---

## Payment setup & sandbox testing

1. Keep `SSLCOMMERZ_IS_LIVE=false` and set real **sandbox** `SSLCOMMERZ_STORE_ID` and `SSLCOMMERZ_STORE_PASSWORD` in `.env`.
2. Set `BACKEND_URL` to a **public HTTPS** URL that SSLCommerz can reach. For local testing use a temporary tunnel:

   ```bash
   cloudflared tunnel --url http://localhost:5000
   # then set BACKEND_URL=https://<random>.trycloudflare.com and restart the backend
   ```

   Callback URLs become `${BACKEND_URL}/api/payments/sslcommerz/{success,fail,cancel,ipn}`. `FRONTEND_URL` can stay `http://localhost:3000` for local browser redirects.
3. Create a Customer request, have an Admin approve/assign, have the Operator schedule and record collection → status `AWAITING_PAYMENT` with `finalFee`. Only then does the Customer see **Pay securely** on the request detail page.
4. Pay on the SSLCommerz sandbox page. The gateway calls the backend callbacks/IPN; the backend verifies server-side and redirects the browser to `${FRONTEND_URL}/payment/{success,failed,cancelled}`.
5. Replay/tamper checks and the full manual checklist are in [`docs/TEST_PLAN.md`](docs/TEST_PLAN.md) §5.1.

Payment routes are never mocked in production; automated tests stub the SSLCommerz client and never call the real gateway.

---

## Testing & quality gates

```bash
npm run typecheck   # tsc --noEmit
npm run lint        # ESLint
npm test            # Vitest integration suite (starts a temporary MongoDB replica set)
npm run build       # production build to dist/
```

- Tests never read `.env` and never use real provider credentials; external clients are stubbed (`tests/setup-env.ts`).
- Current suite: **7 test files / 61 integration tests** covering auth/RBAC, customer workflow, admin, operator/recycling, payments, uploads/AI/notifications and analytics.
- Latest recorded gate run (2026-12-20): typecheck, lint, 61/61 tests and production build all passed. See [`docs/FINAL_BACKEND_AUDIT.md`](docs/FINAL_BACKEND_AUDIT.md) §2 for details and [`docs/TEST_PLAN.md`](docs/TEST_PLAN.md) for per-file coverage and manual sandbox checklists.
- On Windows, if `mongodb-memory-server` needs a system binary or VC++ runtime, set `MONGOMS_SYSTEM_BINARY` or `MONGOMS_VERSION` (see `docs/TEST_PLAN.md`).

---

## Deployment

### Backend (Render / any Node host)
- Build command: `npm ci && npm run build`
- Start command: `npm start` (`node dist/server.js`)
- Health check path: `/health`
- Set environment variables on the host (at minimum the required-to-boot values above, with production HTTPS URLs for `FRONTEND_URL`, `BACKEND_URL` and `BETTER_AUTH_URL`).
- Recommended production settings:
  - `NODE_ENV=production`
  - `TRUST_PROXY=1` behind Render/Nginx so rate limits use real client IPs
  - `BACKEND_URL=https://<backend-host>`, `FRONTEND_URL=https://<frontend-host>`
  - `BETTER_AUTH_URL=https://<backend-host>`, `BETTER_AUTH_JWKS_URL=https://<backend-host>/api/auth/jwks`
  - `BETTER_AUTH_JWT_EXPIRATION=15m` (must include a time unit)
  - `SSLCOMMERZ_IS_LIVE=false` until live credentials are ready; then set the IPN URL to `${BACKEND_URL}/api/payments/sslcommerz/ipn` if required by the merchant panel

### Frontend (Vercel / Next.js)
- Set `BACKEND_ORIGIN=https://<backend-host>` on the frontend so its `/api/*` rewrite proxies to the backend. Browser auth cookies stay first-party on the frontend origin.
- Authorized origins/cookies require `FRONTEND_URL` on the backend to match the frontend origin exactly.

### Production checklist
- `.env` populated with real secrets, never committed; `.env.example` untouched (placeholders only).
- MongoDB Atlas replica set with least-privilege user, IP allowlist and backups; indexes verified.
- HTTPS URLs for `FRONTEND_URL`/`BACKEND_URL`; CORS limited to intended origins.
- `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` pass.
- Admin bootstrapped once; `BOOTSTRAP_ADMIN_PASSWORD` removed afterwards.
- Categories, areas and recycling centers configured/seeded.
- External provider sandbox checks completed per [`docs/TEST_PLAN.md`](docs/TEST_PLAN.md) and reflected in [`docs/FINAL_BACKEND_AUDIT.md`](docs/FINAL_BACKEND_AUDIT.md).
- Monitor `/health`; ship Pino JSON logs.

For full deployment steps and troubleshooting, see [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md).

---

## Known issues, limitations & verification status

- **External providers:** SSLCommerz, Cloudinary, Gemini and Google OAuth are implemented and covered by mocked/stubbed automated tests. Live sandbox verification requires real provider credentials/public callback URLs; current per-requirement status is tracked honestly in [`docs/FINAL_BACKEND_AUDIT.md`](docs/FINAL_BACKEND_AUDIT.md) (no external integration is marked PASS without live evidence).
- **MongoDB replica set required:** transactions (request workflow, payment settlement, AI/upload-claim paths that rely on them) fail against a standalone `mongod`.
- **Rate limiting is in-memory per process:** suitable for a single instance; use shared/edge rate limiting for multiple instances and set `TRUST_PROXY` to the real proxy hop count.
- **Local SSLCommerz callbacks** need a public HTTPS `BACKEND_URL` (tunnel) because SSLCommerz servers cannot reach `localhost`.
- **Non-transactional upload claim window:** category create/update and profile update claim an `UploadAsset` then write the business record; failures release the claim best-effort, but a hard process crash between the two can leave an upload marked consumed (the user must re-upload). Request/collection image claims happen inside transactions.
- **Registration `phone` is optional** in the Better Auth schema (format-validated when supplied) so Google OAuth accounts without a phone remain workable; the frontend registration form should still collect it.
- **Zero/negative prices are rejected** (`pricePerKg >= 1` minor unit); line fee rounding is `ceil(weightGrams × pricePerKgMinor / 1000)` and weights are integer grams.
- **Uploads/AI/payment session return `503 SERVICE_UNAVAILABLE`** when their provider keys are absent (graceful degradation).
- **Seeded demo category images are placeholders** (`placehold.co` + dummy `seed/categories/...` public IDs); replace them via Cloudinary upload + category PATCH for real images.
- **JWT expiration format:** `BETTER_AUTH_JWT_EXPIRATION` must include a unit (`15m`, `1h`, `900s`). A plain number string such as `15` causes `Invalid time string format` during token issuance (login fails with 500 on `/api/auth/token` and `/api/auth/get-session`).

---

## Documentation

| Document | Contents |
| --- | --- |
| [`docs/ASSIGNMENT-10.md`](docs/ASSIGNMENT-10.md) | Authoritative assignment specification |
| [`docs/API_CONTRACT.md`](docs/API_CONTRACT.md) | Complete endpoint contract, envelopes, auth flow, payment flow, response shapes |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Architecture, module responsibilities, design decisions |
| [`docs/DATA_MODEL.md`](docs/DATA_MODEL.md) | Collections, fields, types, enums, indexes, references |
| [`docs/WORKFLOW_AND_STATUS.md`](docs/WORKFLOW_AND_STATUS.md) | Status enums, state machine, transitions, notifications, money rules |
| [`docs/SECURITY.md`](docs/SECURITY.md) | Security controls, route protection matrix, threat mitigations |
| [`docs/ENVIRONMENT.md`](docs/ENVIRONMENT.md) | Every environment variable with purpose and default |
| [`docs/TEST_PLAN.md`](docs/TEST_PLAN.md) | Automated suite breakdown and manual sandbox checklists |
| [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) | Install, build, bootstrap, seed, run, production checklist, troubleshooting |
| [`docs/REQUIREMENT_TRACEABILITY.md`](docs/REQUIREMENT_TRACEABILITY.md) | Requirement → implementation → test evidence → status matrix |
| [`docs/FINAL_BACKEND_AUDIT.md`](docs/FINAL_BACKEND_AUDIT.md) | Final audit with PASS/PARTIAL/BLOCKED/FAIL statuses, gates and known issues |
| [`docs/INITIAL_AUDIT.md`](docs/INITIAL_AUDIT.md) | Initial repository audit |

---

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start dev server (`tsx watch src/server.ts`) |
| `npm run build` | Compile TypeScript to `dist/` |
| `npm start` | Run compiled server (`node dist/server.js`) |
| `npm run typecheck` | TypeScript check (`tsc --noEmit`) |
| `npm run lint` | ESLint |
| `npm test` | Vitest integration suite (temporary MongoDB replica set) |
| `npm run bootstrap:admin` | One-time secure Admin creation (CLI) |
| `npm run seed:demo` (`-- --refresh`) | Seed demo categories, areas and recycling centers |
| `npm run seed:centers` | Seed only demo recycling centers |
