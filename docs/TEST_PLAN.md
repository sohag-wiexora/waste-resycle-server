# LOOPWISE Backend — Test Plan & Verification

> Automated integration suite (Vitest + Supertest + `mongodb-memory-server` replica set) plus manual sandbox checklists for the external providers that cannot be exercised without real credentials.

## 1. How to run

```powershell
# All tests (starts a temporary single-node MongoDB replica set)
npm.cmd test

# Single file / watch
npx.cmd vitest run tests/payments.test.ts
npm.cmd run test:watch

# Completion gate
npm.cmd run typecheck
npm.cmd run lint
npm.cmd test
npm.cmd run build
```

- Test runner config: `vitest.config.ts` — Node environment, `globalSetup: tests/global-setup.ts`, `setupFiles: tests/setup-env.ts`, sequential files (`fileParallelism: false`, `maxWorkers: 1`), 30s test timeout / 180s hook timeout.
- No real credentials are required. Tests do not read `.env`; all env vars are set deterministically in `tests/setup-env.ts`.
- **MongoDB binary**: `tests/global-setup.ts` runs `MongoMemoryReplSet` (single node, WiredTiger — transactions require a replica set). Resolution order: 1) `MONGOMS_SYSTEM_BINARY` env var; 2) pre-extracted binary in `~/.cache/mongodb-binaries/mongodb-<version>/…/bin/mongod.exe` (`MONGOMS_VERSION`, default `4.4.29`); 3) automatic download by `mongodb-memory-server`.
  - On Windows, MongoDB 4.4.29 may require the Visual C++ runtime DLLs (`vcruntime140.dll`, `vcruntime140_1.dll`, `msvcp140.dll`) to exist next to the extracted binary (or install the Microsoft Visual C++ Redistributable). Alternatively set `MONGOMS_VERSION` to a newer version (e.g. `7.0.x`) and let `mongodb-memory-server` download it.

## 2. Test architecture

- `tests/global-setup.ts` starts one memory replica set for the whole run, writes its URI to `%TEMP%/loopwise-vitest-mongo-uri.txt`.
- `tests/setup-env.ts` reads that URI and populates `process.env` before any `src/` import: `NODE_ENV=test`, `PORT=4599`, `MONGODB_DB_NAME=loopwise_test`, `AI_RATE_LIMIT_MAX=3`, `MAX_UPLOAD_SIZE_MB=1`, `ANALYTICS_TIMEZONE=Asia/Dhaka`, `PAYMENT_SESSION_TTL_MINUTES=30`, `BETTER_AUTH_*` pointing to `http://127.0.0.1:4599`, dummy provider credentials, high global/auth/payment rate limits, `LOG_LEVEL=silent`.
- Each test file uses `startTestServer()` / `stopTestServer()` (real HTTP server at `http://127.0.0.1:4599`, real Express app, real Better Auth + JWKS over HTTP) and `clearDatabase()` between tests.
- `clearDatabase()` wipes every non-system collection and resets the cached JWKS (`resetJwksCache`), because Better Auth keys are regenerated after a wipe. It does **not** reset rate-limit counters (in-memory). AI tests call `await resetAiRateLimiter()` in `beforeEach`/between AI calls because `AI_RATE_LIMIT_MAX=3`.
- `tests/helpers/app.ts` provides:
  - `signUpPublic`, `loginUser`, `createUser(role)` (signup through public Better Auth, then test-only role update in DB), `createAdmin`, `createOperator`, `createCustomer`
  - `seedCategory`, `seedArea`, `seedRecyclingCenter`
  - API workflow helpers: `createRequestViaApi`, `approveRequestViaApi`, `scheduleViaApi`, `collectViaApi`, `recycleViaApi`, etc.
  - `TINY_PNG` buffer for upload tests
- External clients are exported as mutable objects and stubbed with `vi.spyOn` / direct assignment:
  - `cloudinaryClient.uploadImage`, `cloudinaryClient.destroy` — default destroy is a no-op so cleanup never touches the network; uploads are stubbed to return deterministic `{ url, publicId }`.
  - `sslcommerzClient.initSession`, `sslcommerzClient.validateTransaction` — stubbed per test to simulate success, mismatch, outage, etc.
  - `geminiClient.generateReply` — stubbed to return text/reject/timeout; assertions check injected system instruction.
  - Google OAuth is not exercised (no browser/OAuth provider); it is disabled in the test env (`GOOGLE_CLIENT_ID=''`).

## 3. Suite inventory (7 files, 61 tests)

