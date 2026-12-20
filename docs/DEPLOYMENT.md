# LOOPWISE Backend — Deployment & Operations Runbook

> Target: Node.js ≥ 20.19 (ESM) + MongoDB replica set (Atlas or equivalent) + optional Cloudinary, Gemini, SSLCommerz, Google OAuth.

## 1. Prerequisites

- Node.js ≥ 20.19.0, npm ≥ 10
- A MongoDB **replica set** (MongoDB Atlas or self-hosted `--replSet`); transactions require it
- Optional external accounts: MongoDB Atlas, SSLCommerz (sandbox/live), Cloudinary, Google AI Studio (Gemini), Google Cloud OAuth client

## 2. Install & configure

```powershell
npm.cmd ci
Copy-Item .env.example .env
# Edit .env and fill real values (see docs/ENVIRONMENT.md). Never commit .env.
```

Minimum required keys to boot: `FRONTEND_URL`, `BACKEND_URL`, `MONGODB_URI`, `BETTER_AUTH_SECRET` (≥32 chars), `BETTER_AUTH_URL`. Add provider keys to enable uploads (Cloudinary), AI (Gemini), payments (SSLCommerz), and Google login.

Key production settings:
- `NODE_ENV=production`
- HTTPS `FRONTEND_URL` and `BACKEND_URL` (no trailing slash needed; trailing slashes stripped)
- `BETTER_AUTH_JWKS_URL` default `${BETTER_AUTH_URL}/api/auth/jwks` — must be reachable from the API server itself
- `TRUST_PROXY` = exact proxy hop count (e.g. `1` behind Render/Nginx) so rate limiting keys on client IP
- `SSLCOMMERZ_IS_LIVE=false` for sandbox; `true` only with live credentials
- `ANALYTICS_TIMEZONE=Asia/Dhaka` (or business timezone)

## 3. Build & type/lint checks

```powershell
npm.cmd run typecheck
npm.cmd run lint
npm.cmd test
npm.cmd run build
```

`npm run build` emits ESM JavaScript to `dist/` using `tsconfig.build.json` (`src/` only). Tests run against an embedded MongoDB memory replica set; the completion gate requires all four commands to pass.

## 4. Database preparation

Indexes:
- Mongoose business-model indexes are declared in schemas and are **explicitly ensured before the server starts listening** (`src/server.ts` runs `ensureAuthIndexes()` and `createIndexes()` for every registered model before `app.listen`). Startup fails fast if an index cannot be created (e.g. conflicting duplicate keys), so uniqueness constraints are in place before traffic arrives. The test helper mirrors this behavior.
- Better Auth-owned collections are ensured by `ensureAuthIndexes()` on every start (Better Auth adapter collections: `user`, `session`, `account`, `verification`, `jwks`).
- Verify indexes on `payments` (unique `transactionId`, unique `idempotencyKey`, partial unique `gatewaySessionId`, partial unique `{requestId, status:'PAID'}`, partial unique `{requestId}` where `status:'PENDING'`), `recyclingrecords` (unique `{requestId, categoryId}`), `wastecategories` (`normalizedName`), `serviceareas` (`{normalizedName, cityOrDistrict}`), `collectionrequests` (`requestNumber`), `notifications`, `uploadassets` (`publicId`).
- For a managed deployment where the app user has no index-creation privileges, pre-create the indexes during release/migration with an admin DB user using the same definitions before starting the new version.

### 4.1 One-time Admin bootstrap (CLI only)

There is **no HTTP endpoint** to create an Admin. Run the script exactly once:

```powershell
# Option A: set BOOTSTRAP_ADMIN_NAME/EMAIL (and optionally BOOTSTRAP_ADMIN_PASSWORD) in the environment or .env
npm.cmd run bootstrap:admin

# Option B: interactive — the script prompts for the password with hidden input (min 8 chars, letter+number)
$env:BOOTSTRAP_ADMIN_NAME = "LOOPWISE Administrator"
$env:BOOTSTRAP_ADMIN_EMAIL = "admin@yourdomain.com"
npm.cmd run bootstrap:admin
```

The script:
- refuses to run if **any** `ADMIN` already exists (one-time only);
- refuses if an account with that email already exists;
- creates the account through Better Auth `signUpEmail` (password hashed by Better Auth), then sets `role='ADMIN'`, `isActive=true`, `emailVerified=true`, `mustChangePassword=false`; deletes any created session; rolls back (cascade delete) on failure;
- logs only the admin email, never the password.

