# Initial Repository Audit — LOOPWISE Backend

Date: 2026-12-17 (pre-implementation audit)

## 1. Scope

Audit performed on `C:\Projects\waste-resycle-server` before any file was created.

## 2. Existing Architecture

- The repository directory was **completely empty**: 0 files/folders, no `.git`, no `package.json`, no `src/`, no `docs/`.
- Sibling directory `C:\Projects\waste-resycle-frontend` was also empty.
- No existing backend architecture, modules, routes, models, middleware, services, or API contracts existed.

## 3. Tooling & Environment Findings

| Item | Observation |
|---|---|
| Node.js | `v24.18.0` installed |
| npm | `11.16.0`; `npm.ps1` blocked by PowerShell execution policy → use `npm.cmd` |
| Git | `2.55.0` available (directory was not a git repository) |
| MongoDB | No local `mongod`/`mongosh` binary or MongoDB Windows service detected |
| Docker / pnpm / yarn / bun | Not detected on PATH |
| TypeScript | Not globally installed |
| `docs/ASSIGNMENT-10.md` | **Missing** at audit time |

## 4. Source-of-Requirements Decision

Because `docs/ASSIGNMENT-10.md` was missing and the project owner instructed that the master prompt be treated as the specification, the full master prompt was saved verbatim as `docs/ASSIGNMENT-10.md` at the start of implementation. All requirement IDs in `docs/REQUIREMENT_TRACEABILITY.md` trace back to that document.

## 5. Existing Features

None. This is a greenfield implementation.

## 6. Missing Features (Initial Gap Report — Pre-Implementation)

All requirements were unimplemented at audit time:

- Better Auth + MongoDB adapter + JWT/JWKS integration (email/password, Google OAuth, logout, `/me`)
- Role model (`ADMIN`, `OPERATOR`, `CUSTOMER`) and centralized RBAC/ownership middleware
- Secure one-time Admin bootstrap script
- Admin-only Operator provisioning with temporary password +
  forced password change
- WasteCategory, ServiceArea, RecyclingCenter, CollectionRequest, Payment, RecyclingRecord, Notification, UploadAsset models
- Central workflow transition service with atomic conditional updates and timeline
- Customer APIs (dashboard, requests CRUD-style lifecycle, cancellation, payments, profile)
- Operator APIs (dashboard, assigned requests, schedule, collection, recycling, completion)
- Admin APIs (dashboard, categories, operators, areas, requests lifecycle)
- SSLCommerz payment session + callbacks/IPN + server-side validation + idempotency
- Gemini AI assistant endpoint with category context injection
- Cloudinary upload endpoints with content validation and ownership
- MongoDB aggregation analytics and dashboards
- Zod validation, Helmet, CORS allowlist, rate limiting, structured logging, request IDs, health check, centralized error handling
- Test suite (Vitest + Supertest + mongodb-memory-server replica set)
- Documentation set and `.env.example`

A gap report with per-requirement status is maintained in `docs/REQUIREMENT_TRACEABILITY.md`.

## 7. Broken Features

None (no code existed).

## 8. Security Risks Identified for Greenfield Build

| Risk | Mitigation |
|---|---|
| Client forging role/privileges during registration | Better Auth `additionalFields` with `input: false` for `role`, `isActive`, `mustChangePassword`, `imagePublicId`; public signup always `CUSTOMER` |
| JWT trust without revocation/deactivation | Verify via JWKS (`jose`), then load current user from DB on every request; reject inactive accounts |
| Cross-user data access | Ownership/assignment enforced in service queries and `requireResourceOwnership`; uniform 404 responses |
| Client-calculated fees / price tampering | All money derived from DB price snapshots with integer minor-unit arithmetic |
| Floating point errors in money/weights | Integer minor units (poisha) and integer grams, documented rounding |
| Duplicate payment settlement / webhook replay | Server-side SSLCommerz validation, conditional atomic updates, MongoDB transactions, unique & partial unique indexes, idempotent handlers |
| Forged gateway callbacks | Never trust redirect params; validate transaction with gateway API; verify tran_id/amount/currency/store |
| Unsafe uploads | MIME + extension + magic-byte validation, size limit, authenticated purpose-scoped uploads, `UploadAsset` ownership registry |
| NoSQL operator injection / mass assignment | Zod `.strict()` schemas; raw `req.query`/body never passed to Mongoose; validated objects only |
| Secret leakage | Env-only secrets, Zod-validated env at boot, pino redaction, `.env` git-ignored, `.env.example` placeholders only |
| Prompt injection / private data leakage to Gemini | Server-controlled system instruction + only public active category data injected; no user/account/payment data passed; size limits + rate limiting |
| Deactivated users retaining access | Active flag checked from DB on every authenticated request |

## 9. Required Migrations

No data migrations needed (empty database). Required setup steps:

1. Provision MongoDB replica set (Atlas or local single-node replica set) — required for transactions.
2. Start server / run bootstrap script; Better Auth collections are created automatically on first use; indexes are ensured at startup (`ensureAuthIndexes`).
3. Run `npm run bootstrap:admin` with one-time bootstrap env values.
4. Run `npm run seed:centers` for demo/configuration recycling centers.
5. Optionally run `npm run seed:demo` for clearly labeled demo categories/areas.

## 10. Dependency/Version Considerations

- Runtime: Node 24 LTS-compatible, Express 5.3, Mongoose 9.13, MongoDB driver 7, Better Auth 1.7.30, Zod 4.6, TypeScript 5.9.3 (pinned; typescript-eslint supports `<6.1.0`), Vitest 4, Supertest 7, mongodb-memory-server 12.
- `@google/genai` is the official maintained Gemini SDK (legacy `@google/generative-ai` is deprecated).
- Better Auth JWT plugin defaults: EdDSA/Ed25519 keys, JWKS at `/api/auth/jwks`, `/token` endpoint, default issuer/audience = base URL. Verified against official docs before implementation.
- No dependency conflicts identified at scaffold time.

## 11. Proposed Implementation Phases

1. **Phase 0 — Requirements baseline & docs** (this audit, `ASSIGNMENT-10.md`, traceability gap report)
2. **Phase 1 — Foundation** (scaffold, env, DB, logger, errors, health, security middleware)
3. **Phase 2 — Auth & RBAC** (Better Auth, JWT/JWKS, bootstrap, operator provisioning, password change gate)
4. **Phase 3 — Catalog, areas, centers** (categories, areas, recycling centers + public catalog + uploads integration)
5. **Phase 4 — Request lifecycle** (customer create/list/detail/cancel, admin approve/reject/reassign, operator list/detail/schedule, notifications, workflow engine)
6. **Phase 5 — Collection & recycling** (collection recording, final fee, recycling records, completion)
7. **Phase 6 — Payments** (SSLCommerz client, session creation, callbacks/IPN, validation, idempotency)
8. **Phase 7 — AI, uploads, notifications** (Gemini chat, Cloudinary uploads, notification endpoints)
9. **Phase 8 — Analytics** (admin/operator/customer dashboards + aggregations)
10. **Phase 9 — Quality, docs, final audit** (tests, typecheck, lint, build, docs, completion gate)
