# LOOPWISE Backend — API Contract

> Authoritative HTTP contract for the frontend. Base URL in local development: `http://localhost:5000`.
> Every endpoint is under `/api`. All request/response bodies are JSON unless noted (uploads use `multipart/form-data`).
> This document matches the running Express 5 routes in `src/routes/index.ts` and every module router.

---

## 1. Conventions

### 1.1 Success envelope

```json
{ "success": true, "message": "Human-readable message", "data": { } }
```

### 1.2 Error envelope

```json
{
  "success": false,
  "message": "Human-readable error message",
  "code": "MACHINE_CODE",
  "errors": []
}
```

`errors` is an array of details: for Zod/validation errors each item is `{ "path": "items.0.estimatedWeight", "message": "…", "code": "…" }` (paths may be field-relative or prefixed as shown in workflow examples); for business errors it may contain contextual objects (e.g. `{ "currentStatus": "APPROVED", "requestedStatus": "APPROVED" }` or `{ "reason": "PASSWORD_CHANGE_REQUIRED" }`).

### 1.3 HTTP status & error codes

| HTTP | `code` | When |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | Malformed body/JSON parser error (rare; domain validation uses 422) |
| 401 | `UNAUTHENTICATED` | Missing/malformed/expired/forged/mis-issued Bearer JWT |
| 403 | `FORBIDDEN` | Wrong role, or Operator has not changed temporary password (`errors: [{ "reason": "PASSWORD_CHANGE_REQUIRED" }]`) |
| 403 | `ACCOUNT_INACTIVE` | Valid token/credentials but account is deactivated |
| 404 | `NOT_FOUND` | Missing record **or** resource not owned/assigned (never leaks existence) |
| 409 | `CONFLICT` | Duplicate name/email, used record cannot be deleted, processed recycling record modified, already-paid request, duplicate idempotency reuse |
| 409 | `INVALID_TRANSITION` | Action not allowed from current status |
| 409 | `PAYMENT_PENDING` | A live `PENDING` payment attempt already exists for this request |
| 413 | `UPLOAD_ERROR` | Upload exceeds `MAX_UPLOAD_SIZE_MB` (multer) |
| 413 | `UPLOAD_ERROR` / `VALIDATION_ERROR` | File too large / invalid file fields |
| 422 | `VALIDATION_ERROR` | Zod schema failure, unknown fields, inconsistent business validation |
| 429 | `RATE_LIMITED` | Any rate limiter exceeded |
| 502 | `PAYMENT_GATEWAY_ERROR` | SSLCommerz session initiation failed |
| 502 | `AI_PROVIDER_ERROR` | Gemini failure or empty response |
| 503 | `SERVICE_UNAVAILABLE` | Optional integration not configured (Cloudinary, Gemini, SSLCommerz) or DB unavailable (health) |
| 504 | `AI_TIMEOUT` | Gemini request exceeded `GEMINI_TIMEOUT_MS` |
| 500 | `INTERNAL_ERROR` | Unexpected server error; generic message only (no stack traces) |

Duplicate-key races return `409 CONFLICT`. Cross-customer / cross-operator / other-user resources return the **same 404** as missing records.

### 1.4 Authentication flow (frontend integration)

1. Register via Better Auth: `POST /api/auth/sign-up/email` with `{ name, email, password, phone? }`. Registration **always** creates a `CUSTOMER`; privileged fields are ignored/rejected.
2. Sign in via `POST /api/auth/sign-in/email` `{ email, password }` (sets Better Auth session cookie on the API origin). Or Google OAuth via `GET /api/auth/sign-in/social`, callback `/api/auth/callback/google` (only when `GOOGLE_CLIENT_ID/SECRET` configured).
3. Fetch a short-lived JWT: `GET /api/auth/token` **with the session cookie** → `{ "token": "<jwt>" }` (Better Auth JWT plugin; EdDSA/Ed25519). Alternatively, if the frontend uses its own Better Auth client, use the official `jwtClient` / bearer plugin flow. Token lifetime `BETTER_AUTH_JWT_EXPIRATION` (default `15m`).
4. Call business APIs with `Authorization: Bearer <jwt>`.
5. Refresh by calling `GET /api/auth/token` again while the session cookie is valid (before/after expiry); re-authenticate when the session itself expires.
6. Sign out: `POST /api/auth/sign-out` (session cookie). After sign-out, `GET /api/auth/token` no longer issues tokens.
7. Change password: `POST /api/auth/change-password` (Better Auth; session-authenticated). Operators with `mustChangePassword=true` must do this first; other business APIs return `403 FORBIDDEN` with `errors: [{ reason: "PASSWORD_CHANGE_REQUIRED" }]` until changed.

**CORS**: only configured origins (`FRONTEND_URL` + `CORS_ADDITIONAL_ORIGINS`) are allowed, with credentials. Allowed request headers: `Content-Type`, `Authorization`, `Idempotency-Key`, `X-Request-Id`. Response header `X-Request-Id` is exposed. Send `credentials: 'include'` for auth cookie endpoints.

### 1.5 Role & access matrix

| Role | Access |
| --- | --- |
| Public | `GET /`, `GET /health`, `GET /api/health`, `GET /api/categories*`, `GET /api/areas`, `POST /api/payments/sslcommerz/{success,fail,cancel,ipn}`, Better Auth `/api/auth/*` |
| Any active authenticated user | `GET /api/auth/me`, `GET /api/recycling-centers`, `POST /api/uploads`, notifications, `POST /api/ai/chat` (Operators need password changed first) |
| `CUSTOMER` | `/api/customer/*`, `POST /api/payments/:requestId/session` |
| `OPERATOR` | `/api/operator/*` (assigned requests only; password must be changed) |
| `ADMIN` | `/api/admin/*` |

Role checks always use the **database** user record (never a token claim or body field). If an account is deactivated, every existing JWT stops working immediately with `403 ACCOUNT_INACTIVE`, and deactivated accounts cannot sign in (`403 FORBIDDEN` from Better Auth: `"This account has been deactivated. Please contact support."`).

### 1.6 Pagination, search, filter, sort

List endpoints return `data` as:

```json
{
  "items": [],
  "meta": {
    "page": 1,
    "limit": 10,
    "total": 0,
    "totalPages": 0,
    "hasNextPage": false,
    "hasPreviousPage": false
  }
}
```

Common query fields (strict — unknown query keys return `422 VALIDATION_ERROR`):

- `page` (int ≥1, default 1), `limit` (int 1–100, default 10)
- `search` (string, trimmed, max 100; regex-escaped; matching fields vary per endpoint)
- `sortOrder` (`asc` | `desc`, default `desc`)
- `sortBy` (whitelisted per endpoint)
- `startDate`, `endDate` (`YYYY-MM-DD`, valid calendar dates, `startDate <= endDate`; filters `createdAt` with `[startDate 00:00Z, endDate+1day 00:00Z)`), where supported

### 1.7 Units & dates

- **Money** fields are integer **minor units** (poisha; BDT 1.00 = `100`). Display divides by 100.
- **Weight** fields are integer **grams**. Display divides by 1000.
- **Date-only** fields are `YYYY-MM-DD` strings in requests. Responses serialize stored date-only values as UTC midnight ISO strings (`"2026-12-20T00:00:00.000Z"`).
- **Timestamps** (`createdAt`, `updatedAt`, `paidAt`, `processedAt`, `at`) are ISO-8601 UTC strings.
- `ANALYTICS_TIMEZONE` (default `Asia/Dhaka`) defines "today" for date validations and month grouping.

---

## 2. Endpoint index