Remove `BOOTSTRAP_ADMIN_PASSWORD` from `.env`/environment after the run.

### 4.2 Seed starter data (optional, for demo/dev)

```powershell
npm.cmd run seed:demo              # seeds 5 demo categories (with prices), 5 areas and 3 demo recycling centers; idempotent
npm.cmd run seed:demo -- --refresh # also overwrites existing demo records with the seed values
npm.cmd run seed:centers           # seeds only the 3 demo recycling centers (idempotent)
```

Seeded recycling centers have `isDemoData: true` and are explicitly sample data, not verified partners. You can also create real categories/areas via the Admin API after bootstrap (recommended for production).

## 5. Running

Development:

```powershell
npm.cmd run dev
```

Production:

```powershell
npm.cmd run build
npm.cmd start
```

Startup sequence (`src/server.ts`): validate env (fail fast) → connect MongoDB → `ensureAuthIndexes()` → `createApp()` (loads all model modules) → `createIndexes()` for every registered model → listen on `PORT` → log non-sensitive readiness flags (which integrations are configured) → handle `SIGINT`/`SIGTERM` with graceful HTTP close + DB disconnect (10s force timeout) → exit non-zero on uncaught exception or startup failure. Any auth/business index failure rejects before `app.listen()`.

Health probe: `GET /health` (alias) or `GET /api/health` → 200 with `database: "connected"`; 503 when DB ping fails. Use it for liveness/readiness checks. `GET /` returns safe service metadata only.

## 6. Reverse proxy / platform notes

- Forward `X-Request-Id` if present; the app generates one otherwise and returns it.
- TLS terminates at the proxy/platform; forward `X-Forwarded-For`/`X-Forwarded-Proto` and set `TRUST_PROXY` to the exact hop count.
- Body limits: JSON/urlencoded 1 MB; multipart uploads capped by `MAX_UPLOAD_SIZE_MB` (multer memory storage — files are buffered in memory then streamed to Cloudinary, so keep `MAX_UPLOAD_SIZE_MB` reasonable, default 5).
- Rate limiting is in-memory per process. For multi-instance deployments add shared/edge rate limiting or sticky limiting at the gateway. Single-instance default is fine for small deployments.
- The API must be able to fetch its own JWKS URL (`BETTER_AUTH_JWKS_URL`) over HTTP(S); in split deployments point it at the publicly reachable backend URL.
- `BACKEND_URL` must be publicly reachable by SSLCommerz so browser redirect callbacks and server IPN hit `/api/payments/sslcommerz/success`, `/fail`, `/cancel`, `/ipn`. For local sandbox testing use a tunnel (ngrok/cloudflared) and set `BACKEND_URL` accordingly.

## 7. External provider setup

### SSLCommerz
1. Create a sandbox store in the SSLCommerz merchant panel → copy Store ID and Store Password.
2. Set `SSLCOMMERZ_STORE_ID`, `SSLCOMMERZ_STORE_PASSWORD`, `SSLCOMMERZ_IS_LIVE=false`, `SSLCOMMERZ_CURRENCY=BDT`, `BACKEND_URL=<public https url>`.
3. If the merchant panel requires configuring IPN URL, set it to `${BACKEND_URL}/api/payments/sslcommerz/ipn`.
4. Run the sandbox checklist in `docs/TEST_PLAN.md` §5.1.
5. Go live only after sandbox verification: replace with live credentials and set `SSLCOMMERZ_IS_LIVE=true`.

### Cloudinary
Create a Cloudinary account/cloud → copy Cloud Name, API Key, API Secret into `CLOUDINARY_*`. Uploads use server-side authenticated API with folders `loopwise/{categories,profiles,waste,collection-proofs}`. Without these keys uploads return 503.

### Gemini
Create a Gemini API key in Google AI Studio → `GEMINI_API_KEY`. Uses the official `@google/genai` SDK. Without the key AI chat returns 503. Tune `GEMINI_MODEL`, `GEMINI_TIMEOUT_MS`, `AI_RATE_LIMIT_MAX`.

### Google OAuth
In Google Cloud Console create an OAuth 2.0 Client (Web), add Authorized redirect URI `${BETTER_AUTH_URL}/api/auth/callback/google`, add Authorized JavaScript origins for your frontend. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. Leave empty to disable Google login.

