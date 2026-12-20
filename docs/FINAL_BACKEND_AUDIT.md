# LOOPWISE Backend — Final Backend Audit & Production Readiness Report

**Audit date:** 2026-12-18  
**Repository:** `C:\Projects\waste-resycle-server`  
**Scope:** Complete backend implementation against `docs/ASSIGNMENT-10.md` (sections 1–24), including route registration, model indexes, workflow transitions, ownership, payment idempotency, aggregation definitions, environment documentation, frontend API contract, requirement traceability and the completion gate.

**Status legend**

| Status | Meaning |
| --- | --- |
| **PASS** | Implemented and verified (automated tests, build/typecheck and/or code/route review as noted). |
| **PARTIAL** | Implemented and covered by mocked/stubbed automated tests or code review, but live external-provider or live-DB verification could not be performed in this environment. The remaining live verification is listed as **BLOCKED** in §4. |
| **BLOCKED** | Requires external credentials/configuration (SSLCommerz sandbox, Cloudinary, Google AI Studio, Google OAuth, MongoDB Atlas) that are not available here. |
| **FAIL** | Not implemented, or a verification/test failed. |

---

## 1. Final Verdict

**The backend is complete for all in-scope requirements, subject to the external live-verification gates in §4. All four completion-gate commands pass with zero errors on a fresh post-audit run. There are no FAIL items.**

**Independent audit update (2026-12-18):** A strict second-pass audit re-read `docs/ASSIGNMENT-10.md`, `docs/API_CONTRACT.md`, every `src/**`, `scripts/**`, `tests/**` and doc artifact against the running code. It confirmed the route, workflow, ownership, payment, analytics and envelope claims, and found two implementation defects that were fixed before the final gate run (details in §2.1):

1. `ensureAuthIndexes()` swallowed index-creation failures (`Promise.allSettled` + warning) despite docs claiming startup fails fast; it now rejects via `Promise.all`, so `src/server.ts` aborts startup on auth-index failure (business `createIndexes()` already rejected).
2. `claimUploadAsset()` was check-then-save and allowed two concurrent claims of the same upload; it now uses an atomic conditional `findOneAndUpdate` on `consumedAt: null`, with best-effort claim release if a non-transactional category/profile write fails. A concurrent-claim regression test was added (`tests/shared.test.ts`), taking the suite from 58 to 59 tests.

No requirement status changed (122 rows: 110 PASS / 12 PARTIAL / 0 FAIL; 6 external verification gates BLOCKED).

**No external integration is marked PASS based on an unexecuted live sandbox test.** Every provider integration (SSLCommerz, Cloudinary, Gemini, Google OAuth) and the live MongoDB Atlas / CLI execution path is classified as **PARTIAL** at requirement level and **BLOCKED** for live verification in §4. Their backend logic is implemented and exercised by mocked/stubbed integration tests.

| Status | Requirement rows | Notes |
| --- | --- | --- |
| **PASS** | 110 | Implemented and verified by automated integration tests, code/route/index review, typecheck and production build. |
| **PARTIAL** | 12 | Implemented + mocked/stubbed tests or code review only; live verification requires external credentials (see §4). IDs: CORE-004, CORE-008, CORE-009, CORE-010, AUTH-004, AUTH-011, PAY-001, PAY-002, PAY-003, PAY-004, AI-001, UP-002. |
| **BLOCKED** | 0 requirement rows / 6 external verification gates | External sandbox/live verification items in §4 cannot run without credentials/public callback URL. |
| **FAIL** | 0 | None remaining after the §2.1 fixes. |

---

## 2. Completion Gate Results (fresh run, 2026-12-20, after root/health endpoint additions)

| Gate | Command | Result | Evidence |
| --- | --- | --- | --- |
| TypeScript | `npm.cmd run typecheck` | **PASS** | `tsc -p tsconfig.json --noEmit` exited 0 with no diagnostics. |
| Lint | `npm.cmd run lint` | **PASS** | `eslint .` exited 0 with 0 errors and 0 warnings. |
| Automated tests | `npm.cmd test` | **PASS** | `Test Files 7 passed (7)`, `Tests 61 passed (61)`, duration 210.55s (started 00:21:18). |
| Production build | `npm.cmd run build` | **PASS** | `tsc -p tsconfig.build.json` exited 0 and emitted `dist/`. |

### Test suite breakdown (7 files, 61 tests, all passed)

| File | Tests | Focus |
| --- | --- | --- |
| `tests/auth-rbac.test.ts` | 13 | Registration role enforcement, duplicate email, JWT/JWKS issuance and verification, inactive accounts, logout, role boundaries, password-change gate, root info and health endpoints (`/`, `/health`, `/api/health`). |
| `tests/customer-workflow.test.ts` | 9 | Public catalog, request creation/pricing/snapshots, validation, own listing, cancellation, profile strictness, customer dashboard. |
| `tests/operator-workflow.test.ts` | 7 | Assignment ownership, schedule, collection/final fee, recycling reconciliation/immutability, completion gating, recycling list, operator dashboard. |
| `tests/payments.test.ts` | 12 | Session ownership/state, idempotency, pending conflicts/expiry, gateway failure, unique constraints, callback validation, replay/concurrency, IPN, fail/cancel, retry, payment listing/detail. |
| `tests/admin.test.ts` | 4 | Category CRUD/rules, area CRUD/rules, operator lifecycle, admin request listing/detail/actions. |
| `tests/shared.test.ts` | 14 | Notifications ownership, uploads validation/cleaning, concurrent upload-claim atomicity, collection-proof rules, AI system prompt/catalog injection/error mapping/rate limit. |
| `tests/analytics.test.ts` | 2 | Role-scoped dashboards/analytics, verified-only revenue, actual-weight collection, PROCESSED-only recycling, monthly timezone grouping, area/center metrics. |

### 2.1 Independent Audit Findings & Resolutions