| # | Method | Path | Access | Purpose |
| --- | --- | --- | --- | --- |
| — | GET | `/` | Public | Service discovery metadata (safe fields only) |
| — | GET | `/health` | Public | Health/readiness (alias of `/api/health`) |
| 1 | GET | `/api/health` | Public | Health/readiness |
| 2 | * | `/api/auth/*` | Public/session | Better Auth (signup, signin, signout, social, change-password, callback) |
| 3 | GET | `/api/auth/token` | Session cookie | Issue short-lived JWT |
| 4 | GET | `/api/auth/jwks` | Public | JWT public keys |
| 5 | GET | `/api/auth/me` | Any active user | Current user profile |
| 6 | GET | `/api/categories` | Public | Active waste categories (catalog) |
| 7 | GET | `/api/categories/:id` | Public | Active category detail |
| 8 | GET | `/api/areas` | Public | Active service areas |
| 9 | GET | `/api/recycling-centers` | Any active user (pwd changed) | Active recycling centers (demo data) |
| 10 | POST | `/api/uploads` | Any active user (pwd changed) | Upload image to Cloudinary |
| 11 | GET | `/api/notifications` | Any active user (pwd changed) | Own notifications |
| 12 | PATCH | `/api/notifications/:id/read` | Any active user (pwd changed) | Mark one read |
| 13 | PATCH | `/api/notifications/read-all` | Any active user (pwd changed) | Mark all read |
| 14 | POST | `/api/ai/chat` | Any active user (pwd changed) | Gemini waste-management assistant |
| 15 | GET | `/api/customer/profile` | CUSTOMER | Own profile |
| 16 | PATCH | `/api/customer/profile` | CUSTOMER | Update name/phone/image |
| 17 | POST | `/api/customer/requests` | CUSTOMER | Create collection request |
| 18 | GET | `/api/customer/requests` | CUSTOMER | List own requests |
| 19 | GET | `/api/customer/requests/:id` | CUSTOMER (owner) | Own request detail |
| 20 | PATCH | `/api/customer/requests/:id/cancel` | CUSTOMER (owner) | Cancel own pre-collection request |
| 21 | GET | `/api/customer/payments` | CUSTOMER | List own payments |
| 22 | GET | `/api/customer/payments/:id` | CUSTOMER (owner) | Own payment detail |
| 23 | GET | `/api/customer/dashboard` | CUSTOMER | Customer dashboard |
| 24 | GET | `/api/customer/analytics` | CUSTOMER | Customer analytics |
| 25 | POST | `/api/payments/:requestId/session` | CUSTOMER (owner) | Create SSLCommerz payment session |
| 26 | POST | `/api/payments/sslcommerz/success` | Public (gateway) | Gateway success redirect → verify → redirect |
| 27 | POST | `/api/payments/sslcommerz/fail` | Public (gateway) | Gateway fail redirect → redirect |
| 28 | POST | `/api/payments/sslcommerz/cancel` | Public (gateway) | Gateway cancel redirect → redirect |
| 29 | POST | `/api/payments/sslcommerz/ipn` | Public (gateway) | Instant Payment Notification (always 200) |
| 30 | GET | `/api/operator/requests` | OPERATOR | Assigned requests list |
| 31 | GET | `/api/operator/requests/:id` | OPERATOR (assigned) | Assigned request detail |
| 32 | PATCH | `/api/operator/requests/:id/schedule` | OPERATOR (assigned) | Schedule pickup |
| 33 | PATCH | `/api/operator/requests/:id/collection` | OPERATOR (assigned) | Record collection + final fee |
| 34 | PATCH | `/api/operator/requests/:id/recycling` | OPERATOR (assigned) | Save recycling records |
| 35 | PATCH | `/api/operator/requests/:id/complete` | OPERATOR (assigned) | Complete request |
| 36 | GET | `/api/operator/recycling` | OPERATOR | Paid requests requiring processing |
| 37 | GET | `/api/operator/dashboard` | OPERATOR | Operator dashboard |
| 38 | GET | `/api/operator/analytics` | OPERATOR | Operator analytics |
| 39 | GET | `/api/admin/dashboard` | ADMIN | Admin dashboard |
| 40 | GET | `/api/admin/analytics` | ADMIN | Admin analytics |
| 41 | GET | `/api/admin/categories` | ADMIN | List categories |
| 42 | POST | `/api/admin/categories` | ADMIN | Create category |
| 43 | GET | `/api/admin/categories/:id` | ADMIN | Category detail + usage |
| 44 | PATCH | `/api/admin/categories/:id` | ADMIN | Update category |
| 45 | DELETE | `/api/admin/categories/:id` | ADMIN | Delete unused category |
| 46 | GET | `/api/admin/areas` | ADMIN | List areas |
| 47 | POST | `/api/admin/areas` | ADMIN | Create area |
| 48 | GET | `/api/admin/areas/:id` | ADMIN | Area detail + usage |
| 49 | PATCH | `/api/admin/areas/:id` | ADMIN | Update area |
| 50 | DELETE | `/api/admin/areas/:id` | ADMIN | Delete unused area |
| 51 | GET | `/api/admin/operators` | ADMIN | List operators |
| 52 | POST | `/api/admin/operators` | ADMIN | Create operator account |
| 53 | GET | `/api/admin/operators/:id` | ADMIN | Operator detail + stats + recent requests |
| 54 | PATCH | `/api/admin/operators/:id` | ADMIN | Update name/phone/isActive |
| 55 | DELETE | `/api/admin/operators/:id` | ADMIN | Delete unused operator |
| 56 | GET | `/api/admin/requests` | ADMIN | List all requests |
| 57 | GET | `/api/admin/requests/:id` | ADMIN | Request detail with payments |
| 58 | PATCH | `/api/admin/requests/:id/approve` | ADMIN | Approve + assign active operator |
| 59 | PATCH | `/api/admin/requests/:id/reject` | ADMIN | Reject with reason |
| 60 | PATCH | `/api/admin/requests/:id/reassign` | ADMIN | Reassign operator |
| 61 | PATCH | `/api/admin/requests/:id/cancel` | ADMIN | Cancel request |
| 62 | DELETE | `/api/admin/requests/:id` | ADMIN | Delete eligible request |

---

## 3. Health & service discovery

### `GET /health` (alias) and `GET /api/health`

Public, no auth, excluded from rate limiting and request-log noise. Both paths return the same response.

**200** (DB reachable) / **503** (DB unreachable), same body shape:

```json
{
  "success": true,
  "message": "Service is healthy",
  "data": {
    "status": "ok",
    "environment": "production",
    "uptimeSeconds": 1234,
    "timestamp": "2026-12-18T10:00:00.000Z",
    "database": "connected"
  }
}
```

When DB ping fails: HTTP `503`, `message: "Service is degraded"`, `status: "degraded"`, `database: "unavailable"`. Never exposes credentials, URIs, keys or sensitive infrastructure details.

### `GET /`

Public, no auth, excluded from rate limiting. Safe service metadata:

```json
{
  "success": true,
  "message": "LOOPWISE API is running",
  "data": {
    "service": "LOOPWISE Backend API",
    "status": "ok",
    "environment": "development",
    "timestamp": "2026-12-18T10:00:00.000Z",
    "endpoints": { "health": "/health", "api": "/api" }
  }
}
```

---

## 4. Authentication & identity

### 4.1 Better Auth routes (`/api/auth/*`)

Handled by Better Auth's Node handler (non-GET requests rate-limited by `AUTH_RATE_LIMIT_MAX` / 15 min per IP; responses follow Better Auth's own JSON format, not the app envelope).

| Method | Path | Body / notes |
| --- | --- | --- |
| POST | `/api/auth/sign-up/email` | `{ name, email, password, phone? }`; min password 8; phone must match `^[+]?[0-9\-\s()]{6,20}$`; unique email; **role always CUSTOMER**, `isActive=true`, `mustChangePassword=false`; privilege fields are never accepted |
| POST | `/api/auth/sign-in/email` | `{ email, password }`; sets session cookie; deactivated accounts get `403` with message `"This account has been deactivated. Please contact support."` |
| POST | `/api/auth/sign-out` | Invalidates current session |
| POST | `/api/auth/change-password` | `{ currentPassword, newPassword }` (session-authenticated); clears `mustChangePassword` on success |
| GET | `/api/auth/token` | Session cookie → `{ "token": "<jwt>" }` (401 without valid session) |
| GET | `/api/auth/jwks` | Public JWKS (`{ "keys": [...] }`) |
| GET | `/api/auth/sign-in/social` | Google OAuth start (only when configured; otherwise not available) |
| GET | `/api/auth/callback/google` | Google OAuth callback (redirect URI `${BETTER_AUTH_URL}/api/auth/callback/google`) |

JWT claims: `sub` (user id), `id`, `email`, `name`, `role`, `iss`, `aud`, `iat`, `exp`. Algorithm `EdDSA`. Backend always reloads the user from DB after signature verification.

### 4.2 `GET /api/auth/me`

Auth: any active user (valid Bearer JWT; deactivated → 403; **usable even when `mustChangePassword=true`** so the frontend can redirect to change-password).

**200**:

