# LOOPWISE Backend — Data Model

> Exact MongoDB collections, field names, BSON types, enums, indexes, references and serialization shapes.
>
> **Conventions**
> - All business models use `{ timestamps: true, versionKey: false }` and a `toJSON` transform that removes `_id` and exposes `id` (string). All `createdAt` / `updatedAt` are BSON `Date` (UTC).
> - **Money** values are integer **minor units** (poisha; BDT 1.00 = `100`). Field names that hold money end in `Minor` when serialized in analytics and are plain integers (`pricePerKg`, `estimatedFee`, `finalFee`, `amount`) elsewhere. All are safe integers.
> - **Weights** are integer **grams**.
> - Dates that represent a calendar day without time ("date-only") are stored as `Date` at `00:00:00.000Z` of that `YYYY-MM-DD`.
> - References to users point to the Better Auth-owned `user` collection `_id` (ObjectId). Auth collections are never written by business models directly; `src/auth/user.repository.ts` is the only adapter.
> - Money/weight precision strategy: all arithmetic is on safe integers; per-line fee `ceil(weightGrams * pricePerKgMinor / 1000)` computed in `src/common/utils/money.ts` without floating-point currency accumulation (fee for a line is rounded up once to the next poisha).

---

## 1. Authentication collections (owned by Better Auth — MongoDB adapter)

Better Auth manages these through `mongodbAdapter(getDb())`. `ensureAuthIndexes()` in `src/auth/auth.ts` idempotently guarantees the indexes below on startup. The exact system fields are Better Auth's (model names `user`, `session`, `account`, `verification`, `jwks`).

| Collection | Fields (Better Auth standard + custom) | Indexes |
| --- | --- | --- |
| `user` | `_id: ObjectId`, `name: string`, `email: string` (unique), `emailVerified: boolean`, `image?: string \| null`, `createdAt: Date`, `updatedAt: Date`, **custom:** `role: 'ADMIN' \| 'OPERATOR' \| 'CUSTOMER'` (default `CUSTOMER`, `input:false`), `phone?: string`, `isActive: boolean` (default `true`, `input:false`), `mustChangePassword: boolean` (default `false`, `input:false`), `imagePublicId?: string` (`input:false`) | `{email:1}` unique (`user_email_uidx`) |
| `session` | `_id`, `userId` → user, `token` (unique), `expiresAt`, `ipAddress`, `userAgent`, timestamps | `{token:1}` unique (`session_token_uidx`), `{userId:1}` (`session_userId_idx`) |
| `account` | `_id`, `userId` → user, `accountId`, `providerId`, `password?` (hash managed by Better Auth), tokens, timestamps | `{userId:1}` (`account_userId_idx`) |
| `verification` | `_id`, `identifier`, `value`, `expiresAt`, timestamps | `{identifier:1}` (`verification_identifier_idx`) |
| `jwks` | `_id`, `publicKey`, `privateKey`, `createdAt`, `expiresAt?` (JWT plugin key pair) | Better Auth-managed |

**Mapped `AuthUser` object** (`src/auth/types.ts`): `{ id, name, email, phone: string|null, role, isActive, mustChangePassword, emailVerified, image: string|null, imagePublicId: string|null, createdAt, updatedAt }`.

**Public user shape** (`toPublicUser`): `{ id, name, email, phone, role, isActive, mustChangePassword, image }`.

---

## 2. Enums & constants (`src/common/constants/index.ts`)