| Finding | Source evidence | Resolution / verification |
| --- | --- | --- |
| Auth index failures were logged and swallowed, contradicting fail-fast startup claims | `src/auth/auth.ts#ensureAuthIndexes` used `Promise.allSettled` + `logger.warn`; `src/server.ts` awaits it before `createApp()`/`createIndexes()`/`app.listen()` | **Fixed:** `ensureAuthIndexes` now `await Promise.all([...createIndex])`, rejecting on failure; `src/server.ts#main().catch` logs fatal and `process.exit(1)`. Business model `Promise.all(models.createIndexes())` already rejected before listen. Re-ran gates. |
| Same upload could be claimed concurrently by two business writes | `src/modules/uploads/upload-asset.service.ts#claimUploadAsset` did `findOne`, checked `consumedAt`, then `save()` (last-write-wins) | **Fixed:** atomic conditional `findOneAndUpdate({_id, url, consumedAt: null}, {$set:{consumedAt}})`; losers get `422 VALIDATION_ERROR`. Added `releaseUploadAsset(publicId, consumedAt)` best-effort rollback and wired it into `category.service.ts#createCategory`/`updateCategory` and `user.service.ts#updateProfile` catch paths. Added test `shared.test.ts` "allows only one concurrent claim of the same uploaded asset". |
| Operator search doc omitted phone match implemented in code | `docs/API_CONTRACT.md` §10.3 said `search (name/email)`; `src/auth/user.repository.ts#listAuthUsers` matches `name`, `email`, `phone` | **Doc corrected** to `name/email/phone` (superset behavior; no code change). |
| Registration phone is optional in Better Auth schema | `src/auth/auth.ts` `phone: { required: false, validator... }`; `docs/API_CONTRACT.md` documents `phone?` | **Reviewed/documented:** phone is accepted and format-validated when supplied; optional so Google OAuth accounts without a phone can be created. Listed in §8 known issues; frontend should still collect it. |
| Upload claim + category/profile DB write is non-transactional | `category.service.ts`, `user.service.ts` claim then write; request/collection flows already use transactions | **Hardened:** failed writes release the claim; residual process-crash window documented in §8 (upload would need re-upload). |

**Other source assertions verified during the audit:** all 62 documented endpoints are mounted with documented guards and strict schemas; `.env.example` keys and `src/config/env.ts` schema keys match exactly; `src/app.ts` mounts Better Auth before `express.json()` with custom `/api/auth/me` first and health outside the global limiter; payment settlement/idempotency/validator flow in `payment.service.ts` matches `API_CONTRACT.md` §8; analytics scope/filters/zero-fill in `analytics.service.ts` match the contract; test files contain the specific assertions cited in §5 and `REQUIREMENT_TRACEABILITY.md`.

---

## 3. Manual Review Checklist (completion-gate §24)

### 3.1 Route registrations

- All API routes are mounted under `/api` in `src/routes/index.ts`; `GET /` (safe service metadata), `GET /health` (health alias) and `/api/health` are mounted in `src/app.ts`; Better Auth is mounted at `/api/auth/{*splat}` before `express.json()`; custom `GET /api/auth/me` is mounted before Better Auth.
- Endpoint inventory reviewed against `docs/API_CONTRACT.md` — all **62 endpoints** listed in §2 of the contract exist with the documented method, path, guards and body/query validation.
- Mount map verified:

| Prefix | Router(s) | Guard model (inside routers) |
| --- | --- | --- |
| `/api/categories`, `/api/areas` | `publicCategoryRouter`, `publicAreaRouter` | Public; active records only |
| `/api/recycling-centers` | `recyclingCenterRouter` | `authenticate` → `requireActiveUser` → `requirePasswordChanged`; active centers |
| `/api/notifications`, `/api/uploads`, `/api/ai` | shared routers | `authenticate` → `requireActiveUser` → `requirePasswordChanged`; AI adds `aiLimiter`; uploads use multipart validation + `validate` |
| `/api/payments/sslcommerz` | `paymentCallbackRouter` | Public gateway callbacks (rate limited); server-side validation before any state change |
| `/api/payments` | `paymentSessionRouter` | `paymentSessionLimiter` → `authenticate` → `requireActiveUser` → `requirePasswordChanged` → `requireRole('CUSTOMER')` → validation |
| `/api/customer/profile`, `/api/customer/requests`, `/api/customer/payments`, `/api/customer` | customer routers | `authenticate` → `requireActiveUser` → `requirePasswordChanged` → `requireRole('CUSTOMER')`; ownership in services/middleware |
| `/api/operator/requests`, `/api/operator/recycling`, `/api/operator` | operator routers | `authenticate` → `requireActiveUser` → `requirePasswordChanged` → `requireRole('OPERATOR')`; assignment ownership → 404 |
| `/api/admin/*` | admin category/area/operator/request/analytics routers | `authenticate` → `requireActiveUser` → `requireRole('ADMIN')` |

- Generic PATCH never accepts `status`/`paymentStatus`/`role`/fees: every body/query schema is strict Zod (`.strictObject`), so injected privileged fields fail `422 VALIDATION_ERROR`.
- Unknown `/api/*` routes fall through to the standard `404 NOT_FOUND` envelope.

### 3.2 Model indexes

All declared indexes were reviewed in the schemas and are explicitly created before the server starts listening (`src/server.ts`: `ensureAuthIndexes()` + `createIndexes()` for every registered business model before `app.listen`; the test helper mirrors this).

| Collection | Declared indexes / constraints |
| --- | --- |
| `user` (Better Auth) | unique `email` (`user_email_uidx`); role/isActive fields used by service queries |
| `session` (Better Auth) | unique `token` (`session_token_uidx`); `userId` |
| `account` (Better Auth) | `userId` |
| `verification` (Better Auth) | `identifier` |
| `wastecategories` | unique `normalizedName`; `{status, name}` |
| `serviceareas` | unique `{normalizedName, cityOrDistrict}`; `{status, areaName}` |
| `recyclingcenters` | unique `normalizedName`; `{status, name}` |
| `collectionrequests` | unique `requestNumber`; `{customerId, createdAt}`; `{assignedOperatorId, status, createdAt}`; `{status, createdAt}`; `paymentStatus`; `pickup.areaId`; `items.categoryId`; `collectionDate`; `{assignedOperatorId, status}` |
| `payments` | unique `transactionId`; unique `idempotencyKey`; unique partial `gatewaySessionId` (string only); unique partial `{requestId, status}` where `status: 'PAID'` (at most one successful payment per request); unique partial `{requestId}` where `status: 'PENDING'` (at most one live pending attempt per request); `{customerId, createdAt}`; `{requestId, createdAt}` |
| `recyclingrecords` | unique `{requestId, categoryId}`; `operatorId`; `recyclingCenterId`; `processingStatus` |
| `notifications` | `{recipientId, createdAt}`; partial `{recipientId, readAt, createdAt}` where `readAt: null` (`unread_notifications_by_recipient`) |
| `uploadassets` | unique `publicId`; `{ownerId, purpose}`; `requestId` |

### 3.3 Status transitions

Verified that every transition goes through the central `transitionRequest` service (`src/modules/requests/request-transition.service.ts`) using atomic conditional updates (`findOneAndUpdate` matching `_id`, expected current status(es), expected actor/assignment where applicable) and appends a timeline entry in the same operation. Failures return `409 INVALID_TRANSITION` (or `404` for non-owned/assigned resources) and never partially mutate state. Payment/collection finalization that spans collections runs inside MongoDB transactions.