```json
{
  "success": true,
  "message": "Authenticated user retrieved successfully",
  "data": {
    "user": {
      "id": "665f0c…",
      "name": "Rahim Uddin",
      "email": "rahim@example.com",
      "phone": "+8801700000000",
      "role": "CUSTOMER",
      "isActive": true,
      "mustChangePassword": false,
      "image": null
    }
  }
}
```

---

## 5. Public catalog

### 5.1 `GET /api/categories`

Public. Active categories only. Query: `page`, `limit`, `search` (matches name, description, acceptedWasteExamples).

**200**:

```json
{
  "success": true,
  "message": "Categories retrieved successfully",
  "data": {
    "items": [
      {
        "id": "665f…",
        "name": "Plastic",
        "description": "Clean plastic bottles, containers and packaging.",
        "imageUrl": "https://res.cloudinary.com/…/image/upload/…",
        "acceptedWasteExamples": ["PET bottles", "Plastic containers"],
        "pricePerKg": 2500,
        "status": "ACTIVE",
        "createdAt": "…",
        "updatedAt": "…"
      }
    ],
    "meta": { "page": 1, "limit": 10, "total": 1, "totalPages": 1, "hasNextPage": false, "hasPreviousPage": false }
  }
}
```

`pricePerKg` is minor units per kg (2500 = ৳25.00/kg). No `normalizedName`, `imagePublicId`, `createdBy` are exposed publicly.

### 5.2 `GET /api/categories/:id`

Public. Only ACTIVE categories; inactive or missing → `404 NOT_FOUND`. Response `data: { category: { …public fields } }`.

### 5.3 `GET /api/areas`

Public. Active service areas only. Query: `page`, `limit`, `search` (areaName, cityOrDistrict).

**200** `data.items[]`: `{ id, areaName, cityOrDistrict, description, status, createdAt, updatedAt }` + `meta`.

---

## 6. Shared authenticated services

### 6.1 `GET /api/recycling-centers`

Auth: any active user; Operator must have changed password. Returns active recycling centers (seeded demo records flagged `isDemoData: true`).

**200** `data: { items: [{ id, name, location, description, status, isDemoData }] }` (sorted by name). Not paginated.

### 6.2 `POST /api/uploads`

Auth: any active user; must have changed password. Rate limit: 60 / 15 min / IP. `Content-Type: multipart/form-data`.

Multipart fields (strict — unknown fields rejected `422`):

| Field | Type | Rules |
| --- | --- | --- |
| `file` | file | Required image. Multer memory storage; max `MAX_UPLOAD_SIZE_MB` (1–20) → excess returns `413 UPLOAD_ERROR`. Only one file. Magic-byte detection (JPEG/PNG/WebP). Declared MIME must match detected; extension must match (`.jpg/.jpeg`, `.png`, `.webp`). Detected type must be in `ALLOWED_IMAGE_TYPES`. |
| `purpose` | string | Required; `CATEGORY_IMAGE` \| `PROFILE_IMAGE` \| `WASTE_IMAGE` \| `COLLECTION_PROOF` |
| `requestId` | ObjectId | Required **only** for `COLLECTION_PROOF`; forbidden otherwise (`422`). For `COLLECTION_PROOF`: caller must be `OPERATOR`, assigned to that request, and request status must be `APPROVED` or `SCHEDULED` (wrong role → `422`; missing/unassigned → `404`; wrong status → `409 INVALID_TRANSITION`). |

Cloudinary folders: `CATEGORY_IMAGE → loopwise/categories`, `PROFILE_IMAGE → loopwise/profiles`, `WASTE_IMAGE → loopwise/waste`, `COLLECTION_PROOF → loopwise/collection-proofs`.

Errors: invalid/missing file or type → `422 VALIDATION_ERROR`; too large → `413 UPLOAD_ERROR`; Cloudinary not configured → `503 SERVICE_UNAVAILABLE`; Cloudinary upload error → `502` (see `uploads.service` / error handler). DB persist failure destroys the uploaded Cloudinary asset and returns 500.

**201**:

```json
{
  "success": true,
  "message": "Image uploaded successfully",
  "data": {
    "upload": {
      "id": "…",
      "url": "https://res.cloudinary.com/…",
      "publicId": "loopwise/categories/abc123",
      "purpose": "CATEGORY_IMAGE",
      "mimeType": "image/png",
      "bytes": 12345,
      "originalName": "category.png",
      "requestId": null
    }
  }
}
```

**Using uploads in business writes:** the returned `{ url, publicId }` must be paired when referenced:
- `PROFILE_IMAGE`: `PATCH /api/customer/profile` `{ imageUrl, imagePublicId }`
- `CATEGORY_IMAGE`: `POST/PATCH /api/admin/categories` `{ imageUrl, imagePublicId }`
- `WASTE_IMAGE`: `POST /api/customer/requests` item `{ wasteImageUrl, imagePublicId }`
- `COLLECTION_PROOF`: `PATCH /api/operator/requests/:id/collection` `{ collectionProofUrl, collectionProofPublicId }`

The asset is verified server-side (`UploadAsset`, owner + purpose + URL/publicId, and request binding for proofs); arbitrary external URLs are rejected with `422`.

### 6.3 Notifications

Auth: any active user with password changed. Always scoped to `req.user.id`; client never supplies a recipient.

#### `GET /api/notifications`

Query: `page`, `limit`, `unreadOnly` (`true/false/1/0`), `type` (one of `REQUEST_CREATED`, `REQUEST_APPROVED`, `REQUEST_REJECTED`, `REQUEST_CANCELLED`, `REQUEST_REASSIGNED`, `PICKUP_SCHEDULED`, `WASTE_COLLECTED`, `PAYMENT_COMPLETED`, `RECYCLING_COMPLETED`). Sorted newest first.

**200** `data`:

```json
{
  "items": [
    {
      "id": "…",
      "recipientId": "…",
      "type": "PAYMENT_COMPLETED",
      "title": "Payment successful",
      "message": "Your payment for collection request LW-20261218-AB12CD was verified successfully.",
      "requestId": "…",
      "readAt": null,
      "createdAt": "…",
      "updatedAt": "…"
    }
  ],
  "meta": { "page": 1, "limit": 10, "total": 1, "totalPages": 1, "hasNextPage": false, "hasPreviousPage": false }
}
```

#### `PATCH /api/notifications/:id/read`

Params: `id` ObjectId. Other users' notifications → `404`. Idempotent. **200** `data: { notification: { … } }`.

#### `PATCH /api/notifications/read-all`

**200** `data: { updated: <number modified> }`.

### 6.4 `POST /api/ai/chat`

Auth: any active user with password changed. Rate limit: `AI_RATE_LIMIT_MAX` per IP per 60s (default 15) → `429 RATE_LIMITED`.

**Body** (strict):

```json
{
  "messages": [
    { "role": "user", "content": "How do I recycle plastic bottles?" },
    { "role": "assistant", "content": "…" },
    { "role": "user", "content": "What categories do you accept?" }
  ]
}
```

Rules: 1–20 messages; each `role` in `user|assistant`; `content` trimmed 1–1500 chars; total content ≤ 12000 chars; **last message must be `role: "user"`**; unknown fields rejected.

The backend injects its fixed system instruction plus authoritative active category/area data from MongoDB. Only those server-side system instructions and the user's chat messages are sent to Gemini; no account/request/payment data.

**200**:

```json
{
  "success": true,
  "message": "AI response generated successfully",
  "data": { "reply": "…", "model": "gemini-3.5-flash-lite" }
}
```

`reply` is sanitized and capped at 8000 chars.

Errors: Gemini key not configured → `503 SERVICE_UNAVAILABLE`; timeout → `504 AI_TIMEOUT`; provider error/empty reply → `502 AI_PROVIDER_ERROR`.

---

## 7. Customer APIs

All `/api/customer/*` require: `authenticate` → `requireActiveUser` → `requirePasswordChanged` → `requireRole('CUSTOMER')`. Any identity in the URL/body is ignored; `customerId` always comes from the token. Cross-customer resource access → `404`.

### 7.1 `GET /api/customer/profile`

**200** `data: { profile: PublicUser }` where `PublicUser = { id, name, email, phone, role, isActive, mustChangePassword, image }`.

### 7.2 `PATCH /api/customer/profile`

**Body** (strict; at least one field; `imageUrl` and `imagePublicId` must be provided together; other fields like `role`, `email`, `isActive`, `password` rejected `422`):