| Constant | Exact values |
| --- | --- |
| `ROLES` | `ADMIN`, `OPERATOR`, `CUSTOMER` |
| `REQUEST_STATUSES` | `REQUESTED`, `APPROVED`, `REJECTED`, `SCHEDULED`, `COLLECTED`, `AWAITING_PAYMENT`, `PAID`, `COMPLETED`, `CANCELLED` |
| `PAYMENT_STATUSES` (on `CollectionRequest.paymentStatus`) | `UNPAID`, `PENDING`, `PAID`, `FAILED` |
| `PAYMENT_RECORD_STATUSES` (`Payment.status`) | `PENDING`, `PAID`, `FAILED` |
| `RECYCLING_PROCESSING_STATUSES` | `PENDING`, `PROCESSED` |
| `ACTIVE_STATUSES` | `ACTIVE`, `INACTIVE` |
| `TIME_SLOTS` | `MORNING` (08:00–12:00), `AFTERNOON` (12:00–16:00), `EVENING` (16:00–20:00) |
| `UPLOAD_PURPOSES` | `CATEGORY_IMAGE`, `PROFILE_IMAGE`, `WASTE_IMAGE`, `COLLECTION_PROOF` |
| `NOTIFICATION_TYPES` | `REQUEST_CREATED`, `REQUEST_APPROVED`, `REQUEST_REJECTED`, `REQUEST_CANCELLED`, `REQUEST_REASSIGNED`, `PICKUP_SCHEDULED`, `WASTE_COLLECTED`, `PAYMENT_COMPLETED`, `RECYCLING_COMPLETED` |
| `PAYMENT_GATEWAY_NAME` | `SSLCOMMERZ` |
| `COLLECTED_REQUEST_STATUSES` | `AWAITING_PAYMENT`, `PAID`, `COMPLETED` |
| `CUSTOMER_PENDING_STATUSES` | `REQUESTED`, `APPROVED`, `SCHEDULED` |
| `CUSTOMER_CANCELLABLE_STATUSES` / `ADMIN_CANCELLABLE_STATUSES` | `REQUESTED`, `APPROVED`, `SCHEDULED` |
| `ADMIN_REJECTABLE_STATUSES` | `REQUESTED`, `APPROVED` |
| `ADMIN_ASSIGNABLE_STATUSES` | `APPROVED`, `SCHEDULED` |

**Numeric limits** (`LIMITS`): `MAX_REQUEST_ITEMS=20`, `MAX_WEIGHT_GRAMS_PER_ITEM=1_000_000`, `MAX_PRICE_PER_KG_MINOR=10_000_000`, `MAX_PAGE_SIZE=100`, `MAX_MESSAGE_CHARS=1500`, `MAX_AI_MESSAGES=20`, `MAX_TOTAL_AI_CHARS=12000`.

**Error codes** (`ERROR_CODES`): `VALIDATION_ERROR`, `UNAUTHENTICATED`, `FORBIDDEN`, `ACCOUNT_INACTIVE`, `NOT_FOUND`, `CONFLICT`, `INVALID_TRANSITION`, `RATE_LIMITED`, `SERVICE_UNAVAILABLE`, `PAYMENT_PENDING`, `PAYMENT_GATEWAY_ERROR`, `UPLOAD_ERROR`, `AI_TIMEOUT`, `AI_PROVIDER_ERROR`, `INTERNAL_ERROR`.

---

## 3. `wastecategories` — model `WasteCategory`

Source: `src/modules/categories/category.model.ts`.

| Field | Type | Constraints / notes |
| --- | --- | --- |
| `_id` | ObjectId | serialized as `id` |
| `name` | string | required, trim, 2–120 chars |
| `normalizedName` | string | required, unique, lowercase collapsed whitespace (from `normalizeName`) |
| `description` | string | required, trim, ≤2000 chars |
| `imageUrl` | string | required, trim, URL (Cloudinary secure URL); required image |
| `imagePublicId` | string | required, trim — Cloudinary public id (owned via `UploadAsset`) |
| `acceptedWasteExamples` | string[] | default `[]`, ≤30 items (each 1–80 chars via validation) |
| `pricePerKg` | number | required, integer minor units per kg, `1..10,000,000` (**≥1; zero price rejected**) |
| `status` | `ACTIVE \| INACTIVE` | default `ACTIVE` |
| `createdBy` | string | Better Auth user id of the Admin who created it |
| `createdAt` / `updatedAt` | Date | timestamps |

**Indexes:** unique `{normalizedName:1}` (schema `unique: true`), `{status:1, name:1}`.