| File | Tests | What it verifies |
| --- | --- | --- |
| `tests/auth-rbac.test.ts` | 13 | Public signup always CUSTOMER + privilege-field rejection; duplicate email 409/422; JWT issuance via `/api/auth/token` + `/api/auth/jwks`; malformed/missing/forged token 401; `/api/auth/me`; logout invalidates session/token issuance; deactivated account cannot sign in and existing valid JWT gets `403 ACCOUNT_INACTIVE`; role boundaries for customer/operator/admin routes (403/401); operator temporary-password gate blocks business APIs until `/api/auth/change-password`; root info and health endpoints (`/`, `/health`, `/api/health`) without secret leakage |
| `tests/customer-workflow.test.ts` | 9 | Public catalog active-only; multi-category request creation with server-side pricing, snapshots, unique request number, admin notification; fractional fee rounding up; rejection of inactive/invalid categories/areas, invalid weights, invalid/out-of-window dates, privileged fields, duplicate categories; request listing with search/status/sort/pagination, own-only; cancellation rules/pre-collection statuses + notifications; profile read/update strictness (no role/email/isActive/password changes); customer dashboard definitions |
| `tests/operator-workflow.test.ts` | 7 | Approval + assignment; operator only sees/accesses assigned requests (list/detail/actions return 404 for unassigned, 403 for other roles); schedule pickup (date validation, APPROVED only, notification); collection (exact category set, actual weights, saved snapshot pricing, final fee, transitions SCHEDULED→COLLECTED→AWAITING_PAYMENT, keeps UNPAID, notifications, rejects before schedule/after collection); recycling only after verified payment (PAID only), exact weight reconciliation, duplicate/invalid category/center rejection, PROCESSED immutability, all-or-nothing; complete only when every category PROCESSED & reconciled; operator recycling list; dashboard |
| `tests/payments.test.ts` | 12 | Session creation (ownership 404, non-AWAITING transitions 409, missing finalFee, not-configured 503); amount/currency always from server; idempotency key reuse semantics (200 reused vs 409 conflicts, header/body mismatch); pending attempt conflict (`PAYMENT_PENDING`) and stale expiry; gateway init failure → FAILED + 502 + retry allowed; unique indexes/one PAID and one PENDING per request; success callback path: server-side validation via validator API, forged/mismatched amount/currency/transaction/store/session rejected, missing val_id, validator outage keeps PENDING, valid settlement marks Payment+Request PAID + notification + timeline; replay idempotency and concurrency; IPN always 200 JSON and settles when valid; fail/cancel callbacks only fail pending attempts and redirect to frontend; retry after failure; customer payment list/detail ownership & filters |
| `tests/admin.test.ts` | 4 | Admin category CRUD (upload claim, duplicate conflict, detail usageCount/isUsed, used cannot delete, inactive hidden publicly); area CRUD (per-city uniqueness, usage, used cannot delete); operator lifecycle (create via Better Auth with mustChangePassword, detail stats/recent, update/deactivate deletes sessions and blocks login, delete only unused); admin request listing (search by customer name/request number, filters) + detail with payments, approve/reject/reassign/cancel/delete rules & notifications |
| `tests/shared.test.ts` | 14 | Notifications (own-only listing, unreadOnly/type, read idempotency, cross-user 404, read-all); uploads (PNG upload success shape; rejected spoofed content/extension/MIME mismatch; size limit 413; unknown fields 422; concurrent claim of one upload asset allows exactly one winner; COLLECTION_PROOF role/ownership/status rules; upload asset DB-failure cleanup via Cloudinary destroy); AI chat (validation rules; system instruction includes authoritative active categories/areas only; reply sanitization; not-configured 503; provider 502; empty reply 502; timeout 504; rate limit 429 at 3/60s) |
| `tests/analytics.test.ts` | 2 | Role-scoped aggregations: admin/operator/customer totals/status distribution; collected weights only on collected-status requests using actual weights; recycled/non-recycled only PROCESSED records; monthly series zero-filled last 12 months in timezone; revenue only verified PAID payments grouped by paidAt; area-wise & recycling-center performance; dashboards exact shapes; guards (role + 403 for password change); empty-dataset shapes |

## 4. Requirement coverage summary

Every requirement in `docs/ASSIGNMENT-10.md` maps to tests via the `Test evidence` column of `docs/REQUIREMENT_TRACEABILITY.md`. Highlights:

- AuthN/AuthZ/RBAC, JWT/JWKS verification, deactivation, temp-password gate, ownership hiding (404).
- Server-derived money/weights (no client price/amount/status accepted; strict schemas reject extras).
- Atomic workflows & transition rules (`transitionRequest` conditional updates, timelines, notifications).
- Idempotent payment settlement, unique-index race protection, gateway validation, IPN always 200.
- Recycling reconciliation + immutability + completion gating.
- Uploads: magic-byte validation, size limit, strict fields, ownership claims, cleanup.
- Analytics: verified-only revenue, actual-weight-only collection, PROCESSED-only recycling, role scoping, zero-filled timezone-aware months.
- Standard envelopes + pagination + validation error paths.

## 5. Manual sandbox / external integration verification (BLOCKED without credentials)