```json
{
  "name": "Rahim Uddin",
  "phone": "+8801711111111",
  "imageUrl": "https://res.cloudinary.com/…",
  "imagePublicId": "loopwise/profiles/abc123"
}
```

`name` 2–100, `phone` 6–20 valid format. When image changes, the new pair must be a claimed `PROFILE_IMAGE` upload owned by the user; the previous image asset is deleted (DB + best-effort Cloudinary destroy).

**200** `data: { profile: PublicUser }`.

### 7.3 `POST /api/customer/requests`

**Body** (strict):

```json
{
  "items": [
    {
      "categoryId": "665f…",
      "estimatedWeight": 2500,
      "description": "Rinsed PET bottles",
      "wasteImageUrl": "https://res.cloudinary.com/…",
      "imagePublicId": "loopwise/waste/abc123"
    }
  ],
  "pickup": {
    "address": "House 12, Road 5, Mirpur 10",
    "areaId": "665f…",
    "city": "Dhaka",
    "preferredDate": "2026-12-20",
    "preferredTimeSlot": "MORNING",
    "instructions": "Call before arriving"
  }
}
```

Validation & server-side rules:

- `items`: 1–20 entries; each `categoryId` distinct (duplicate categories rejected `422`); category must exist and be `ACTIVE`.
- `estimatedWeight`: integer grams `1..1,000,000`.
- item `description` optional 1–500; `wasteImageUrl`/`imagePublicId` optional pair, must be claimed `WASTE_IMAGE` upload owned by caller (claimed assets are linked to the created request).
- `pickup.address` 5–500; `areaId` must exist and be `ACTIVE`; `city` 2–120; `preferredDate` valid date-only **today ≤ date ≤ today + `MAX_ADVANCE_BOOKING_DAYS`** in `ANALYTICS_TIMEZONE`; `preferredTimeSlot` in `MORNING | AFTERNOON | EVENING`; `instructions` ≤ 1000 optional.
- **Server-derived:** item `savedUnitPrice` snapshot from category DB `pricePerKg`; `categoryNameSnapshot`; `estimatedFee = Σ ceil(estimatedWeight × pricePerKg / 1000)`; `requestNumber` unique `PREFIX-YYYYMMDD-XXXXXX`; `status='REQUESTED'`, `paymentStatus='UNPAID'`; initial timeline entry. Client cannot supply status, paymentStatus, fees, customerId, assignedOperatorId.

On create: active Admins receive a `REQUEST_CREATED` notification (best-effort after commit).

**201** `data: { request: RequestDetail (customer view) }`.

### 7.4 `GET /api/customer/requests`

Query (strict): `page`, `limit`, `search` (requestNumber), `status` (any request status), `startDate`, `endDate`, `sortBy` (`createdAt` default | `updatedAt` | `preferredDate` | `estimatedFee` | `finalFee`), `sortOrder`.

**200** `data: { items: RequestBase[], meta }` — own requests only, customer view (no customer/operator enrichment).

### 7.5 `GET /api/customer/requests/:id`

Owner only (`customerId === req.user.id`), else `404`. Params `id` ObjectId.

**200** `data: { request: RequestDetail }`.

#### Request serialization shapes

`RequestBase` (list items):

```json
{
  "id": "…",
  "requestNumber": "LW-20261218-AB12CD",
  "customerId": "…",
  "assignedOperatorId": "…|null",
  "items": [
    {
      "categoryId": "…",
      "categoryName": "Plastic",
      "categoryNameSnapshot": "Plastic",
      "estimatedWeight": 2500,
      "actualWeight": null,
      "savedUnitPrice": 2500,
      "estimatedLineFee": 6250,
      "actualLineFee": null,
      "description": "Rinsed PET bottles",
      "wasteImageUrl": "https://…|null"
    }
  ],
  "pickup": {
    "address": "…",
    "areaId": "…",
    "city": "Dhaka",
    "preferredDate": "2026-12-20T00:00:00.000Z",
    "preferredTimeSlot": "MORNING",
    "instructions": "…|null",
    "confirmedDate": null,
    "confirmedTimeSlot": null
  },
  "estimatedFee": 6250,
  "finalFee": null,
  "status": "REQUESTED",
  "paymentStatus": "UNPAID",
  "rejectionReason": null,
  "collectionNotes": null,
  "collectionProofUrl": null,
  "collectionDate": null,
  "createdAt": "…",
  "updatedAt": "…"
}
```

- List enrichment: `ADMIN`/`OPERATOR` list items also include `customer: { id, name, phone, email? }` (email only for ADMIN) and `assignedOperator: { id, name, phone, email? } | null`. Customer lists omit these.
- `RequestDetail` = `RequestBase` plus:
  - `timeline: [{ status, at, actorId, note, actorRole }]`
  - `assignedOperator: { id, name, phone, email? } | null` (email only for ADMIN viewers)
  - `customer` (omitted for CUSTOMER viewers; `{ id, name, phone, email }` for ADMIN/OPERATOR)
  - `recycling: { records: [{ id, categoryId, categoryName, actualWeight, recyclableWeight, nonRecyclableWeight, recyclingCenter: { id, name, location } | null, processingNotes, processingStatus, processedAt }], summary: { totalCategories, recordedCategories, processedCategories, allProcessed, totalRecyclableWeight, totalNonRecyclableWeight } }` (`summary` totals count PROCESSED records only)
  - Admin detail (`GET /api/admin/requests/:id` and admin action responses) additionally includes `payments: [{ id, transactionId, amount, currency, status, method, gatewayValidationReference, paidAt, failureReason, gatewayPageUrl, createdAt, updatedAt }]`.

### 7.6 `PATCH /api/customer/requests/:id/cancel`

Owner only; else 404. Optional body (strict, `{}` allowed): `{ "reason": "Changed my mind" }` (3–500 chars).

Allowed only from `REQUESTED`, `APPROVED`, `SCHEDULED`; otherwise `409 INVALID_TRANSITION` with `errors: [{ currentStatus, requestedStatus: "CANCELLED", allowedFrom: [...] }]`. Atomic conditional update + timeline note. Notifications: `REQUEST_CANCELLED` to all active Admins and (if assigned) the assigned Operator.

**200** `data: { request: RequestDetail (customer view) }`.

### 7.7 `GET /api/customer/payments`

Query (strict): `page`, `limit`, `search` (request number), `status` (`PENDING|PAID|FAILED`), `startDate`, `endDate`, `sortBy` (`createdAt` default | `updatedAt` | `paidAt` | `amount`), `sortOrder`. Own payments only.

**200** `data: { items: PaymentSummary[], meta }` where `PaymentSummary`:

```json
{
  "id": "…",
  "requestId": "…",
  "requestNumber": "LW-20261218-AB12CD",
  "transactionId": "LW…",
  "gatewayName": "SSLCOMMERZ",
  "amount": 6250,
  "currency": "BDT",
  "method": "VISA|BKASH|…|null",
  "status": "PAID",
  "paidAt": "2026-12-18T10:05:00.000Z",
  "createdAt": "…",
  "updatedAt": "…"
}
```

### 7.8 `GET /api/customer/payments/:id`

Own payment only; other customer's → 404. **200** `data: { payment: PaymentDetail }` where `PaymentDetail` = `PaymentSummary` fields plus:

```json
{
  "gatewayValidationReference": "…|null",
  "failureReason": "…|null",
  "gatewayPageUrl": "https://sandbox.sslcommerz.com/…|null",
  "request": {
    "id": "…",
    "requestNumber": "LW-…",
    "status": "AWAITING_PAYMENT|PAID|COMPLETED|…",
    "paymentStatus": "UNPAID|PENDING|PAID|FAILED",
    "finalFee": 6250
  }
}
```

### 7.9 `GET /api/customer/dashboard`

**200** `data: { dashboard: { … } }`:

```json
{
  "totalRequests": 0,
  "pendingRequests": 0,
  "scheduledPickups": 0,
  "completedCollections": 0,
  "totalWasteCollectedGrams": 0,
  "totalAmountPaidMinor": 0,
  "recentRequests": [ "…last 5 RequestBase (customer view)…" ],
  "requestStatusOverview": [ { "status": "REQUESTED", "count": 0 }, "…all 9 statuses zero-filled…" ]
}
```