**Serialized shapes**
- Admin list/detail/create/update: `toJSON()` → `{ id, name, normalizedName, description, imageUrl, imagePublicId, acceptedWasteExamples, pricePerKg, status, createdBy, createdAt, updatedAt }`. `GET /api/admin/categories/:id` wraps `{ category: { ...category, usageCount, isUsed } }`.
- Public: `{ id, name, description, imageUrl, acceptedWasteExamples, pricePerKg, status, createdAt, updatedAt }` (no `normalizedName`, `imagePublicId`, `createdBy`).

**Rules:** duplicate names rejected (409); used categories (referenced by any `collectionrequests.items.categoryId`) cannot be deleted (409) — deactivate instead; inactive categories cannot be selected in new requests; request items keep name/price snapshots.

---

## 4. `serviceareas` — model `ServiceArea`

Source: `src/modules/areas/area.model.ts`.

| Field | Type | Constraints / notes |
| --- | --- | --- |
| `_id` | ObjectId | serialized as `id` |
| `areaName` | string | required, trim, 2–120 chars |
| `normalizedName` | string | required, trim, normalized `areaName` |
| `cityOrDistrict` | string | required, trim, 2–120 chars |
| `description` | string | required, trim, 5–2000 chars |
| `status` | `ACTIVE \| INACTIVE` | default `ACTIVE` |
| `createdAt` / `updatedAt` | Date | timestamps |

**Indexes:** unique `{normalizedName:1, cityOrDistrict:1}`, `{status:1, areaName:1}`.

**Serialized shapes**
- Admin: `toJSON()` → `{ id, areaName, normalizedName, cityOrDistrict, description, status, createdAt, updatedAt }`. `GET /api/admin/areas/:id` wraps `{ area: { ...area, usageCount, isUsed } }`.
- Public (`GET /api/areas`): `{ id, areaName, cityOrDistrict, description, status, createdAt, updatedAt }` (active only).

**Rules:** duplicate `(normalizedName, cityOrDistrict)` rejected case-insensitively (409); same name allowed in a different city; used areas (referenced by `collectionrequests.pickup.areaId`) cannot be deleted — deactivate; customers can only request with an `ACTIVE` area.

---

## 5. `collectionrequests` — model `CollectionRequest`

Source: `src/modules/requests/collection-request.model.ts`. Uses a custom `toJSON` exposing `id`.

| Field | Type | Constraints / notes |
| --- | --- | --- |
| `_id` | ObjectId | `id` |
| `requestNumber` | string | required, **unique**, trim; format `{PREFIX}-YYYYMMDD-XXXXXX` where date is in `ANALYTICS_TIMEZONE` and suffix is random uppercase alphanumeric |
| `customerId` | ObjectId → user | required; always derived from the token |
| `assignedOperatorId` | ObjectId → user \| null | optional; set only by Admin approve/reassign; must be an active `OPERATOR` |
| `items` | embedded array (1–20, no duplicate `categoryId`) | `RequestItem[]` — see below |
| `pickup` | embedded object | `RequestPickup` — see below |
| `estimatedFee` | number | required, integer minor units ≥1; computed at creation = sum of estimated line fees using DB prices |
| `finalFee` | number \| undefined | integer minor units ≥1; computed at collection = sum of actual line fees using `savedUnitPrice` snapshots |
| `status` | `RequestStatus` | default `REQUESTED`; only changed through `transitionRequest` |
| `paymentStatus` | `PaymentStatus` | default `UNPAID`; separate from `status` |
| `rejectionReason` | string \| undefined | trim, ≤500; set on Admin reject |
| `collectionNotes` | string \| undefined | trim, ≤1000 |
| `collectionProofUrl` | string \| undefined | Cloudinary URL of verified `COLLECTION_PROOF` upload |
| `collectionProofPublicId` | string \| undefined | Cloudinary public id |
| `collectionDate` | Date \| undefined | date-only UTC midnight; defaults to today in `ANALYTICS_TIMEZONE` when collection is recorded |
| `timeline` | embedded array | `RequestTimelineEntry[]` — pushed atomically per status transition |
| `createdAt` / `updatedAt` | Date | timestamps |