These checks require real provider credentials and publicly reachable endpoints. They were **not executed** in this environment; the code paths are covered by mocked/stubbed automated tests. Mark statuses honestly in `docs/FINAL_BACKEND_AUDIT.md` until each is run.

### 5.1 SSLCommerz Sandbox

Pre-req: sandbox store (`SSLCOMMERZ_IS_LIVE=false`, `SSLCOMMERZ_STORE_ID`, `SSLCOMMERZ_STORE_PASSWORD`), public `BACKEND_URL` (tunnel if local).

1. Create customer → create request → Admin approve/assign → Operator schedule → Operator collect → request status `AWAITING_PAYMENT` with `finalFee`.
2. `POST /api/payments/:requestId/session` as owner → expect `201` with `gatewayPageUrl`; open the URL.
3. Pay with SSLCommerz sandbox test card → gateway posts to `/api/payments/sslcommerz/success` and IPN to `/api/payments/sslcommerz/ipn`.
4. Expected: browser lands on `${FRONTEND_URL}/payment/success?requestId=…&transactionId=…`; server logs show validation; `Payment.status='PAID'`, `Request.status='PAID'`, `paymentStatus='PAID'`, `PAID` notification created, timeline entry `actorRole:'SYSTEM'`; admin request detail lists the payment.
5. Replay the same callback/IPN manually → no duplicate payment/notification (idempotent); IPN returns `200 { received: true }`.
6. Cancel within the gateway → `/payment/cancelled`; after returning, create a new session (new idempotency key) and verify retry works.
7. Tamper test: POST `/success` with a wrong `val_id`/amount → redirect to `/payment/failed` and attempt `FAILED`, request still `AWAITING_PAYMENT`.

### 5.2 Cloudinary

Pre-req: real `CLOUDINARY_*` keys.

1. `POST /api/uploads` with a real PNG, `purpose=CATEGORY_IMAGE` → 201 + secure URL with folder `loopwise/categories/<id>`.
2. Fetch URL to confirm image is served.
3. Create category with returned `imageUrl`+`imagePublicId` → admin detail shows image; replace image via PATCH → old Cloudinary asset destroyed (verify in Cloudinary console) and old DB `UploadAsset` removed.
4. Upload with `purpose=COLLECTION_PROOF` as assigned Operator on APPROVED/SCHEDULED request → usable in collection; as customer → 422; after collection → 409.
5. Send a `.png` file containing text, a `.jpg` containing PNG bytes, and a valid PNG declared as `image/jpeg` → all 422.
6. Delete an unused category → Cloudinary asset destroyed.

### 5.3 Gemini

Pre-req: real `GEMINI_API_KEY` (model `GEMINI_MODEL`).

1. `POST /api/ai/chat` as a customer with a general recycling question → 200 `{ reply, model }`.
2. Ask "which categories and prices do you accept?" → reply uses only active DB categories/prices; deactivate a category and confirm it is no longer mentioned.
3. Ask for another customer's request/payment details → model states it has no access (system instruction blocks fabrication).
4. Temporarily set a wrong key or block network → 502 `AI_PROVIDER_ERROR`; low `GEMINI_TIMEOUT_MS` with slow response → 504 `AI_TIMEOUT`; unset key → 503 `SERVICE_UNAVAILABLE`.

### 5.4 Google OAuth

Pre-req: Google Cloud OAuth client with redirect URI `${BETTER_AUTH_URL}/api/auth/callback/google`; `GOOGLE_CLIENT_ID/SECRET` set.

1. Start `GET /api/auth/sign-in/social` provider `google` → consent → callback creates Better Auth user with `role=CUSTOMER` (verify DB).
2. `GET /api/auth/token` with resulting session cookie → JWT verifies on `/api/auth/me`.
3. Deactivate that user → session creation blocked and existing JWT returns 403 `ACCOUNT_INACTIVE`.

### 5.5 MongoDB Atlas

Pre-req: real Atlas cluster (replica set) + `MONGODB_URI`.

1. Start server (`npm run build && npm start`) → connects, ensures auth indexes, logs connection monitor events.
2. Verify unique/partial indexes created on collections (`payments`, `recyclingrecords`, `notifications`, auth indexes).
3. Run `npm run bootstrap:admin` once; re-run → refusal (admin exists).
4. Run `npm run seed:demo` twice → idempotent; `--refresh` updates demo entries.
5. Stop cluster/network → health returns 503 degraded, no crash.

## 6. Test-writing conventions

- Never talk to real external services — stub the exported client objects.
- Assert envelopes (`success`, `message`, `data` / `success:false`, `message`, `code`, `errors`).
- Clean DB per test with `beforeEach(clearDatabase)`; call `resetAiRateLimiter()` for AI tests; remember upload limiter is 60/15min (don't loop >60 uploads in a single IP/file run).
- Use `npm.cmd` / `npx.cmd` on Windows PowerShell (the `.ps1` shims may be blocked by execution policy).