Definitions: `pendingRequests` = status in `REQUESTED, APPROVED, SCHEDULED`; `scheduledPickups` = `SCHEDULED`; `completedCollections` = `COMPLETED`; `totalWasteCollectedGrams` = sum of `items.actualWeight` on requests in `AWAITING_PAYMENT, PAID, COMPLETED`; `totalAmountPaidMinor` = sum of `Payment.amount` where `status='PAID'` for own payments. All own-scoped.

### 7.10 `GET /api/customer/analytics`

**200** `data: { analytics: { totals, wasteByCategory, recycledVsNonRecycled, monthlyWasteCollection, monthlyRevenue, areaWiseCollection, recyclingCenterPerformance, requestStatusDistribution } }` — see §11.

---

## 8. Payments (SSLCommerz)

### 8.1 `POST /api/payments/:requestId/session`

Auth chain: `paymentSessionLimiter` (per IP `PAYMENT_RATE_LIMIT_MAX` / 15 min — runs before auth) → `authenticate` → `requireActiveUser` → `requirePasswordChanged` → `requireRole('CUSTOMER')` → validation.

Params: `requestId` ObjectId. Optional body (strict, `{}` allowed): `{ "idempotencyKey": "8-100 chars" }`. Optional header `Idempotency-Key` (8–100 chars); if both provided they must be identical, otherwise `422`. If neither provided, a server-generated key `auto_<uuid>` is used.

Ownership: request must belong to the token customer → else `404`. State checks:
- Request already `PAID`/`COMPLETED` or `paymentStatus === 'PAID'` → `409 CONFLICT`.
- Request not `AWAITING_PAYMENT` → `409 INVALID_TRANSITION` (includes `REQUESTED`, `APPROVED`, `REJECTED`, `SCHEDULED`, `COLLECTED`, `CANCELLED`).
- Missing `finalFee` → `409 CONFLICT`.

Idempotency & pending handling:
- Existing payment with the same `idempotencyKey`: same owner + request + still `PENDING` → **200** with the existing payment and its `gatewayPageUrl`, `reused: true`; used by another request/customer → `409`; already `PAID` → `409`; `FAILED` → `409` (use a new key).
- Any live `PENDING` attempt for the request: attempts older than `PAYMENT_SESSION_TTL_MINUTES` are lazily expired (`Payment.status='FAILED'`, request `paymentStatus` `PENDING→FAILED`) first; a remaining live attempt → `409 PAYMENT_PENDING` with `errors: [{ paymentId, transactionId, gatewayPageUrl }]` (frontend should redirect to that `gatewayPageUrl`).
- SSLCommerz not configured (`SSLCOMMERZ_STORE_ID`/`SSLCOMMERZ_STORE_PASSWORD` missing) → `503 SERVICE_UNAVAILABLE`.

Flow: commits a `PENDING` payment (`transactionId` generated server-side, `amount = request.finalFee`, `currency = SSLCOMMERZ_CURRENCY`, request `paymentStatus='PENDING'`) in a transaction, then initiates the SSLCommerz session **outside** the transaction with `total_amount` as a decimal string (e.g. `"120.50"`), backend callback URLs, and customer/request info. If initiation fails: attempt is marked `FAILED`, request `paymentStatus` reverts to `FAILED`, response `502 PAYMENT_GATEWAY_ERROR`. On success, the gateway page URL and session key are stored.

**201** (new session) / **200** (reused):

```json
{
  "success": true,
  "message": "Payment session created successfully",
  "data": {
    "payment": {
      "id": "…",
      "requestId": "…",
      "requestNumber": "LW-…",
      "transactionId": "LW…",
      "gatewayName": "SSLCOMMERZ",
      "amount": 12050,
      "currency": "BDT",
      "method": null,
      "status": "PENDING",
      "paidAt": null,
      "createdAt": "…",
      "updatedAt": "…"
    },
    "gatewayPageUrl": "https://sandbox.sslcommerz.com/EasyCheckOut/…",
    "reused": false
  }
}
```

**Frontend:** redirect the browser to `data.gatewayPageUrl`. After payment, SSLCommerz redirects the browser to the **backend** callback URLs, which verify server-side and then 302 to the frontend result pages:

- Success (verified): `${FRONTEND_URL}/payment/success?requestId=…&transactionId=…`
- Failure (verification failed / gateway fail): `${FRONTEND_URL}/payment/failed?requestId=…&transactionId=…&reason=…`
- Cancel: `${FRONTEND_URL}/payment/cancelled?requestId=…&transactionId=…&reason=cancelled`

Frontend result pages should **re-fetch** the request/payment from the API to confirm the authoritative status; they must not treat the URL alone as proof of payment. Query values are URL-encoded and truncated to 200 chars.

### 8.2 `POST /api/payments/sslcommerz/success`

Public, called by SSLCommerz browser redirect. Accepts form-encoded or JSON body containing `tran_id`, `val_id` (plus gateway fields). Never trusts the redirect: looks up the payment by `tran_id`, calls SSLCommerz's validator API, checks `status ∈ {VALID, VALIDATED}`, matching `tran_id`, exact amount (decimal→minor units), currency, store id, and session key (when both exist). On valid verification settles atomically: `Payment PENDING|FAILED → PAID` (`paidAt`, `gatewayValidationReference`, sanitized metadata), request `AWAITING_PAYMENT → PAID` (`paymentStatus='PAID'`), and inserts the customer `PAYMENT_COMPLETED` notification in the same transaction. Replays/already-PAID return success redirect idempotently.

- If the validator API request itself fails (network/HTTP/parse): attempt stays `PENDING` (IPN can retry), redirect to `/payment/failed?reason=validation_unavailable` (or similar failure reason).
- Verification mismatch: attempt marked `FAILED` with reason, redirect `/payment/failed?reason=…`.
- Always responds **302 redirect** to one of the frontend URLs above. Unhandled errors are logged (without secrets) and redirect to failed.

### 8.3 `POST /api/payments/sslcommerz/fail`

Public. Body (form/JSON): `tran_id`, optional `store_id`, `status`. If the payment is `PENDING` (and `store_id` matches configured store when present), marks the attempt `FAILED` (reason) and request `paymentStatus PENDING→FAILED`. Never marks paid and never downgrades a `PAID` attempt. **302** → `${FRONTEND_URL}/payment/failed?requestId=…&transactionId=…&reason=failed`.

### 8.4 `POST /api/payments/sslcommerz/cancel`

Same as fail but reason `cancelled`; **302** → `${FRONTEND_URL}/payment/cancelled?requestId=…&transactionId=…&reason=cancelled`.

### 8.5 `POST /api/payments/sslcommerz/ipn`

Public, server-to-server IPN. Body form/JSON: `tran_id`, `val_id?`, `status?`, `store_id?`, etc. If `val_id` is present → runs the same server-side verification and settlement as `/success`. Else if `status` ∈ `FAILED|CANCELLED|CANCELED|UNATTEMPTED|EXPIRED` → failure handling. **Always responds HTTP 200** with:

```json
{ "success": true, "message": "IPN processed", "data": { "received": true } }
```

Even for unknown/malformed payloads (errors logged server-side) so the gateway does not retry indefinitely.

### 8.6 Retry behavior

A failed/cancelled/expired attempt leaves the request in `AWAITING_PAYMENT` with `paymentStatus='FAILED'`. The customer may call `POST /api/payments/:requestId/session` again (ideally with a fresh `idempotencyKey`) to get a new `transactionId` and `gatewayPageUrl`. A later valid callback/IPN for any `PENDING` or `FAILED` attempt settles it; the unique partial indexes guarantee at most one `PENDING` and at most one `PAID` payment per request.

### 8.7 SSLCommerz configuration & sandbox testing

- `SSLCOMMERZ_IS_LIVE=false` (default) uses `https://sandbox.sslcommerz.com`; `true` uses `https://securepay.sslcommerz.com`. Only enable live with real live credentials.
- Session init: `POST {host}/gwprocess/v4/api.php` (`store_id`, `store_passwd`, `total_amount` decimal string, `currency`, `tran_id`, `success_url`, `fail_url`, `cancel_url`, `ipn_url`, `cus_name`, `cus_email`, `cus_phone`, `cus_add1`, `cus_city`, `product_name`, `product_category`, `product_profile`, `shipping_method: 'NO'`).
- Validation: `GET {host}/validator/api/validationserverAPI.php?val_id=…&store_id=…&store_passwd=…&format=json`.
- Sandbox testing checklist: create sandbox store at SSLCommerz merchant panel; set `SSLCOMMERZ_STORE_ID`, `SSLCOMMERZ_STORE_PASSWORD`, `BACKEND_URL` publicly reachable (or tunnel e.g. ngrok) so callbacks/IPN reach `/api/payments/sslcommerz/*`; create a request, schedule+collect (as Operator) to reach `AWAITING_PAYMENT`, initiate session, pay with SSLCommerz sandbox test card, confirm IPN/log + request becomes `PAID`. In this environment live sandbox execution is **BLOCKED** (no credentials); automated tests stub `sslcommerzClient`.

