# LOOPWISE Backend

Production-ready backend for **LOOPWISE — Smart Waste Collection & Recycling Platform**: Express 5 + TypeScript (ESM) + MongoDB/Mongoose + Better Auth (JWT/JWKS), with SSLCommerz payments, Cloudinary uploads, Google Gemini AI assistant, role-scoped analytics, notifications and a complete collection/recycling workflow.

## Documentation

| Doc | Contents |
| --- | --- |
| [docs/API_CONTRACT.md](docs/API_CONTRACT.md) | Complete endpoint contract, envelopes, auth flow, payment flow, response shapes |
| [docs/DATA_MODEL.md](docs/DATA_MODEL.md) | Collections, fields, types, enums, indexes, references |
| [docs/WORKFLOW_AND_STATUS.md](docs/WORKFLOW_AND_STATUS.md) | Status enums, state machine, transitions, notifications, money rules |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Architecture, module responsibilities, design decisions |
| [docs/SECURITY.md](docs/SECURITY.md) | Security controls, route protection matrix, threat mitigations |
| [docs/ENVIRONMENT.md](docs/ENVIRONMENT.md) | Every environment variable with purpose/default |
| [docs/TEST_PLAN.md](docs/TEST_PLAN.md) | Automated suite, manual sandbox checklists for external providers |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Install, build, bootstrap, seed, run and troubleshoot |
| [docs/REQUIREMENT_TRACEABILITY.md](docs/REQUIREMENT_TRACEABILITY.md) | Requirement → implementation → test evidence → status |
| [docs/FINAL_BACKEND_AUDIT.md](docs/FINAL_BACKEND_AUDIT.md) | Final audit with PASS/PARTIAL/BLOCKED/FAIL statuses + gate results |
| [docs/INITIAL_AUDIT.md](docs/INITIAL_AUDIT.md) | Initial repository audit |
| [docs/ASSIGNMENT-10.md](docs/ASSIGNMENT-10.md) | Original assignment specification |

## Quick start

Prerequisites: Node.js ≥ 20.19, npm, a MongoDB replica set (MongoDB Atlas recommended; local replica set also works).

```powershell
npm.cmd ci
Copy-Item .env.example .env    # fill in real values (never commit .env)
npm.cmd run dev                # http://localhost:5000
```

Minimum `.env` for booting: `FRONTEND_URL`, `BACKEND_URL`, `MONGODB_URI`, `MONGODB_DB_NAME`, `BETTER_AUTH_SECRET` (≥32 chars), `BETTER_AUTH_URL`. Optional provider keys enable uploads (Cloudinary), AI (Gemini), payments (SSLCommerz) and Google login. See `.env.example` / `docs/ENVIRONMENT.md`.

Seed starter demo data (categories, areas, demo recycling centers — idempotent):

```powershell
npm.cmd run seed:demo
```

Bootstrap the first Admin (one-time CLI only; there is no Admin creation endpoint):

```powershell
# Set BOOTSTRAP_ADMIN_NAME, BOOTSTRAP_ADMIN_EMAIL (and optionally BOOTSTRAP_ADMIN_PASSWORD) then:
npm.cmd run bootstrap:admin
```

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start dev server (`tsx watch`) |
| `npm run build` | Compile to `dist/` |
| `npm start` | Run compiled server (`node dist/server.js`) |
| `npm run typecheck` | TypeScript check |
| `npm run lint` | ESLint |
| `npm test` | Vitest integration tests (starts temporary MongoDB replica set) |
| `npm run bootstrap:admin` | One-time secure Admin creation |
| `npm run seed:demo` (`-- --refresh`) | Seed demo categories, areas, recycling centers |
| `npm run seed:centers` | Seed minimal demo recycling centers |

## Roles & workflow summary

- Roles: `ADMIN`, `OPERATOR`, `CUSTOMER`. Public registration always creates a `CUSTOMER`; only Admins create Operators; Admin only via the one-time CLI script.
- Statuses: `REQUESTED → APPROVED → SCHEDULED → COLLECTED → AWAITING_PAYMENT → PAID → COMPLETED`; alternatives `REJECTED`, `CANCELLED`. Request `paymentStatus` is separate: `UNPAID | PENDING | PAID | FAILED`.
- Money is integer minor units (poisha), weights integer grams, all prices/fees/statuses/ownership derived server-side. Line fee = `ceil(weightGrams × pricePerKgMinor / 1000)`.
- Payments use SSLCommerz only; browser redirects are never trusted — settlement happens after server-side validator API verification, idempotently in a transaction.
- External integrations (SSLCommerz sandbox/live, Cloudinary, Gemini, Google OAuth) are implemented and mock-tested; live sandbox verification requires your own credentials (see `docs/TEST_PLAN.md` §5 and `docs/FINAL_BACKEND_AUDIT.md`).

## Health

`GET /` returns safe service metadata; `GET /health` and `GET /api/health` return `200` with `{ status: "ok", database: "connected", … }` (environment, timestamp, uptime) or `503` when the database is unreachable. Never exposes secrets.