### `RequestItem` (embedded, `_id: false`)

| Field | Type | Notes |
| --- | --- | --- |
| `categoryId` | ObjectId → WasteCategory | required |
| `categoryNameSnapshot` | string | required — category name at request time |
| `estimatedWeight` | number | required, integer grams `1..MAX_WEIGHT_GRAMS_PER_ITEM` |
| `actualWeight` | number | optional until collection; integer grams `1..MAX_WEIGHT_GRAMS_PER_ITEM` |
| `savedUnitPrice` | number | required, integer minor units per kg, `1..MAX_PRICE_PER_KG_MINOR` — snapshot of category price at creation |
| `description` | string | optional, trim ≤500 |
| `wasteImageUrl` | string | optional, URL (verified `WASTE_IMAGE` upload) |
| `imagePublicId` | string | optional, paired with `wasteImageUrl` |

### `RequestPickup` (embedded, `_id: false`)

| Field | Type | Notes |
| --- | --- | --- |
| `address` | string | required, trim 5–500 |
| `areaId` | ObjectId → ServiceArea | required, must be `ACTIVE` at creation |
| `city` | string | required, trim 2–120 |
| `preferredDate` | Date | required, date-only UTC midnight; must be `[today, today + MAX_ADVANCE_BOOKING_DAYS]` in `ANALYTICS_TIMEZONE` |
| `preferredTimeSlot` | `TimeSlot` | required |
| `instructions` | string | optional, trim ≤1000 |
| `confirmedDate` | Date \| undefined | date-only; set by Operator schedule |
| `confirmedTimeSlot` | `TimeSlot` \| undefined | set by Operator schedule |

### `RequestTimelineEntry` (embedded, `_id: false`)

`{ status: RequestStatus, at: Date, actorId?: string, actorRole?: string|null, note?: string }`. `actorRole` is `'SYSTEM'` for verified payment settlement (`actor: null`).

**Indexes:** unique `{requestNumber:1}`, `{customerId:1, createdAt:-1}`, `{assignedOperatorId:1, status:1, createdAt:-1}`, `{status:1, createdAt:-1}`, `{paymentStatus:1}`, `{'pickup.areaId':1}`, `{'items.categoryId':1}`, `{collectionDate:1}`, `{assignedOperatorId:1, status:1}`.

**Serialized shapes**
- List item / base: `{ id, requestNumber, customerId, assignedOperatorId, items: [{ categoryId, categoryName, categoryNameSnapshot, estimatedWeight, actualWeight, savedUnitPrice, estimatedLineFee, actualLineFee, description, wasteImageUrl }], pickup: { address, areaId, city, preferredDate, preferredTimeSlot, instructions, confirmedDate, confirmedTimeSlot }, estimatedFee, finalFee, status, paymentStatus, rejectionReason, collectionNotes, collectionProofUrl, collectionDate, createdAt, updatedAt }`. Line fees are derived on read (`null` for actual when not collected).
- List enrichment for `OPERATOR`/`ADMIN` viewers adds `customer: { id, name, phone }` and `assignedOperator: { id, name, phone, email? }` (email only for `ADMIN`); customers see neither.
- Detail (`GET .../:id`) adds `timeline: [{ status, at, actorId, actorRole, note }]`, `assignedOperator`, `recycling: { records: [{ id, categoryId, categoryName, actualWeight, recyclableWeight, nonRecyclableWeight, recyclingCenter: { id, name, location }|null, processingNotes, processingStatus, processedAt }], summary: { totalCategories, recordedCategories, processedCategories, allProcessed, totalRecyclableWeight, totalNonRecyclableWeight } }`. For non-customer viewers it also includes `customer`; admin detail additionally includes `payments[]` (see Payment).

---

## 6. `payments` — model `Payment`