---

## 9. Operator APIs

All `/api/operator/*` require: `authenticate` → `requireActiveUser` → `requirePasswordChanged` → `requireRole('OPERATOR')`. Requests are only visible/actionable if `assignedOperatorId === req.user.id`; anything else → `404`. Non-Operator roles → `403 FORBIDDEN`.

### 9.1 `GET /api/operator/requests`

Query (strict): `page`, `limit`, `search` (matches requestNumber, pickup.address, or customer name), `status` (any request status), `startDate`, `endDate`, `sortBy` (`createdAt` default | `updatedAt` | `preferredDate` | `estimatedFee` | `finalFee`), `sortOrder`.

**200** `data: { items: RequestBase[] (with customer + assignedOperator summaries), meta }` — assigned requests only.

### 9.2 `GET /api/operator/requests/:id`

Assigned operator only, else 404. **200** `data: { request: RequestDetail (operator view) }`.

### 9.3 `PATCH /api/operator/requests/:id/schedule`

Assigned operator only. **Body** (strict):

```json
{ "confirmedDate": "2026-12-21", "confirmedTimeSlot": "AFTERNOON" }
```

- `confirmedDate` valid date-only and **not in the past** relative to today in `ANALYTICS_TIMEZONE`; `confirmedTimeSlot` enum.
- Transition: only `APPROVED → SCHEDULED` (atomic via `transitionRequest`). Other statuses → `409 INVALID_TRANSITION`.
- Sets `pickup.confirmedDate`, `pickup.confirmedTimeSlot`, appends timeline entry.
- Notification: `PICKUP_SCHEDULED` to the customer.

**200** `data: { request: RequestDetail }`.

### 9.4 `PATCH /api/operator/requests/:id/collection`

Assigned operator only. **Body** (strict):

```json
{
  "items": [
    { "categoryId": "665f…", "actualWeight": 3100 }
  ],
  "collectionNotes": "Collected in two bags",
  "collectionDate": "2026-12-18",
  "collectionProofUrl": "https://res.cloudinary.com/…",
  "collectionProofPublicId": "loopwise/collection-proofs/abc123"
}
```

Rules:
- Only from `SCHEDULED` (else `409 INVALID_TRANSITION`). (Not `COLLECTED`/`AWAITING_PAYMENT`/`PAID` etc.)
- `items`: 1–20, unique categories; the set of `categoryId`s must **exactly equal** the request's requested categories (no missing, extra, or duplicate categories; mismatch → `422`).
- `actualWeight`: integer grams `1..1,000,000` per item.
- `collectionDate` optional date-only, must not be in the future; defaults to today in `ANALYTICS_TIMEZONE`.
- `collectionProofUrl`+`collectionProofPublicId` optional pair; must be a claimed `COLLECTION_PROOF` upload owned by this operator and bound to this request (`422` otherwise).
- `collectionNotes` optional ≤1000.

Atomic transaction: `SCHEDULED → COLLECTED` (items get `actualWeight`, `collectionDate`, notes/proof) then immediately `COLLECTED → AWAITING_PAYMENT`; computes **`finalFee = Σ ceil(actualWeight × savedUnitPrice / 1000)`** from saved snapshots (never current category price), writes `finalFee`; `paymentStatus` remains `UNPAID`; timeline receives entries for both transitions. Notification: `WASTE_COLLECTED` to the customer (includes final fee info).

**200** `data: { request: RequestDetail }`.

### 9.5 `PATCH /api/operator/requests/:id/recycling`

Assigned operator only. Request must be `PAID` (else `409 INVALID_TRANSITION`).

**Body** (strict):

```json
{
  "records": [
    {
      "categoryId": "665f…",
      "recyclableWeight": 2800,
      "nonRecyclableWeight": 300,
      "actualWeight": 3100,
      "recyclingCenterId": "665f…",
      "processingNotes": "Sorted and bailed",
      "processingStatus": "PROCESSED"
    }
  ]
}
```

Rules (`records` 1–20, non-empty, distinct `categoryId`s):
- Each `categoryId` must belong to this request (`422` otherwise); `categoryId` duplicate within submission → `422`.
- `recyclableWeight`/`nonRecyclableWeight` integers ≥0 ≤1,000,000; **`recyclableWeight + nonRecyclableWeight === actualWeight`** where `actualWeight` is the request item's collected weight. Optional `actualWeight` in body, if present, must equal the collected weight (`422` otherwise).
- `recyclingCenterId` optional; if present must be an existing `ACTIVE` RecyclingCenter (`422` otherwise).
- `processingStatus` optional `PENDING | PROCESSED`; default: existing record's status, else `PENDING`. When set to `PROCESSED`, `processedAt` is set.
- **PROCESSED immutability:** if the stored record for a category is already `PROCESSED`, submitting it again is accepted only as an idempotent no-op (same recyclable/nonRecyclable weights, status `PROCESSED` or omitted, same center/notes if provided). Reverting to `PENDING` or changing values → `409 CONFLICT`.
- All records are validated before any write; writes occur in one transaction (all-or-nothing). Upserts one `RecyclingRecord` per `(requestId, categoryId)`; unique index `{requestId, categoryId}`.

**200** `data: { request: RequestDetail }` (includes updated `recycling.records` + `recycling.summary`).

### 9.6 `PATCH /api/operator/requests/:id/complete`

Assigned operator only. No body required (any body ignored). Rules:
- Request must be `PAID` (else `409 INVALID_TRANSITION`).
- Every requested category must have a `RecyclingRecord`; all records must be `PROCESSED`; each record's `actualWeight` and weight split must reconcile to the collected weight and totals must match. If not, `409 CONFLICT` / `422` with details (missing categories, pending categories, unreconciled totals).
- Atomic `PAID → COMPLETED` via `transitionRequest` with timeline entry.
- Notification: `RECYCLING_COMPLETED` to the customer.

**200** `data: { request: RequestDetail }`.

### 9.7 `GET /api/operator/recycling`

Query (strict): `page`, `limit`, `search` (requestNumber), `sortBy` (`createdAt` default | `updatedAt`), `sortOrder`. Lists only the operator's assigned requests with status `PAID` (i.e., awaiting recycling completion).

**200** `data: { items: OperatorRecyclingItem[], meta }` where each item = `RequestBase` (with customer + operator summaries) plus:

```json
{
  "recycling": {
    "categoriesRequested": 2,
    "recordedCategories": 1,
    "processedCategories": 0,
    "pendingCategories": 1,
    "allProcessed": false
  }
}
```

### 9.8 `GET /api/operator/dashboard`

**200** `data: { dashboard: { … } }`:

```json
{
  "totalAssignedRequests": 0,
  "newAssignedRequests": 0,
  "scheduledPickups": 0,
  "collectedRequests": 0,
  "completedRequests": 0,
  "totalCollectedWasteWeightGrams": 0,
  "collectionStatistics": {
    "totalAssignedRequests": 0,
    "newAssignedRequests": 0,
    "scheduledPickups": 0,
    "collectedRequests": 0,
    "completedRequests": 0,
    "totalCollectedWeightGrams": 0,
    "averageCollectedWeightGrams": 0,
    "recycledWeightGrams": 0,
    "nonRecycledWeightGrams": 0
  },
  "wasteCategoryDistribution": [ { "categoryId": "…", "categoryName": "Plastic", "totalWeightGrams": 0, "requests": 1 } ],
  "requestStatusDistribution": [ { "status": "REQUESTED", "count": 0 }, "…all 9 statuses…" ]
}
```

Definitions: `newAssignedRequests` = count with status `APPROVED`; `scheduledPickups` = `SCHEDULED`; `collectedRequests` = count in `AWAITING_PAYMENT, PAID, COMPLETED`; `completedRequests` = `COMPLETED`; collected weight/recycled only from actual collected weights / PROCESSED records; all scoped to `assignedOperatorId = token user`.

### 9.9 `GET /api/operator/analytics`