| Action | Actor | From | To | Side effects |
| --- | --- | --- | --- | --- |
| Create request | Customer | — | `REQUESTED` | `paymentStatus=UNPAID`, snapshots, estimated fee, admin notification |
| Approve + assign | Admin | `REQUESTED` | `APPROVED` | Active operator assigned; customer + operator notified |
| Reject | Admin | `REQUESTED`, `APPROVED` | `REJECTED` | `rejectionReason`, customer notified |
| Reassign | Admin | `APPROVED`, `SCHEDULED` | unchanged | active operator validated; timeline note; customer/new/previous operator notified |
| Cancel | Customer / Admin | `REQUESTED`, `APPROVED`, `SCHEDULED` | `CANCELLED` | timeline; customer/admin/assigned operator notified as applicable |
| Schedule pickup | Assigned Operator | `APPROVED` | `SCHEDULED` | confirmed date/slot; customer notified |
| Record collection | Assigned Operator | `SCHEDULED` → `COLLECTED` → `AWAITING_PAYMENT` | `AWAITING_PAYMENT` | actual weights, proof/notes/date, `finalFee` from saved unit prices, `paymentStatus` retained `UNPAID`, customer notified |
| Start payment session | Owner Customer | `AWAITING_PAYMENT` | unchanged | `Payment` PENDING + request `paymentStatus=PENDING` committed before gateway call; gateway init failure marks attempt + request `FAILED` |
| Verified gateway settlement | SSLCommerz callback/IPN after server validation | `AWAITING_PAYMENT` | `PAID` | `Payment` `PENDING/FAILED → PAID`, request `paymentStatus=PAID`, customer notification, all atomic; stale/replayed callbacks idempotent |
| Save recycling records | Assigned Operator | `PAID` | unchanged | upsert records, full reconciliation, PROCESSED immutability |
| Complete | Assigned Operator | `PAID` | `COMPLETED` | requires every requested category recorded, PROCESSED and reconciled; customer notified |

### 3.4 Resource ownership

- Identity always comes from the verified Bearer JWT (`req.user.id`); role is reloaded from the database user record on every request (never from token claims/body/query).
- Customer resources: `customerId` filter / `requireResourceOwnership`; cross-customer request/payment access returns `404` (no existence leak).
- Operator resources: `assignedOperatorId` match in queries plus ownership middleware; unassigned request detail/actions return `404`; mismatched ownership inside atomic transition becomes `404`.
- Notifications are always scoped to `req.user.id`; cross-user notification read returns `404`.
- Upload asset references are verified server-side through `UploadAsset` (owner, purpose, URL/publicId, and request binding for `COLLECTION_PROOF`) — arbitrary external URLs or another user's assets are rejected.
- Admin routes are `ADMIN`-only via `requireRole('ADMIN')`.

### 3.5 Payment idempotency & duplicate prevention

- Session idempotency key from `Idempotency-Key` header or body (`idempotencyKey`); mismatch → `422`; unique DB index on `idempotencyKey`; same owner/request/key with live `PENDING` returns the existing payment/session (`200`, `reused: true`); cross-request/customer or settled reuse conflicts (`409`).
- One live `PENDING` attempt per request enforced by partial unique index; stale pending attempts older than `PAYMENT_SESSION_TTL_MINUTES` are lazily failed before new session creation; remaining live attempt returns `409 PAYMENT_PENDING` with gateway URL.
- One `PAID` payment per request enforced by partial unique index + transaction re-check; duplicate key races handled idempotently.
- Callbacks/IPN never trust browser redirect parameters: success/IPN-with-`val_id` call the SSLCommerz validator API and verify status, `tran_id`, exact amount (converted to minor units), currency, store id and session key before settling.
- Settlement transition is conditional (`PENDING`/`FAILED → PAID` + request `AWAITING_PAYMENT → PAID` + notification inserted in one transaction). Replays/already-settled callbacks are no-ops returning success.
- Fail/cancel handlers only move a `PENDING` attempt to `FAILED`; they never downgrade `PAID` and never mark a request paid. Retry creates a new attempt/key.
- IPN always returns HTTP `200` with `{ success: true, message: "IPN processed", data: { received: true } }`, even for malformed/unknown payloads (logged server-side).

### 3.6 Aggregation / analytics outputs

- **Collected waste:** actual recorded weights only (`items[].actualWeight`) on requests in `AWAITING_PAYMENT`, `PAID`, `COMPLETED`; estimated weights never counted.
- **Recycled vs non-recycled:** only `RecyclingRecord`s with `processingStatus = 'PROCESSED'`.
- **Revenue:** only `Payment`s with `status = 'PAID'`, grouped by `paidAt`; `PENDING`/`FAILED` excluded.
- **Monthly waste collection:** grouped by `collectionDate` in `ANALYTICS_TIMEZONE`; last 12 months zero-filled.
- **Monthly revenue:** grouped by `Payment.paidAt` in `ANALYTICS_TIMEZONE`; last 12 months zero-filled.
- **Area-wise / recycling-center performance:** real joins/lookups; processed records only for center performance.
- **Role scoping:** Admin all; Operator only requests assigned to them (and related payments/recycling); Customer only own requests/payments/recycling. Scope is derived from the authenticated user in every pipeline.
- **Request status distribution:** all 9 statuses zero-filled.
- Dashboards and `/api/{admin,operator,customer}/analytics` share the same scope filters; exact response shapes documented in `docs/API_CONTRACT.md` §10–§11 and verified by `tests/analytics.test.ts`.

### 3.7 Environment, contract, traceability

- `.env.example` contains placeholders only and lists every key read by `src/config/env.ts`; `.gitignore` excludes `.env` and `.env.*` except `.env.example`; no real secrets exist in tracked/source files.
- `docs/ENVIRONMENT.md` documents every key, defaults, validation ranges, derived feature flags and required minimum config.
- `docs/API_CONTRACT.md` documents envelopes, error codes, auth/JWT flow, every endpoint, request/response schemas, ownership, payment redirects, validation strictness and rate limits.
- `docs/DATA_MODEL.md` documents exact fields, types, enums, indexes and references.
- `docs/REQUIREMENT_TRACEABILITY.md` maps every requirement ID to implementation, API, model/field, validation/security, tests and status.
- Invalid environment configuration fails fast at startup with a readable issue list; optional integrations degrade to `503 SERVICE_UNAVAILABLE` only on their own endpoints.

---

## 4. External Integration Verification Gates — BLOCKED

These checks require credentials or public connectivity that were not available in this environment. Backend logic exists and is mock/stub-tested, but **live provider verification has not been executed** and must be completed before claiming any external integration is fully verified.