Source: `src/modules/payments/payment.model.ts`. Uses custom `toJSON`.

| Field | Type | Constraints / notes |
| --- | --- | --- |
| `_id` | ObjectId | `id` |
| `requestId` | ObjectId → CollectionRequest | required |
| `customerId` | ObjectId → user | required |
| `transactionId` | string | required, trim, **unique**; generated server-side (`LW` + base36 timestamp + random hex) |
| `gatewaySessionId` | string | optional (SSLCommerz `sessionkey`) |
| `gatewayName` | string | enum `['SSLCOMMERZ']`, default `SSLCOMMERZ` |
| `amount` | number | required, integer minor units ≥1; always the stored `finalFee` |
| `currency` | string | required, uppercase, 3 chars (default from `SSLCOMMERZ_CURRENCY`) |
| `method` | string | optional, trim ≤60 (card type / gateway method from verification) |
| `status` | `PENDING \| PAID \| FAILED` | default `PENDING` |
| `gatewayValidationReference` | string | optional, trim (validated `val_id`) |
| `paidAt` | Date | set when verified PAID |
| `failureReason` | string | optional, trim ≤500 |
| `idempotencyKey` | string | required, **unique**; client header/body key or generated `auto_<uuid>` |
| `gatewayMetadata` | embedded object (`_id:false`) | `{ gatewayStatus?, validationStatus?, bankTransactionId?, storeId?, gatewayCurrency?, gatewayAmount?, riskLevel?, gatewayPageUrl? }` — sanitized non-sensitive metadata only (no card numbers/CVV) |
| `createdAt` / `updatedAt` | Date | timestamps |

**Indexes**
- `{transactionId:1}` unique (`uniq_payment_transaction_id`)
- `{idempotencyKey:1}` unique (`uniq_payment_idempotency_key`)
- `{gatewaySessionId:1}` unique, partial `{gatewaySessionId: {$type:'string'}}` (`uniq_payment_gateway_session`)
- `{requestId:1, status:1}` unique, partial `{status:'PAID'}` (`uniq_paid_payment_per_request`) — **at most one successful payment per request**
- `{requestId:1}` unique, partial `{status:'PENDING'}` (`uniq_pending_payment_per_request`) — at most one live attempt per request (distinct key pattern for MongoDB 4.4 compatibility)
- `{customerId:1, createdAt:-1}`, `{requestId:1, createdAt:-1}`

**Serialized shapes**
- `serializePayment`: `{ id, requestId, requestNumber?, transactionId, gatewayName, amount, currency, method, status, paidAt, createdAt, updatedAt }`.
- Customer detail: above + `gatewayValidationReference, failureReason, gatewayPageUrl, request: { id, requestNumber, status, paymentStatus, finalFee }`.
- Admin request detail `payments[]`: `{ id, transactionId, amount, currency, status, method, gatewayValidationReference, paidAt, failureReason, gatewayPageUrl, createdAt, updatedAt }`.

---

## 7. `recyclingrecords` — model `RecyclingRecord`

Source: `src/modules/recycling/recycling-record.model.ts`. Uses custom `toJSON`.

| Field | Type | Constraints / notes |
| --- | --- | --- |
| `_id` | ObjectId | `id` |
| `requestId` | ObjectId → CollectionRequest | required |
| `categoryId` | ObjectId → WasteCategory | required |
| `operatorId` | ObjectId → user | required — the assigned Operator who recorded it |
| `actualWeight` | number | required, integer grams `1..MAX_WEIGHT_GRAMS_PER_ITEM`; equals the request item's collected `actualWeight` |
| `recyclableWeight` | number | required, integer grams ≥0 |
| `nonRecyclableWeight` | number | required, integer grams ≥0 |
| `recyclingCenterId` | ObjectId → RecyclingCenter \| null | optional, must reference an `ACTIVE` center when provided |
| `processingNotes` | string | optional, trim ≤1000 |
| `processingStatus` | `PENDING \| PROCESSED` | default `PENDING`; only `PENDING→PROCESSED` allowed once recorded |
| `processedAt` | Date \| null | set when status becomes `PROCESSED`; default `null` |
| `createdAt` / `updatedAt` | Date | timestamps |