**200** `data: { analytics: { totals: { totalAssignedRequests, totalCollectedWeightGrams }, wasteByCategory, recycledVsNonRecycled, monthlyWasteCollection, monthlyRevenue, areaWiseCollection, recyclingCenterPerformance, requestStatusDistribution } }`. See §11.

---

## 10. Admin APIs

All `/api/admin/*` require: `authenticate` → `requireActiveUser` → `requireRole('ADMIN')`. (No `requirePasswordChanged` — Admin is bootstrapped without a temporary password.) Wrong role → `403`, unauthenticated → `401`.

### 10.1 Categories

| Method | Path | Body / query | Response |
| --- | --- | --- | --- |
| GET | `/api/admin/categories` | query: `page`, `limit`, `search` (name/description), `status` (`ACTIVE|INACTIVE`), `sortBy` (`createdAt` default | `name` | `pricePerKg` | `status` | `updatedAt`), `sortOrder` | `data: { items: WasteCategory[], meta }` |
| POST | `/api/admin/categories` | strict body below | `201`, `data: { category }` |
| GET | `/api/admin/categories/:id` | — | `data: { category: { …category, usageCount, isUsed } }` |
| PATCH | `/api/admin/categories/:id` | strict partial body (≥1 field; `imageUrl`+`imagePublicId` together) | `data: { category }` |
| DELETE | `/api/admin/categories/:id` | — | `data: { id, deleted: true }`; `409` if used by any request |

Create body:

```json
{
  "name": "Plastic",
  "description": "Clean plastic bottles, containers and packaging.",
  "imageUrl": "https://res.cloudinary.com/…",
  "imagePublicId": "loopwise/categories/abc123",
  "acceptedWasteExamples": ["PET bottles", "Plastic containers"],
  "pricePerKg": 2500,
  "status": "ACTIVE"
}
```

Rules: `name` 2–120 unique case-insensitively (`normalizedName`; duplicate → `409 CONFLICT`); `description` 5–2000; required image pair must be a claimed `CATEGORY_IMAGE` upload owned by the Admin; `acceptedWasteExamples` array ≤30 of trimmed 1–80 strings (default `[]`); `pricePerKg` **integer 1..10,000,000** (zero/negative rejected); `status` optional default `ACTIVE`. `createdBy` server-set.

`WasteCategory` admin shape (Mongoose `toJSON`): `{ id, name, normalizedName, description, imageUrl, imagePublicId, acceptedWasteExamples, pricePerKg, status, createdBy, createdAt, updatedAt }`.

Update rules: duplicate name → 409; changed image pair claims a new `CATEGORY_IMAGE` asset and best-effort deletes old DB asset + Cloudinary asset; existing request snapshots unaffected.

Delete: only when `CollectionRequest` count referencing `items.categoryId` is 0; else `409 CONFLICT` ("Deactivate it instead"). Deletes the category, its `UploadAsset`, and best-effort destroys the Cloudinary image.

### 10.2 Service areas

| Method | Path | Body / query | Response |
| --- | --- | --- | --- |
| GET | `/api/admin/areas` | query: `page`, `limit`, `search` (areaName/cityOrDistrict/description), `status`, `sortBy` (`createdAt` default | `areaName` | `cityOrDistrict` | `status` | `updatedAt`), `sortOrder` | `data: { items: ServiceArea[], meta }` |
| POST | `/api/admin/areas` | strict body | `201`, `data: { area }` |
| GET | `/api/admin/areas/:id` | — | `data: { area: { …area, usageCount, isUsed } }` |
| PATCH | `/api/admin/areas/:id` | strict partial body (≥1 field) | `data: { area }` |
| DELETE | `/api/admin/areas/:id` | — | `data: { id, deleted: true }`; `409` if used |

Create body:

```json
{ "areaName": "Mirpur 10", "cityOrDistrict": "Dhaka", "description": "Mirpur 10 and nearby blocks", "status": "ACTIVE" }
```

Rules: `areaName` 2–120, `cityOrDistrict` 2–120, `description` 5–2000, `status` optional default `ACTIVE`. Unique `(normalizedName, cityOrDistrict)` case-insensitive — same area name allowed in another city; duplicate → `409 CONFLICT`. Used areas (referenced by `pickup.areaId`) cannot be deleted (`409`) — deactivate. `ServiceArea` admin shape: `{ id, areaName, normalizedName, cityOrDistrict, description, status, createdAt, updatedAt }`.

### 10.3 Operators

| Method | Path | Body / query | Response |
| --- | --- | --- | --- |
| GET | `/api/admin/operators` | query: `page`, `limit`, `search` (name/email/phone), `isActive` (`true/false/1/0`), `sortBy` (`createdAt` default | `name` | `email` | `updatedAt`), `sortOrder` | `data: { items: PublicUser[], meta }` (role OPERATOR only) |
| POST | `/api/admin/operators` | strict body `{ name (2–100), email, phone, temporaryPassword (8–128, letter+number) }` | `201`, `data: { operator: PublicUser }` (`role: "OPERATOR"`, `mustChangePassword: true`) |
| GET | `/api/admin/operators/:id` | — | `data: { operator: { …PublicUser, createdAt, updatedAt }, statistics, recentAssignedRequests }` |
| PATCH | `/api/admin/operators/:id` | strict partial `{ name?, phone?, isActive? }` (≥1) | `data: { operator: PublicUser }` |
| DELETE | `/api/admin/operators/:id` | — | `data: { id, deleted: true }`; `409` if assigned requests or recycling records exist |

- Only an `OPERATOR` account is reachable via `:id`; other roles/missing → `404 NOT_FOUND`.
- Create: duplicate email (case-insensitive) → `409 CONFLICT`. The account is created through Better Auth's server-side sign-up with the temporary password, then role `OPERATOR`, `isActive: true`, `mustChangePassword: true` are set server-side, sessions are removed, and failures roll back the auth account. The temporary password is **never returned** by the API and must be communicated by the Admin out-of-band.
- Update: `isActive: false` deactivates the Operator and deletes all their Better Auth sessions; deactivated Operators cannot sign in and existing JWTs fail with `403 ACCOUNT_INACTIVE`. Inactive Operators cannot be assigned to requests (`422`).
- Operator detail:

```json
{
  "operator": {
    "id": "…", "name": "Karim", "email": "karim@example.com", "phone": "+88017…",
    "role": "OPERATOR", "isActive": true, "mustChangePassword": false, "image": null,
    "createdAt": "…", "updatedAt": "…"
  },
  "statistics": {
    "totalAssignedRequests": 0,
    "completedRequests": 0,
    "collectedRequests": 0,
    "totalCollectedWeightGrams": 0
  },
  "recentAssignedRequests": [
    { "id": "…", "requestNumber": "LW-…", "status": "APPROVED", "estimatedFee": 6250, "finalFee": null, "createdAt": "…" }
  ]
}
```

  `statistics.collectedRequests` counts `AWAITING_PAYMENT, PAID, COMPLETED`; `recentAssignedRequests` = latest 10 assigned requests.
- Delete: only with zero assigned `CollectionRequest`s and zero `RecyclingRecord`s; otherwise `409 CONFLICT` ("Deactivate the account instead"). Cascade-deletes the auth user and sessions.

### 10.4 Requests

| Method | Path | Body / query | Response |
| --- | --- | --- | --- |
| GET | `/api/admin/requests` | query: `page`, `limit`, `search` (requestNumber **or customer name**), `status`, `paymentStatus` (`UNPAID|PENDING|PAID|FAILED`), `startDate`, `endDate`, `sortBy` (`createdAt` default | `updatedAt` | `preferredDate` | `estimatedFee` | `finalFee` | `status`), `sortOrder` | `data: { items: RequestBase[] (with customer + assignedOperator incl. email), meta }` |
| GET | `/api/admin/requests/:id` | — | `data: { request: AdminRequestDetail }` (detail + `payments[]`) |
| PATCH | `/api/admin/requests/:id/approve` | `{ "operatorId": "<ObjectId>" }` | `data: { request: AdminRequestDetail }` |
| PATCH | `/api/admin/requests/:id/reject` | `{ "reason": "3–500 chars" }` | `data: { request: AdminRequestDetail }` |
| PATCH | `/api/admin/requests/:id/reassign` | `{ "operatorId": "<ObjectId>" }` | `data: { request: AdminRequestDetail }` |
| PATCH | `/api/admin/requests/:id/cancel` | optional `{ "reason": "3–500 chars" }` or `{}` | `data: { request: AdminRequestDetail }` |
| DELETE | `/api/admin/requests/:id` | — | `data: { id, deleted: true }` |