| Verification gate | Blocking requirement | Missing configuration | Status | Checklist |
| --- | --- | --- | --- | --- |
| SSLCommerz sandbox end-to-end payment (session → sandbox page → callback/IPN → `PAID`), replay/tamper checks | `SSLCOMMERZ_STORE_ID`, `SSLCOMMERZ_STORE_PASSWORD`, `SSLCOMMERZ_IS_LIVE=false`, publicly reachable `BACKEND_URL` (tunnel if local) | **BLOCKED** | `docs/TEST_PLAN.md` §5.1 |
| Cloudinary real upload, folder placement, replacement/deletion cleanup | `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | **BLOCKED** | `docs/TEST_PLAN.md` §5.2 |
| Gemini live assistant replies using injected catalog data, timeout/provider failure against real API | `GEMINI_API_KEY` (and `GEMINI_MODEL`/`GEMINI_TIMEOUT_MS`) | **BLOCKED** | `docs/TEST_PLAN.md` §5.3 |
| Google OAuth live consent/callback and CUSTOMER role enforcement | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, Google Cloud redirect URI `${BETTER_AUTH_URL}/api/auth/callback/google` | **BLOCKED** | `docs/TEST_PLAN.md` §5.4 |
| MongoDB Atlas replica set connection, auth/business index creation, health/degraded behavior against real cluster | `MONGODB_URI` (Atlas replica set) + `MONGODB_DB_NAME`; network/IP allowlist | **BLOCKED** | `docs/TEST_PLAN.md` §5.5 |
| CLI scripts against live DB: one-time `bootstrap:admin` (and refusal on repeat) + `seed:demo` / `seed:centers` idempotency | Atlas `MONGODB_URI` + `BOOTSTRAP_ADMIN_*`; Admin/Operator invite credentials | **BLOCKED** | `docs/TEST_PLAN.md` §5.5, `docs/DEPLOYMENT.md` §4.1–4.2 |

**Exact missing credentials summary:** MongoDB Atlas URI/account (or other replica set), `BETTER_AUTH_SECRET` (generate fresh), SSLCommerz store id/password (sandbox), Cloudinary cloud name/API key/API secret, `GEMINI_API_KEY`, Google OAuth client id/secret, and (for bootstrap) `BOOTSTRAP_ADMIN_EMAIL` / `BOOTSTRAP_ADMIN_NAME` / `BOOTSTRAP_ADMIN_PASSWORD`. No credentials are committed.

---

## 5. Requirement-by-Requirement Results

All IDs correspond to `docs/REQUIREMENT_TRACEABILITY.md`. Where a row is **PARTIAL**, the implementation and mocked tests are complete; only the external live check in §4 is pending.

### 5.1 Non-negotiable platform rules

| ID | Status | Verification / note |
| --- | --- | --- |
| CORE-001 | PASS | Exactly `ADMIN`, `OPERATOR`, `CUSTOMER`; enum enforced in constants, validation and DB; RBAC tests for each role. |
| CORE-002 | PASS | Public signup always creates `CUSTOMER`; privilege fields are `input: false` and rejected/ignored; `user.create.before` forces safe defaults; tested. |
| CORE-003 | PASS | Only `POST /api/admin/operators` (ADMIN guard) creates Operators via Better Auth server-side signup; non-admin gets 403; tested. |
| CORE-004 | PARTIAL | One-time CLI bootstrap implemented with duplicate-Admin/email refusal, hidden password prompt, rollback and no Admin HTTP route (code review/build); live execution against Atlas is blocked (§4). |
| CORE-005 | PASS | Strict profile/operator schemas reject role/email/isActive/password injection; verified in tests. |
| CORE-006 | PASS | Better Auth + MongoDB adapter + JWT plugin; Express verifies EdDSA JWTs through remote JWKS (`jose`) and reloads DB user; tested. |
| CORE-007 | PASS | Express 5 + TypeScript strict ESM + MongoDB/Mongoose; typecheck, build, tests pass. |
| CORE-008 | PARTIAL | SSLCommerz is the only gateway (no Stripe); session/callback logic covered with gateway stubs; sandbox run blocked (§4). |
| CORE-009 | PARTIAL | Gemini integrated via official `@google/genai` SDK; mocked client tests pass; live Gemini call blocked (§4). |
| CORE-010 | PARTIAL | Cloudinary SDK client with mock-tested uploads/cleanup; live Cloudinary blocked (§4). |
| CORE-011 | PASS | No separate Service Management; Admin categories power active-only public catalog; tested. |
| CORE-012 | PASS | Minimal `RecyclingCenter` model + seed scripts; active-only authenticated list, `isDemoData` flag; no CRUD module. |
| CORE-013 | PASS | No batch management, automated transport, external center integration, AI image classification/generation in codebase. |
| CORE-014 | PASS | Dashboards/analytics computed from MongoDB aggregations on real collections; tested for zero-filled and populated datasets. |
| CORE-015 | PASS | Every private router enforces auth + active + role (+ password-changed where applicable) + ownership/assignment; tested. |
| CORE-016 | PASS | Strict Zod validation on bodies, queries, params; 422 envelopes asserted across test files. |
| CORE-017 | PASS | Prices/fees/snapshots/amounts/statuses/ownership derived server-side; client-supplied versions rejected or ignored; tested. |
| CORE-018 | PASS | `.env.example` placeholders only; `.env` git-ignored; env fail-fast validation; health omits secrets; tests use stubs. |

### 5.2 Authentication, JWT, bootstrap & operator provisioning

| ID | Status | Verification / note |
| --- | --- | --- |
| AUTH-001 | PASS | Better Auth email/password registration with name/email/password/phone; tested. |
| AUTH-002 | PASS | Duplicate email rejected; DB unique index; tested. |
| AUTH-003 | PASS | Email/password login via Better Auth; session cookie + token issuance; tested. |
| AUTH-004 | PARTIAL | Google social provider wired when credentials configured; live OAuth not exercised; blocked (§4). |
| AUTH-005 | PASS | Logout invalidates session and subsequent token issuance; tested. |
| AUTH-006 | PASS | `GET /api/auth/me` returns `PublicUser` for active JWT; tested. |
| AUTH-007 | PASS | `GET /api/auth/token` issues EdDSA JWT from session; `GET /api/auth/jwks` exposes keys; tested. |
| AUTH-008 | PASS | `jose` remote JWKS verification checks signature, issuer, audience, expiry, algorithm; malformed/missing/forged tokens rejected 401; tested. |
| AUTH-009 | PASS | `authenticate` loads current DB user; deactivated sign-in blocked by session hook; existing JWT gets `403 ACCOUNT_INACTIVE`; tested. |
| AUTH-010 | PASS | Central `authenticate`, `requireRole`, `requireActiveUser`, `requireResourceOwnership`, `requirePasswordChanged` in `src/auth/middleware.ts`; route review. |
| AUTH-011 | PARTIAL | Bootstrap script enforces one-time Admin creation, secret-free logging, rollback; code review/build only, live DB run blocked (§4). |
| AUTH-012 | PASS | Admin Operator creation uses Better Auth `signUpEmail`, then sets `role=OPERATOR`, `mustChangePassword=true`, removes sessions, rollback on failure; tested. |
| AUTH-013 | PASS | Operators with `mustChangePassword` get `403 FORBIDDEN` (`PASSWORD_CHANGE_REQUIRED`) on business APIs until change-password; tested. |
| AUTH-014 | PASS | Deactivated Operator sessions removed; sign-in and existing JWTs blocked; tested. |
| AUTH-015 | PASS | Cross-role 403 and cross-owner/assignment 404 verified in auth/customer/operator/admin tests. |

### 5.3 Database design

| ID | Status | Verification / note |
| --- | --- | --- |
| DB-001 | PASS | Better Auth owns identity collections; business records reference Better Auth user IDs; no parallel auth store. |
| DB-002 | PASS | `WasteCategory` full fields/rules; snapshots preserved; duplicate conflict; used deletion blocked; tested. |
| DB-003 | PASS | `ServiceArea` fields + unique `(normalizedName, cityOrDistrict)`; used deletion blocked; tested. |
| DB-004 | PASS | `CollectionRequest` fields/snapshots/timeline/money-in-minor-units/weights-in-grams; unique request number; tested. |
| DB-005 | PASS | `Payment` fields, unique `transactionId`/`idempotencyKey`, partial unique `gatewaySessionId`, one `PAID`/one `PENDING` per request; tested. |
| DB-006 | PASS | `RecyclingRecord` unique per request/category; integer reconciliation enforced in schema and service; tested. |
| DB-007 | PASS | Minimal `RecyclingCenter` collection with active-only list and demo flag; tested/seed reviewed. |
| DB-008 | PASS | `Notification` fields + recipient/time and unread partial indexes; always scoped to authenticated user; tested. |
| DB-009 | PASS | Internal `UploadAsset` registry verifies image ownership/purpose before any business reference; tested. |

### 5.4 Status constants & workflow

| ID | Status | Verification / note |
| --- | --- | --- |
| WF-001 | PASS | Exact enums for request/payment/processing statuses used in constants, Mongoose, Zod. |
| WF-002 | PASS | Request `status` and `paymentStatus` are separate fields; never mixed in logic or responses. |
| WF-003 | PASS | Normal path `REQUESTED→APPROVED→SCHEDULED→COLLECTED→AWAITING_PAYMENT→PAID→COMPLETED` plus `REJECTED`/`CANCELLED`; E2E tests pass. |
| WF-004 | PASS | Central `transitionRequest` with conditional atomic update, required-field/actor/ownership checks and timeline push; tests pass. |
| WF-005 | PASS | No generic status PATCH; strict action endpoints only; injected status fields rejected 422. |
| WF-006 | PASS | Customer/Admin cancellation only in `REQUESTED`/`APPROVED`/`SCHEDULED`; post-collection cancel rejected; tested. |

### 5.5 Customer APIs

| ID | Status | Verification / note |
| --- | --- | --- |
| CUS-001 | PASS | `GET /api/customer/dashboard` returns own totals, 9-status overview zero-filled, recent 5 requests; pending = `REQUESTED,APPROVED,SCHEDULED`; tested. |
| CUS-002 | PASS | `POST /api/customer/requests` validates active categories/area, weights, date window, slots; computes prices/fees server-side; snapshots; unique request number; notifies admins; tested. |
| CUS-003 | PASS | `GET /api/customer/requests` own only, search request number, status filter, sort, pagination; tested. |
| CUS-004 | PASS | `GET /api/customer/requests/:id` owner-only detail incl. timeline/recycling/rejection; cross-customer 404; tested. |
| CUS-005 | PASS | `PATCH /api/customer/requests/:id/cancel` allowed statuses, atomic transition, timeline, notifications; tested. |
| CUS-006 | PASS | Customer payment list/detail own only with request number, transaction, amount, method, status/date, details; cross-owner 404; tested. |
| CUS-007 | PASS | `GET/PATCH /api/customer/profile` updates name/phone/image only with upload claim validation and old-image cleanup; tested. |

### 5.6 Operator APIs

| ID | Status | Verification / note |
| --- | --- | --- |
| OPS-001 | PASS | Operator dashboard fields + collection statistics/category distribution assigned-only; tested. |
| OPS-002 | PASS | Assigned request listing with search request number/address/customer, status filter, date sort, pagination; tested. |
| OPS-003 | PASS | Request detail only assigned Operator; unassigned 404; tested. |
| OPS-004 | PASS | Schedule pickup from `APPROVED` only, future date, active assignment, timeline + customer notification; tested. |
| OPS-005 | PASS | Collection validates exact requested category set, integer actual weights, date/proof/notes; transitions `SCHEDULED→COLLECTED→AWAITING_PAYMENT`; keeps `UNPAID`; tested. |
| OPS-006 | PASS | Final fee `Σ ceil(actualWeight × savedUnitPrice / 1000)` from snapshots, never current/client price; rounding tested. |
| OPS-007 | PASS | `GET /api/operator/recycling` lists assigned `PAID` requests with processing progress; tested. |
| OPS-008 | PASS | Recycling endpoint upserts per-category records, validates active center, exact weight reconciliation, duplicates rejected, PROCESSED immutable, all-or-nothing; tested. |
| OPS-009 | PASS | Complete requires `PAID` + all categories recorded/PROCESSED/reconciled; sets `COMPLETED` and notifies customer; tested. |

### 5.7 Admin APIs

| ID | Status | Verification / note |
| --- | --- | --- |
| ADM-001 | PASS | Admin dashboard totals + 5 charts computed live from aggregation pipelines; no hardcoded stats; tested. |
| ADM-002 | PASS | Category CRUD with verified image upload claim, unique name, required image, integer price ≥1, used-delete 409, pagination/filter/sort; detail usage counts; tested. |
| ADM-003 | PASS | Operator CRUD via Better Auth, temp-password flag, stats/recent requests detail, update/deactivate clears sessions, unused-only delete; tested. |
| ADM-004 | PASS | Area CRUD, per-city uniqueness, active/inactive, used-delete 409, detail usage counts; tested. |
| ADM-005 | PASS | Admin request listing search request number/customer name, status/payment filters, sort, pagination; detail includes `payments[]`; tested. |
| ADM-006 | PASS | Approve + assign requires active Operator and `REQUESTED`; sets `APPROVED`; notifies customer + operator; tested. |
| ADM-007 | PASS | Reject requires reason (`REQUESTED`/`APPROVED`), saves `rejectionReason`, notifies customer; tested. |
| ADM-008 | PASS | Reassign only `APPROVED`/`SCHEDULED`, active Operator, conditional update, timeline, notifications; tested. |
| ADM-009 | PASS | Request deletion blocked when collection/payment/recycling records exist; allowed clean cases deleted; tested. |
| ADM-010 | PASS | Admin cancel pre-collection statuses, timeline + notifications; tested. |

### 5.8 SSLCommerz payments

| ID | Status | Verification / note |
| --- | --- | --- |
| PAY-001 | PARTIAL | Session endpoint ownership/state/finalFee checks, stored amount/currency, gateway init outside transaction, failure → attempt/request FAILED + 502; mock-sandbox tests pass; real sandbox blocked (§4). |
| PAY-002 | PARTIAL | Idempotency key semantics + partial unique indexes + transactional re-check prevent duplicate sessions/settlements; mocked concurrency tests pass; live gateway replay blocked (§4). |
| PAY-003 | PARTIAL | Success/IPN server-side validator API checks status/tran_id/amount/currency/store/session; forged/mismatch/outage tests pass with stubs; live callback blocked (§4). |
| PAY-004 | PARTIAL | Fail/cancel only fail `PENDING`; verified settlement marks Payment + Request `PAID` + notification atomically; retries supported; mocked tests pass; sandbox blocked (§4). |
| PAY-005 | PASS | IPN controller always responds HTTP 200 `{ received: true }`; tested incl. malformed/unknown payloads. |
| PAY-006 | PASS | Success/fail/cancel redirect 302 to `${FRONTEND_URL}/payment/{success,failed,cancelled}?requestId=&transactionId=&reason=`; tested. |
| PAY-007 | PASS | Exact callback flow and sandbox testing instructions documented in API contract, environment, test plan; `SSLCOMMERZ_IS_LIVE=false` default. |

### 5.9 Gemini AI assistant

| ID | Status | Verification / note |
| --- | --- | --- |
| AI-001 | PARTIAL | `POST /api/ai/chat` auth/role/password-change gate, strict validation, Gemini client via official SDK; mocked client tests pass; live Gemini blocked (§4). |
| AI-002 | PASS | Exact spec system instruction preserved; active categories/areas injected from MongoDB; no user/request/payment data passed or queried; tested (injected instruction asserted). |
| AI-003 | PASS | 1–20 messages, trimmed 1–1500 chars, ≤12000 total, last role `user`; rate limit 429; timeout 504; provider/empty 502; unconfigured 503; reply sanitized/capped 8000; tested. |
| AI-004 | PASS | Prompt-injection resistance/responsible guidance encoded in server-controlled system instruction; user content only sent as conversation; code review + mocked assertion. |

### 5.10 Cloudinary uploads

| ID | Status | Verification / note |
| --- | --- | --- |
| UP-001 | PASS | Purposes `CATEGORY_IMAGE`, `PROFILE_IMAGE`, `WASTE_IMAGE`, `COLLECTION_PROOF` with purpose-specific Cloudinary folders; auth + strict multipart fields; folder mapping tested/reviewed. |
| UP-002 | PARTIAL | Magic-byte detection, declared MIME/extension match, allowed types, size limit 413, Cloudinary upload + DB-failure destroy; mocked tests pass; live Cloudinary blocked (§4). |
| UP-003 | PASS | `COLLECTION_PROOF` restricted to assigned Operator in `APPROVED`/`SCHEDULED` for that request; wrong role/request/status rejected (422/404/409); tested. |

### 5.11 Notifications

| ID | Status | Verification / note |
| --- | --- | --- |
| NOTIF-001 | PASS | Creation, approval, rejection, cancellation, reassignment, scheduling, collection, payment completion, recycling completion notifications sent to correct recipients; verified across workflow tests. |
| NOTIF-002 | PASS | List with pagination/unread/type filter, mark-one-read idempotent, mark-all-read; tested. |
| NOTIF-003 | PASS | Recipient always derived from token/workflow; no client recipient fields; cross-user read returns 404; tested. |

### 5.12 Analytics & aggregations

| ID | Status | Verification / note |
| --- | --- | --- |
| ANALYTICS-001 | PASS | Collected waste counts only actual weights on `AWAITING_PAYMENT/PAID/COMPLETED`; tested. |
| ANALYTICS-002 | PASS | Recycled/non-recycled totals only from PROCESSED records; tested. |
| ANALYTICS-003 | PASS | Monthly collection by `collectionDate` in `ANALYTICS_TIMEZONE`, zero-filled 12 months; tested. |
| ANALYTICS-004 | PASS | Monthly revenue only `PAID` payments grouped by `paidAt`, zero-filled 12 months; tested. |
| ANALYTICS-005 | PASS | Area-wise collection aggregation via area lookup; tested. |
| ANALYTICS-006 | PASS | Recycling-center performance aggregation (PROCESSED only, demo flag); tested. |
| ANALYTICS-007 | PASS | Request status distribution all 9 statuses zero-filled; tested. |
| ANALYTICS-008 | PASS | Scope isolation verified across two operators and two customers; role endpoints `/api/{admin,operator,customer}/analytics`; tested. |
| ANALYTICS-009 | PASS | Exact dashboard response shapes per role; tested incl. empty datasets. |

### 5.13 Validation, security, search & pagination

| ID | Status | Verification / note |
| --- | --- | --- |
| SECURITY-001 | PASS | Zod schemas for every body/query/param, strict objects, whitelisted sorts, max limit 100; validation tests pass. |
| SECURITY-002 | PASS | Helmet, CORS allowlist from config, global/auth/payment/upload/AI rate limiters; reviewed + AI limiter test. |
| SECURITY-003 | PASS | Standard success/error envelopes; Zod → 422, duplicates → 409, conflicts → 409, 500 generic; asserted across suite. |
| SECURITY-004 | PASS | No mass assignment; regex-escaped search; validated ObjectIds; no raw user Mongo operators. |
| SECURITY-005 | PASS | Pino redaction of auth/cookie/password/secret headers/keys; production error responses omit stack traces; health omits secrets. |
| SECURITY-006 | PASS | Timeline audit entries for workflow transitions; payment/auth/AI events logged without sensitive payloads; tests assert timeline. |
| SECURITY-007 | PASS | Search/filter/sort/pagination conventions and consistent `meta` verified on list endpoints. |
| SECURITY-008 | PASS | Central ownership middleware and uniform 404 for cross-owner/cross-assignment access; tests pass. |

### 5.14 Logging, observability & health

| ID | Status | Verification / note |
| --- | --- | --- |
| OBS-001 | PASS | Central error middleware maps Zod/AppError/Mongoose/duplicate/multer/JSON errors safely. |
| OBS-002 | PASS | Pino structured logs + request IDs (incoming `X-Request-Id` propagated, response header set); headers redacted. |
| OBS-003 | PASS | `GET /` returns safe service metadata; `GET /health` and `GET /api/health` ping DB, return 200/503 with status/environment/timestamp/database and no secrets; tested. |
| OBS-004 | PASS | Mongo connection event monitoring + payment lifecycle/auth/AI event logs without secrets. |

### 5.15 Testing, environment, docs & deployment deliverables

| ID | Status | Verification / note |
| --- | --- | --- |
| TST-001 | PASS | Vitest + Supertest integration suite: 7 files / 61 tests passed (2026-12-20 run §2). |
| TST-002 | PASS | In-memory MongoDB replica set, deterministic test env, stubbed external clients, no production credentials. |
| TST-003 | PASS | Manual sandbox checklists written in `docs/TEST_PLAN.md` §5 (execution of live checklist listed BLOCKED in §4). |
| ENV-001 | PASS | `.env.example` placeholders cover every env key; `.gitignore` excludes real env files; `docs/ENVIRONMENT.md` complete. |
| DOC-001 | PASS | Traceability, architecture, data model, API contract, security, workflow/status, environment, test plan, deployment and this audit all exist. |
| DOC-002 | PASS | `docs/API_CONTRACT.md` complete endpoint contract matching routes/validation/serializers. |
| DOC-003 | PASS | `docs/DATA_MODEL.md` exact fields, types, enums, indexes, references. |
| UI-001 | PASS | Frontend integration contract covers auth/JWT flow, envelopes, pagination, errors, payment redirect flow. |
| DEP-001 | PASS | `docs/DEPLOYMENT.md` + `README.md` cover install, env, Atlas replica set, build, bootstrap, seeds, run, reverse proxy, SSLCommerz/Cloudinary/Gemini/Google setup and troubleshooting. |
| GATE-001 | PASS | Typecheck, lint, tests (61/61) and production build all pass (§2). |

---

## 6. Completed Features

- Full Better Auth authentication (email/password, Google OAuth wiring, sessions, logout), JWT issuance via Better Auth JWT plugin and Express-side remote JWKS verification, DB reload and active-account enforcement.
- Exactly three roles with public signup always `CUSTOMER`; Admin-only Operator provisioning with forced password change; one-time Admin bootstrap CLI; no Admin creation HTTP route.
- Complete data model: `WasteCategory`, `ServiceArea`, `CollectionRequest`, `Payment`, `RecyclingRecord`, `RecyclingCenter`, `Notification`, `UploadAsset` + Better Auth collections; schema validation, indexes and money/weight integer rules.
- Central atomic transition service with timeline, conditional updates, MongoDB transactions for multi-collection operations.
- Customer APIs: profile, dashboard, analytics, requests create/list/detail/cancel, payments list/detail, payment session creation.
- Operator APIs: assigned requests list/detail, dashboard, analytics, schedule, collection + final fee, recycling recording, completion, recycling work queue.
- Admin APIs: dashboard, analytics, categories CRUD, areas CRUD, operators CRUD, requests list/detail/approve/reject/reassign/cancel/delete.
- SSLCommerz-only payments: session creation with idempotency and TTL, server-side validator check on callbacks/IPN, atomic idempotent settlement, partial unique indexes, retry, safe failure/cancel handlers, IPN always-200, frontend redirects.
- Gemini AI assistant with fixed system instruction + live active catalog injection, strict validation, timeout/error handling, rate limiting and reply sanitization.
- Cloudinary uploads with magic-byte content detection, MIME/extension matching, size/type limits, purpose folders, ownership claims, collection-proof restrictions and rollback cleanup.
- In-app notifications for every required workflow event, own-only list/read/read-all.
- MongoDB aggregation analytics (admin/operator/customer scoped) and dashboards with zero-filled last 12 months in configured timezone.
- Security/observability: Helmet, CORS allowlist, layered rate limiters, Zod strict schemas, Pino logging with redaction, request IDs, centralized error handling, health check, graceful shutdown, fail-fast env validation and startup index creation.
- Full documentation set, `.env.example`, seed scripts and automated integration test suite.

## 7. Incomplete Features

- **None within backend scope.** The only incomplete items are live external verification steps in §4 (SSLCommerz sandbox E2E, Cloudinary live operations, Gemini live calls, Google OAuth login, Atlas/live CLI verification), which are blocked by missing credentials/configuration, not missing implementation.

## 8. Known Issues, Assumptions & Limitations

1. **External providers are mock-tested only** — no claim of live SSLCommerz/Cloudinary/Gemini/Google OAuth verification until §4 checks are run with real credentials.
2. **CLI scripts (`bootstrap:admin`, `seed:demo`, `seed:centers`) were typechecked/built and code-reviewed, not executed against a live database** in this environment (no Atlas credentials). Run them once during deployment.
3. **MongoDB replica set required** — transactions fail against a standalone `mongod`. Use Atlas or a replica-set deployment.
4. **Rate limiting is in-memory per process** — appropriate for a single instance; for multiple instances configure shared/edge rate limiting. Ensure `TRUST_PROXY` matches the real proxy hop count so limits key on client IPs.
5. **Google login disabled when `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` are empty**; email/password and JWT flows work without it.
6. **Uploads/AI/payment session return `503 SERVICE_UNAVAILABLE` when their provider keys are absent** by design (graceful degradation).
7. **Windows test environment:** the MongoDB 4.4.29 memory-server binary may need VC++ runtime DLLs (`vcruntime140.dll`, `vcruntime140_1.dll`, `msvcp140.dll`) next to `mongod.exe` or `MONGOMS_SYSTEM_BINARY`/newer `MONGOMS_VERSION`; documented in `docs/TEST_PLAN.md`.
8. **No git repository is initialized** in this workspace; `.gitignore` is prepared. Initialize git and verify `.env` is never committed.
9. **Local payment callback testing** requires a publicly reachable `BACKEND_URL` (tunnel) so SSLCommerz can reach `/api/payments/sslcommerz/*`.
10. **Zero/negative prices rejected** (`pricePerKg >= 1` minor unit) so every line fee and payable `finalFee` is a positive integer; rounding is `ceil(weightGrams × pricePerKgMinor / 1000)` per line.
11. **Registration `phone` is optional in the Better Auth schema** (`required: false`, format-validated when supplied) even though the frontend registration form should collect it; optional keeps Google OAuth accounts without a phone workable. `POST /api/auth/sign-up/email` accepts `{ name, email, password, phone? }` per `docs/API_CONTRACT.md` §6.
12. **Non-transactional upload claim window:** category create/update and profile update claim the `UploadAsset` then write the business record. Code catches write failures and calls `releaseUploadAsset` (best-effort), but a hard process crash between claim and write/rollback can leave the upload marked consumed without a referencing record; the user would need to upload again. Request/collection image claims happen inside MongoDB transactions and are not affected.

---

## 9. Required Environment Variables

Copy `.env.example` → `.env` and fill real values. Complete reference: `docs/ENVIRONMENT.md`.

**Required to boot**

| Key | Rule |
| --- | --- |
| `FRONTEND_URL` | Valid URL (CORS allowlist, Better Auth trusted origins, payment result redirects) |
| `BACKEND_URL` | Valid public URL of this API (SSLCommerz callback/IPN URLs) |
| `MONGODB_URI` | Non-empty connection string to a **replica set** |
| `MONGODB_DB_NAME` | Recommended (e.g. `loopwise`) |
| `BETTER_AUTH_SECRET` | ≥ 32 characters; generate with `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` |
| `BETTER_AUTH_URL` | Valid URL where Better Auth is mounted (e.g. `http://localhost:5000` or public backend URL) |

**Feature-enabling (optional; endpoint returns 503 until complete)**

| Feature | Keys |
| --- | --- |
| Uploads (all three needed) | `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` (+ `MAX_UPLOAD_SIZE_MB`, `ALLOWED_IMAGE_TYPES`) |
| AI assistant | `GEMINI_API_KEY` (+ `GEMINI_MODEL`, `GEMINI_TIMEOUT_MS`, `AI_RATE_LIMIT_MAX`) |
| Payments (both needed) | `SSLCOMMERZ_STORE_ID`, `SSLCOMMERZ_STORE_PASSWORD` (+ `SSLCOMMERZ_IS_LIVE=false`, `SSLCOMMERZ_CURRENCY=BDT`, `PAYMENT_SESSION_TTL_MINUTES=30`) |
| Google OAuth (both needed) | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` |

**Other operational keys with defaults:** `NODE_ENV`, `PORT`, `CORS_ADDITIONAL_ORIGINS`, `TRUST_PROXY`, `BETTER_AUTH_JWT_ISSUER`, `BETTER_AUTH_JWT_AUDIENCE`, `BETTER_AUTH_JWKS_URL`, `BETTER_AUTH_JWT_EXPIRATION`, `REQUEST_NUMBER_PREFIX`, `ANALYTICS_TIMEZONE`, `MAX_ADVANCE_BOOKING_DAYS`, `LOG_LEVEL`, `RATE_LIMIT_MAX`, `AUTH_RATE_LIMIT_MAX`, `PAYMENT_RATE_LIMIT_MAX`.

**Bootstrap-only (CLI, not used by the web server):** `BOOTSTRAP_ADMIN_NAME`, `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD` (or hidden prompt). Remove the password after bootstrap.

---

## 10. Database Setup, Seeds & Admin Bootstrap

1. Create a MongoDB Atlas cluster (or local `mongod --replSet`) and a least-privilege DB user; whitelist the server IP.
2. Set `MONGODB_URI` (and `MONGODB_DB_NAME`) in `.env`.
3. On server start, Better Auth indexes and all business-model indexes (including payment uniqueness constraints) are ensured before listening; startup fails fast if an index cannot be created. Verify indexes once on a managed/release environment; pre-create them with an admin DB user if the app user cannot create indexes.
4. Seed demo data (optional; idempotent):
   ```powershell
   npm.cmd run seed:demo              # 5 categories, 5 areas, 3 demo recycling centers
   npm.cmd run seed:demo -- --refresh # overwrites existing demo records with seed values
   npm.cmd run seed:centers           # only demo recycling centers
   ```
   Seeded recycling centers are sample data flagged `isDemoData: true`, not verified partners.
5. Bootstrap the first Admin (one-time CLI; no HTTP endpoint exists):
   ```powershell
   $env:BOOTSTRAP_ADMIN_NAME = "LOOPWISE Administrator"
   $env:BOOTSTRAP_ADMIN_EMAIL = "admin@yourdomain.com"
   # Optionally set $env:BOOTSTRAP_ADMIN_PASSWORD (8-128 chars, letter + number); otherwise hidden prompt appears.
   npm.cmd run bootstrap:admin
   ```
   Refuses if any ADMIN or that email already exists; creates via Better Auth then sets `role=ADMIN`, `isActive=true`, `emailVerified=true`; deletes sessions; rolls back on failure; logs no password. Remove bootstrap env vars afterwards.

## 11. Local Development, Tests & Deployment Commands

```powershell
# Install (use npm.cmd in Windows PowerShell if npm.ps1 is blocked)
npm.cmd ci

# Configure
Copy-Item .env.example .env    # fill real values; never commit .env

# Local dev server (http://localhost:5000)
npm.cmd run dev

# Completion gate / CI
npm.cmd run typecheck
npm.cmd run lint
npm.cmd test
npm.cmd run build

# Run production build
npm.cmd start

# Health check / service info
Invoke-RestMethod http://localhost:5000/
Invoke-RestMethod http://localhost:5000/health
Invoke-RestMethod http://localhost:5000/api/health
```

**Deployment outline:** set production env vars (`NODE_ENV=production`, HTTPS `FRONTEND_URL`/`BACKEND_URL`, fresh `BETTER_AUTH_SECRET`, Atlas replica-set `MONGODB_URI`, `TRUST_PROXY`, provider keys, `SSLCOMMERZ_IS_LIVE=false` until sandbox verified), deploy the build, run bootstrap/seed once, configure provider callbacks (`${BACKEND_URL}/api/payments/sslcommerz/*`, Google redirect URI `${BETTER_AUTH_URL}/api/auth/callback/google`), monitor `/api/health`, and complete the manual sandbox checklist in `docs/TEST_PLAN.md` §5. Full instructions: `docs/DEPLOYMENT.md`.

## 12. Key Artifact Locations

| Artifact | Location |
| --- | --- |
| API contract (frontend integration) | `docs/API_CONTRACT.md` |
| Data model (fields, types, enums, indexes) | `docs/DATA_MODEL.md` |
| Requirement traceability matrix | `docs/REQUIREMENT_TRACEABILITY.md` |
| Architecture & design decisions | `docs/ARCHITECTURE.md` |
| Workflow, status constants & money rules | `docs/WORKFLOW_AND_STATUS.md` |
| Security controls & route matrix | `docs/SECURITY.md` |
| Environment variables reference | `docs/ENVIRONMENT.md` |
| Test plan & manual sandbox checklists | `docs/TEST_PLAN.md` |
| Deployment / operations runbook | `docs/DEPLOYMENT.md` |
| Initial repository audit | `docs/INITIAL_AUDIT.md` |
| Assignment specification (source) | `docs/ASSIGNMENT-10.md` |
| Env template (placeholders only) | `.env.example` |
| Quick-start readme | `README.md` |