**Validation (schema `pre('validate')` + service):** exact integer arithmetic — `recyclableWeight + nonRecyclableWeight === actualWeight`; record `actualWeight` must equal the collected weight of the corresponding request item; categories must belong to the request; duplicate categories in one submission rejected (422).

**Indexes:** unique `{requestId:1, categoryId:1}` (`uniq_recycling_request_category`), `{operatorId:1}`, `{recyclingCenterId:1}`, `{processingStatus:1}`.

**Immutability rule:** once a record is `PROCESSED`, further submissions for it are accepted only if they are a no-op (same status and values); changing values or reverting to `PENDING` returns `409 CONFLICT`.

---

## 8. `recyclingcenters` — model `RecyclingCenter`

Source: `src/modules/recycling-centers/recycling-center.model.ts`. Minimal data source, no CRUD API.

| Field | Type | Constraints / notes |
| --- | --- | --- |
| `_id` | ObjectId | `id` |
| `name` | string | required, trim ≤160 |
| `normalizedName` | string | required, trim |
| `location` | string | required, trim ≤200 |
| `description` | string | optional, trim ≤1000 |
| `status` | `ACTIVE \| INACTIVE` | default `ACTIVE` |
| `isDemoData` | boolean | default `true` — seeded/config sample data, never presented as a verified partner |
| `createdAt` / `updatedAt` | Date | timestamps |

**Indexes:** unique `{normalizedName:1}`, `{status:1, name:1}`.

**Seeded demo records** (`scripts/lib/seed-data.ts`): `Mirpur Demo Recycling Hub`, `Dhanmondi Demo Material Recovery Point`, `Uttara Demo Recycling Depot` — all with `isDemoData: true`.

**Serialized** (`GET /api/recycling-centers`): `{ id, name, location, description, status, isDemoData }` (active only).

---

## 9. `notifications` — model `Notification`

Source: `src/modules/notifications/notification.model.ts`. Uses custom `toJSON`.

| Field | Type | Constraints / notes |
| --- | --- | --- |
| `_id` | ObjectId | `id` |
| `recipientId` | ObjectId → user | required; always derived from token/workflow |
| `type` | `NotificationType` | required enum |
| `title` | string | required, trim ≤160 |
| `message` | string | required, trim ≤1000 |
| `requestId` | ObjectId → CollectionRequest \| null | default `null` |
| `readAt` | Date \| null | default `null`; set when marked read |
| `createdAt` / `updatedAt` | Date | timestamps |

**Indexes:** `{recipientId:1, createdAt:-1}`, partial `{recipientId:1, readAt:1, createdAt:-1}` with `partialFilterExpression: { readAt: null }` named `unread_notifications_by_recipient`.

**Event → recipient map**

| Trigger | `type` | Recipients |
| --- | --- | --- |
| Customer creates request | `REQUEST_CREATED` | all active `ADMIN` users |
| Admin approves & assigns | `REQUEST_APPROVED` | Customer + assigned Operator |
| Admin rejects | `REQUEST_REJECTED` | Customer |
| Admin reassigns | `REQUEST_REASSIGNED` | Customer + new Operator |
| Customer or Admin cancels | `REQUEST_CANCELLED` | Customer, Admins (on customer cancel), previously assigned Operator (if any) |
| Operator schedules pickup | `PICKUP_SCHEDULED` | Customer |
| Operator records collection | `WASTE_COLLECTED` | Customer |
| Verified SSLCommerz payment settles | `PAYMENT_COMPLETED` | Customer |
| Operator completes request | `RECYCLING_COMPLETED` | Customer |

---

## 10. `uploadassets` — internal model `UploadAsset`

Source: `src/modules/uploads/upload-asset.model.ts`. Not a public resource; it records verified uploads so business records can prove ownership and purpose.