Action rules:

- **Approve & assign**: only from `REQUESTED` (else `409 INVALID_TRANSITION`). `operatorId` must exist, have role `OPERATOR`, and be active (else `422 VALIDATION_ERROR` with `errors` on `operatorId`). Atomically sets `assignedOperatorId`, transitions to `APPROVED`, appends timeline note, notifies customer + operator (`REQUEST_APPROVED`).
- **Reject**: allowed from `REQUESTED` or `APPROVED` (else `409`). Saves `rejectionReason`, transitions to `REJECTED`, timeline note; notifies customer (`REQUEST_REJECTED`).
- **Reassign**: allowed from `APPROVED` or `SCHEDULED` (else `409`). New operator must be active OPERATOR. Atomically sets `assignedOperatorId` without changing status and pushes a timeline entry (`status` = current status, note `Reassigned to …`); conditional update on the read status detects races. Notifies customer, new operator, and previous operator if different (`REQUEST_REASSIGNED`).
- **Cancel**: allowed from `REQUESTED`, `APPROVED`, `SCHEDULED` (else `409`). Transitions to `CANCELLED`; notifies customer + assigned operator if any (`REQUEST_CANCELLED`).
- **Delete**: only when the request has no `collectionDate`, no item `actualWeight`, status not in `AWAITING_PAYMENT|PAID|COMPLETED`, and zero `Payment` and zero `RecyclingRecord` documents; otherwise `409 CONFLICT`. Deletes the document.

### 10.5 `GET /api/admin/dashboard`

**200** `data: { dashboard: { … } }`:

```json
{
  "totalCustomers": 0,
  "totalOperators": 0,
  "totalCollectionRequests": 0,
  "pendingRequests": 0,
  "scheduledPickups": 0,
  "completedRequests": 0,
  "totalWasteCollectedGrams": 0,
  "totalRecycledWasteGrams": 0,
  "totalRevenueMinor": 0,
  "charts": {
    "monthlyCollectionRequests": [ { "month": "2026-01", "requests": 0, "totalWeightGrams": 0 } ],
    "monthlyRevenue": [ { "month": "2026-01", "revenueMinor": 0, "payments": 0 } ],
    "wasteCategoryDistribution": [ { "categoryId": "…", "categoryName": "…", "totalWeightGrams": 0, "requests": 0 } ],
    "recycledVsNonRecycled": {
      "recycledWeightGrams": 0,
      "nonRecycledWeightGrams": 0,
      "totalProcessedWeightGrams": 0,
      "processedRecords": 0
    },
    "requestStatusDistribution": [ { "status": "REQUESTED", "count": 0 }, "…all 9 statuses…" ]
  }
}
```

All values computed live from MongoDB (no hardcoded demo stats). `totalCustomers`/`totalOperators` count auth users by role (regardless of active flag, matching `countUsersByRole`). `pendingRequests` = `REQUESTED, APPROVED, SCHEDULED`; `totalWasteCollectedGrams` = actual weights on `AWAITING_PAYMENT, PAID, COMPLETED`; `totalRecycledWasteGrams` = recyclable weight on PROCESSED records; `totalRevenueMinor` = sum of `Payment.amount` where `PAYMENT.status='PAID'`. Monthly arrays cover the last 12 months (including current) in `ANALYTICS_TIMEZONE`, zero-filled.

### 10.6 `GET /api/admin/analytics`

**200** `data: { analytics: { totals: { totalRequests, totalWasteCollectedGrams, totalVerifiedRevenueMinor }, wasteByCategory, recycledVsNonRecycled, monthlyWasteCollection, monthlyRevenue, areaWiseCollection, recyclingCenterPerformance, requestStatusDistribution } }`.

---

## 11. Analytics shapes & definitions

Shared shapes used by `/api/admin/analytics`, `/api/operator/analytics`, `/api/customer/analytics` (each role-scoped: Admin all; Operator only their assigned requests/payments/recycling; Customer only own):

| Key | Type |
| --- | --- |
| `totals` | Admin: `{ totalRequests, totalWasteCollectedGrams, totalVerifiedRevenueMinor }`; Operator: `{ totalAssignedRequests, totalCollectedWeightGrams }`; Customer: `{ totalRequests, totalWasteCollectedGrams, totalAmountPaidMinor }` |
| `wasteByCategory` | `[{ categoryId, categoryName, totalWeightGrams, requests }]` — actual weights on collected-status requests (`AWAITING_PAYMENT`, `PAID`, `COMPLETED`), sorted by weight desc |
| `recycledVsNonRecycled` | `{ recycledWeightGrams, nonRecycledWeightGrams, totalProcessedWeightGrams, processedRecords }` — PROCESSED records only |
| `monthlyWasteCollection` | `[{ month: "YYYY-MM", totalWeightGrams, requests }]` — last 12 months, zero-filled, grouped by `collectionDate` in `ANALYTICS_TIMEZONE` |
| `monthlyRevenue` | `[{ month: "YYYY-MM", revenueMinor, payments }]` — last 12 months, zero-filled, grouped by `Payment.paidAt` in timezone, `status='PAID'` only |
| `areaWiseCollection` | `[{ areaId, areaName, cityOrDistrict, totalWeightGrams, requests }]` — actual weights on collected-status requests with `collectionDate` set |
| `recyclingCenterPerformance` | `[{ recyclingCenterId, name, location, isDemoData, recyclableWeightGrams, nonRecycledWeightGrams, totalProcessedWeightGrams, processedRecords }]` — PROCESSED records with a center, sorted by weight desc |
| `requestStatusDistribution` | `[{ status, count }]` — all 9 statuses zero-filled, sorted by `REQUEST_STATUSES` order |

**Definition nuances:**
- "Collected waste" counts only `items.actualWeight` (never estimates) on requests in `AWAITING_PAYMENT`, `PAID`, `COMPLETED`.
- "Revenue" counts only verified `PAID` payments (`PaymentModel.status === 'PAID'`), never `PENDING`/`FAILED` or estimated/final fees without payment.
- "Recycled/non-recycled" counts only `RecyclingRecord`s with `processingStatus === 'PROCESSED'`.
- Operator-scoped payment aggregations look up the parent request and require `assignedOperatorId = operator`.

---

## 12. Validation, strictness & miscellaneous notes

- All schemas are **strict**: unknown body/query/params keys are rejected with `422 VALIDATION_ERROR` (e.g. sending `role`, `status`, `customerId`, `pricePerKg` inside a request item body → 422). Exceptions with optional empty bodies (`cancel`, payment session) accept `{}` or no body.
- Every path `:id` / `:requestId` must be a 24-hex ObjectId string; otherwise `422`.
- Error handler maps: ZodError → `422 VALIDATION_ERROR` with `errors: [{path,message,code}]`; `AppError` → its status/code/message/errors; Mongoose `ValidationError` → 422; duplicate key (11000) → `409 CONFLICT`; multer `LIMIT_FILE_SIZE` → `413 UPLOAD_ERROR`; unknown `multer.MulterError` → `400`-class `UPLOAD_ERROR`; malformed JSON → `400 VALIDATION_ERROR`; everything else → `500 INTERNAL_ERROR` (generic message, details only in server logs).
- Rate limiters (per IP, in-memory):
  - Global `/api` (except `/api/health`): `RATE_LIMIT_MAX` / 15 min (default 600)
  - `/api/auth` non-GET: `AUTH_RATE_LIMIT_MAX` / 15 min (default 60)
  - Payment session creation: `PAYMENT_RATE_LIMIT_MAX` / 15 min (default 30), applied before auth
  - Uploads: 60 / 15 min
  - AI chat: `AI_RATE_LIMIT_MAX` / 60 s (default 15)
  - Exceeded → `429 RATE_LIMITED`. Behind a proxy set `TRUST_PROXY` to the exact hop count.
- Request correlation: send `X-Request-Id` (≤100 chars) to propagate; response always includes `X-Request-Id`. Logs never contain Authorization/Cookie headers, passwords, gateway store password or API keys.
- Payment gateway callback endpoints accept both `application/x-www-form-urlencoded` and JSON.
- Seed data note: recycling centers returned by `GET /api/recycling-centers` are **sample demo records** (`isDemoData: true`), not verified partners.