## 8. Production checklist

- [ ] `.env` populated with real secrets, not committed; `.env.example` untouched (placeholders only).
- [ ] `BETTER_AUTH_SECRET` freshly generated (48+ random bytes), unique per environment.
- [ ] MongoDB Atlas replica set with least-privilege DB user and IP access list; backups enabled.
- [ ] Business + auth indexes verified on the production database.
- [ ] `NODE_ENV=production`, `TRUST_PROXY` set correctly, HTTPS URLs for `FRONTEND_URL`/`BACKEND_URL`.
- [ ] CORS: only intended origins (no wildcard).
- [ ] `npm run typecheck`, `lint`, `test`, `build` pass.
- [ ] Admin bootstrapped once; `BOOTSTRAP_ADMIN_PASSWORD` removed afterwards.
- [ ] Categories/areas created (via Admin API/UI) and recycling centers seeded (`npm run seed:centers` or your configured centers).
- [ ] Provider sandbox/live checks per `docs/TEST_PLAN.md` §5 completed and statuses updated in `docs/FINAL_BACKEND_AUDIT.md`.
- [ ] Health endpoint monitored; logs shipped (Pino JSON; secrets redacted).

## 9. Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| Server exits at startup with "Invalid environment configuration" | Missing/invalid key listed in error; compare `.env` with `.env.example` and `docs/ENVIRONMENT.md` (e.g. `BETTER_AUTH_SECRET` < 32 chars, invalid URL/timezone). |
| All protected APIs return 401 | Frontend not sending `Authorization: Bearer <jwt>`; token expired (call `GET /api/auth/token` with session cookie); `BETTER_AUTH_JWT_ISSUER/AUDIENCE` mismatch; JWKS URL unreachable from API server. |
| Login works but `/api/auth/token` fails | Missing/expired Better Auth session cookie on the API origin; CORS/credentials not included; `trustedOrigins` mismatch (`FRONTEND_URL`). |
| `503 SERVICE_UNAVAILABLE` on uploads/AI/payment session | Corresponding provider env keys not set; see startup log flags (`cloudinaryConfigured`, `geminiConfigured`, `sslcommerzConfigured`, `googleOAuthConfigured`). |
| Payment stays `PENDING` after paying | Callback/IPN not reaching `BACKEND_URL` (not public / wrong port / tunnel down); check server logs for `SSLCommerz` entries; IPN will retry, and validator API must be reachable. |
| Operations fail with "Transaction numbers are only allowed on a replica set member or mongos" | `MONGODB_URI` points to a standalone `mongod`; use Atlas or a replica set. |
| Tests fail at global setup (Mongo binary) | Set `MONGOMS_SYSTEM_BINARY` to a `mongod.exe`, or install VC++ runtime for the 4.4.29 binary on Windows, or set `MONGOMS_VERSION=7.0.x` to download a newer binary. |
| 429 `RATE_LIMITED` in normal use | Limits too low for traffic or `TRUST_PROXY` wrong (all users seen as one IP) — tune `RATE_LIMIT_MAX`, `AUTH_RATE_LIMIT_MAX`, `PAYMENT_RATE_LIMIT_MAX`, `AI_RATE_LIMIT_MAX`, `TRUST_PROXY`. |
| "This account has been deactivated" on login | Admin set operator `isActive=false` or DB flag false. Reactivate via `PATCH /api/admin/operators/:id { isActive: true }`. |

## 10. Scripts summary

| Script | Command | Purpose |
| --- | --- | --- |
| Dev server | `npm run dev` | `tsx watch src/server.ts` |
| Build | `npm run build` | `tsc -p tsconfig.build.json` → `dist/` |
| Start | `npm start` | `node dist/server.js` |
| Typecheck | `npm run typecheck` | `tsc -p tsconfig.json --noEmit` |
| Lint | `npm run lint` | ESLint |
| Test | `npm test` | Vitest integration suite |
| Admin bootstrap | `npm run bootstrap:admin` | One-time Admin creation (CLI) |
| Seed demo | `npm run seed:demo` (`-- --refresh`) | Demo categories/areas/centers (idempotent) |
| Seed centers | `npm run seed:centers` | Minimal demo recycling centers (idempotent) |