| Field | Type | Constraints / notes |
| --- | --- | --- |
| `_id` | ObjectId | `id` |
| `ownerId` | ObjectId → user | required; token user at upload time |
| `purpose` | `UploadPurpose` | required enum |
| `url` | string | required (Cloudinary `secure_url`) |
| `publicId` | string | required; Cloudinary `public_id` |
| `mimeType` | string | required, detected from magic bytes (`image/jpeg`, `image/png`, `image/webp`) |
| `bytes` | number | required, ≥1, ≤ `MAX_UPLOAD_SIZE_MB` |
| `originalName` | string | optional, sanitized trim ≤255 |
| `requestId` | ObjectId → CollectionRequest \| null | default `null`; required at upload for `COLLECTION_PROOF` (assigned Operator + APPROVED/SCHEDULED), otherwise linked to request items when claimed for `WASTE_IMAGE` |
| `consumedAt` | Date \| null | default `null`; set when claimed by a business record |
| `createdAt` / `updatedAt` | Date | timestamps |

**Indexes:** unique `{publicId:1}`, `{ownerId:1, purpose:1}`, `{requestId:1}`.

**Claim rule** (`claimUploadAsset` in `src/modules/uploads/upload-asset.service.ts`): the referenced `imageUrl` / `collectionProofUrl` must match a stored asset with the same `publicId`, `ownerId`, `purpose` (and matching `requestId` for collection proofs); otherwise `422 VALIDATION_ERROR`. The claim is an atomic conditional update (`findOneAndUpdate` matching `consumedAt: null`, setting `consumedAt`) so concurrent requests cannot reuse one upload; `releaseUploadAsset` clears the claim on a failed non-transactional category/profile write. This blocks attaching arbitrary external URLs.

**Cloudinary folder per purpose:** `CATEGORY_IMAGE → loopwise/categories`, `PROFILE_IMAGE → loopwise/profiles`, `WASTE_IMAGE → loopwise/waste`, `COLLECTION_PROOF → loopwise/collection-proofs`.

---

## 11. Relationship diagram

```mermaid
erDiagram
    USER ||--o{ COLLECTION_REQUEST : "customerId (customer)"
    USER ||--o{ COLLECTION_REQUEST : "assignedOperatorId (operator)"
    USER ||--o{ PAYMENT : "customerId"
    USER ||--o{ RECYCLING_RECORD : "operatorId"
    USER ||--o{ NOTIFICATION : "recipientId"
    USER ||--o{ UPLOAD_ASSET : "ownerId"
    WASTE_CATEGORY ||--o{ COLLECTION_REQUEST_ITEM : "categoryId"
    WASTE_CATEGORY ||--o{ RECYCLING_RECORD : "categoryId"
    SERVICE_AREA ||--o{ COLLECTION_REQUEST : "pickup.areaId"
    COLLECTION_REQUEST ||--o{ PAYMENT : "requestId"
    COLLECTION_REQUEST ||--o{ RECYCLING_RECORD : "requestId"
    COLLECTION_REQUEST ||--o{ NOTIFICATION : "requestId"
    RECYCLING_CENTER ||--o{ RECYCLING_RECORD : "recyclingCenterId"
    UPLOAD_ASSET ||--o| COLLECTION_REQUEST : "requestId (proof/waste)"
```

## 12. Data integrity notes

- **Request deletion** is only permitted while the request is `REQUESTED`, `CANCELLED`, or `REJECTED` and has no payments and no recycling records and no recorded collection; otherwise `409 CONFLICT` (history preserved).
- **Operator deletion** is only permitted with zero assigned requests and zero recycling records; otherwise deactivate (`PATCH isActive=false`), which also removes auth sessions and blocks new sign-ins.
- **Category/Area deletion** is only permitted when no collection request references them.
- **Name/price snapshots** on request items mean later category edits never change historical fees.
- Money and weights are safe integers end-to-end; `toObjectId`/`isValidObjectIdString` validate identifiers before DB use; all search terms are regex-escaped.
