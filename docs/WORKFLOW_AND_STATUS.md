# LOOPWISE Backend — Workflow, Statuses & Transitions

> Single source of truth for status values, allowed transitions, actor/role rules, server-side fee calculation, payment settlement and the audit timeline.

## 1. Exact status enums

```ts
REQUEST_STATUSES = ['REQUESTED','APPROVED','REJECTED','SCHEDULED','COLLECTED','AWAITING_PAYMENT','PAID','COMPLETED','CANCELLED']
PAYMENT_STATUSES = ['UNPAID','PENDING','PAID','FAILED']            // CollectionRequest.paymentStatus
PAYMENT_RECORD_STATUSES = ['PENDING','PAID','FAILED']             // Payment.status
RECYCLING_PROCESSING_STATUSES = ['PENDING','PROCESSED']           // RecyclingRecord.processingStatus
```

`CollectionRequest.status` and `CollectionRequest.paymentStatus` are **independent fields** and must never be conflated. `paymentStatus` starts `UNPAID`, becomes `PENDING` when an SSLCommerz session is initiated, `PAID` only when the gateway validates a successful payment, and `FAILED` when an attempt fails/expires/is cancelled (it stays `FAILED` on the request until a retry creates a new `PENDING` attempt, and becomes `PAID` only after verification).

## 2. State machine

```mermaid
stateDiagram-v2
    [*] --> REQUESTED: Customer creates (POST /api/customer/requests)
    REQUESTED --> APPROVED: Admin approve + assign active Operator
    REQUESTED --> REJECTED: Admin reject (reason required)
    REQUESTED --> CANCELLED: Customer or Admin cancel
    APPROVED --> SCHEDULED: Assigned Operator schedules pickup
    APPROVED --> REJECTED: Admin reject (reason required)
    APPROVED --> CANCELLED: Customer or Admin cancel
    APPROVED --> APPROVED: Admin reassigns Operator (timeline note)
    SCHEDULED --> SCHEDULED: Admin reassigns Operator (timeline note)
    SCHEDULED --> COLLECTED: Assigned Operator records actual weights
    COLLECTED --> AWAITING_PAYMENT: Immediate, same transaction (final fee computed)
    AWAITING_PAYMENT --> PAID: Verified SSLCommerz payment (system)
    PAID --> COMPLETED: Assigned Operator completes after all categories PROCESSED
    REJECTED --> [*]
    CANCELLED --> [*]
    COMPLETED --> [*]
```

Notes:
- `COLLECTED` is a transient state inside the collection transaction: `SCHEDULED → COLLECTED → AWAITING_PAYMENT` happen atomically, both transitions are pushed to the timeline, and the client sees `AWAITING_PAYMENT` with `finalFee` set.
- No transitions are allowed out of `REJECTED`, `CANCELLED`, or `COMPLETED`.
- `PAID → COMPLETED` is the only operator transition allowed from `PAID`; recycling records may only be created/modified while the request is `PAID`.

## 3. Central transition service

`src/modules/requests/request-transition.service.ts` — `transitionRequest(params)`:

```ts
transitionRequest({
  requestId, from: RequestStatus | RequestStatus[], to: RequestStatus,
  actor: { id, role } | null,        // null only for trusted system transitions (verified payment)
  set,                                // extra fields set atomically (e.g. pickup.confirmedDate, finalFee, assignedOperatorId)
  note,                               // timeline note
  match,                              // extra atomic filter (e.g. { assignedOperatorId })
  session,                            // optional MongoDB transaction session
})
```

- Executes a **single conditional atomic update**:
  `findOneAndUpdate({ _id, status: { $in: from }, ...match }, { $set: { ...set, status: to, updatedAt }, $push: { timeline: { status: to, at, actorId, actorRole, note } } })`.
- If no document matches: reloads the request; if missing → `404 NOT_FOUND`; if `match.assignedOperatorId` no longer matches the actor → `404` (do not leak state); otherwise → `409 INVALID_TRANSITION` with `{ currentStatus, requestedStatus, allowedFrom }`.
- Every workflow status change in the codebase uses this function or (for the payment session attempt, which is a payment-record-only change) is performed in `payment.service.ts` with a conditional update. Assigning/reassigning an operator updates the `assignedOperatorId` and appends a timeline entry atomically without changing status.
- **No generic PATCH route can set `status`, `paymentStatus`, `finalFee`, `assignedOperatorId`, `rejectionReason`, or any privileged field.** All bodies are strict Zod objects; unknown keys → `422 VALIDATION_ERROR`.

## 4. Transition table (actor, role, ownership, preconditions, effects, notifications)

| Transition | Endpoint | Actor (role) | Ownership / match | From | Preconditions / validation | Fields set | Notifications |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Create → `REQUESTED` | `POST /api/customer/requests` | Customer | `customerId` from token | — | 1–20 distinct categories, all `ACTIVE`; integer estimated weights `1..1,000,000` g; `ACTIVE` area; date-only `preferredDate` within `[today, today + MAX_ADVANCE_BOOKING_DAYS]` in `ANALYTICS_TIMEZONE`; `preferredTimeSlot` enum; optional waste image must be a claimed `WASTE_IMAGE` upload | `requestNumber`, `items[]` snapshots, `pickup`, `estimatedFee` (DB prices), `status=REQUESTED`, `paymentStatus=UNPAID`, first timeline entry | `REQUEST_CREATED` → all active Admins |
| Approve & assign → `APPROVED` | `PATCH /api/admin/requests/:id/approve` | Admin | — | `REQUESTED` | `operatorId` must exist, have role `OPERATOR`, and be active | `assignedOperatorId`, status | `REQUEST_APPROVED` → Customer + assigned Operator |
| Reject → `REJECTED` | `PATCH /api/admin/requests/:id/reject` | Admin | — | `REQUESTED`, `APPROVED` | `reason` required (3–500 chars) | `rejectionReason`, status | `REQUEST_REJECTED` → Customer |
| Reassign → same status | `PATCH /api/admin/requests/:id/reassign` | Admin | — | `APPROVED`, `SCHEDULED` | `operatorId` active `OPERATOR`; conditional update on current status; timeline note appended | `assignedOperatorId` | `REQUEST_REASSIGNED` → Customer, new Operator, previous Operator (if different) |
| Admin cancel → `CANCELLED` | `PATCH /api/admin/requests/:id/cancel` | Admin | — | `REQUESTED`, `APPROVED`, `SCHEDULED` | Optional `reason` (3–500) | status (+ timeline note) | `REQUEST_CANCELLED` → Customer + assigned Operator (if any) |
| Customer cancel → `CANCELLED` | `PATCH /api/customer/requests/:id/cancel` | Customer | `customerId` = token (else 404) | `REQUESTED`, `APPROVED`, `SCHEDULED` | Optional `reason` (3–500); not allowed after collection begins | status (+ timeline note) | `REQUEST_CANCELLED` → active Admins + assigned Operator (if any) |
| Schedule → `SCHEDULED` | `PATCH /api/operator/requests/:id/schedule` | Operator (assigned) | `assignedOperatorId` = token | `APPROVED` | `confirmedDate` date-only, not in the past (timezone-aware); `confirmedTimeSlot` enum | `pickup.confirmedDate`, `pickup.confirmedTimeSlot`, status | `PICKUP_SCHEDULED` → Customer |
| Record collection → `COLLECTED` → `AWAITING_PAYMENT` | `PATCH /api/operator/requests/:id/collection` | Operator (assigned) | `assignedOperatorId` = token | `SCHEDULED` (atomic `SCHEDULED→COLLECTED`, then `COLLECTED→AWAITING_PAYMENT`) | `items[]` must contain **exactly** the requested categories with integer `actualWeight ≥ 1`; no unrequested/duplicate/missing categories; optional `collectionDate` date-only ≤ today (defaults to today in `ANALYTICS_TIMEZONE`); optional proof must be a claimed `COLLECTION_PROOF` upload bound to this request; final fee computed from **saved unit prices** | item `actualWeight`, `collectionDate`, `collectionNotes`, proof URL/publicId, `finalFee`, status `AWAITING_PAYMENT`; `paymentStatus` stays `UNPAID` | `WASTE_COLLECTED` → Customer (includes final fee) |
| Payment session | `POST /api/payments/:requestId/session` | Customer (owner) | `customerId` = token (else 404) | (request stays `AWAITING_PAYMENT`) | Request status `AWAITING_PAYMENT`; `finalFee` exists; not already paid; no live `PENDING` attempt (stale ones past `PAYMENT_SESSION_TTL_MINUTES` are expired to `FAILED`); idempotency key optional (header `Idempotency-Key` or body `idempotencyKey`) | New `Payment` `PENDING` with server-generated `transactionId`, amount = stored `finalFee`, currency = `SSLCOMMERZ_CURRENCY`; request `paymentStatus=PENDING` | — (receipt notification happens after verification) |
| Payment verified → `PAID` | `POST /api/payments/sslcommerz/{success,ipn}` (called by gateway; browser redirect alone never marks paid) | System (`actor: null`, timeline role `SYSTEM`) inside settlement transaction | Payment looked up by `tran_id`; amount/currency/store/tran/session validated via SSLCommerz validator API | `AWAITING_PAYMENT` | `Payment.status` `PENDING` or `FAILED`; validator returns `VALID`/`VALIDATED` with matching `tran_id`, amount (decimal→minor exact), currency, store_id, sessionKey | `Payment.status=PAID`, `paidAt`, `gatewayValidationReference`, sanitized metadata; request `status=PAID`, `paymentStatus=PAID` | `PAYMENT_COMPLETED` → Customer (inside transaction) |
| Payment failed / cancelled / expired | `POST /api/payments/sslcommerz/{fail,cancel}`, `ipn`, stale expiry on next session | Gateway / system | Payment looked up by `tran_id`, store_id checked when present | (attempt only) | Only transitions that payment attempt `PENDING → FAILED` (never touches a `PAID` attempt; never changes request `status`) | `Payment.status=FAILED`, `failureReason`; request `paymentStatus` `PENDING → FAILED` | — |
| Recycling records (no status change) | `PATCH /api/operator/requests/:id/recycling` | Operator (assigned) | `assignedOperatorId` = token | request must be `PAID` | `records[]` non-empty, distinct categories all belonging to request; `recyclableWeight + nonRecyclableWeight === actual collected weight` for each category; optional `actualWeight` must equal collected weight; optional `recyclingCenterId` must be `ACTIVE`; `processingStatus` enum `PENDING|PROCESSED` (defaults to existing or `PENDING`); processed records immutable (same values accepted idempotently, any change/revert → `409 CONFLICT`); all-or-nothing validation + transaction | Upserts `RecyclingRecord` per request/category; sets `processedAt` when `PROCESSED` | — |
| Complete → `COMPLETED` | `PATCH /api/operator/requests/:id/complete` | Operator (assigned) | `assignedOperatorId` = token | `PAID` | Every requested category has a `RecyclingRecord`; all records `PROCESSED`; each record's `actualWeight` equals collected weight and sums reconcile (`totalCollected === totalRecorded`) | status (`timeline` note) | `RECYCLING_COMPLETED` → Customer |
| Delete request | `DELETE /api/admin/requests/:id` | Admin | — | any | Allowed only when no `collectionDate`, no `actualWeight`, status not in `AWAITING_PAYMENT/PAID/COMPLETED`, and zero Payment/RecyclingRecord docs; otherwise `409` | document removed | — |

## 5. Payment flows in detail

### 5.1 Session creation (`POST /api/payments/:requestId/session`)

1. `paymentSessionLimiter` (per IP, 15 min) → `authenticate` → `requireActiveUser` → `requirePasswordChanged` → `requireRole('CUSTOMER')` → strict validation (`requestId` ObjectId; optional body `idempotencyKey` 8–100 chars; optional `Idempotency-Key` header must agree with body when both given).
2. Ownership: request must exist and `customerId` equals token user, else `404`.
3. State: if request `status` is `PAID`/`COMPLETED` or `paymentStatus === 'PAID'` → `409 CONFLICT` "already been paid"; if status is not `AWAITING_PAYMENT` → `409 INVALID_TRANSITION`; missing `finalFee` → `409`.
4. Expire stale attempts: any `PENDING` payment for this request older than `PAYMENT_SESSION_TTL_MINUTES` is marked `FAILED` and request `paymentStatus` moved to `FAILED` when it was `PENDING`.
5. Client idempotency key: if a payment with that `idempotencyKey` already exists: same owner+request and still `PENDING` → return existing payment + `gatewayPageUrl` (`reused: true`, HTTP 200); used for another request/customer → `409`; already `PAID` → `409`; `FAILED` → `409` (use a new key).
6. If a live `PENDING` attempt exists → `409 PAYMENT_PENDING` with its `paymentId`, `transactionId`, `gatewayPageUrl`.
7. Gateway configured? If SSLCommerz credentials missing → `503 SERVICE_UNAVAILABLE`.
8. **Transaction 1**: create `Payment` `{ status: PENDING, amount: request.finalFee, currency: SSLCOMMERZ_CURRENCY, transactionId, idempotencyKey, gatewayMetadata: { gatewayStatus:'INITIATED' } }` and set request `paymentStatus: PENDING` (only while request is `AWAITING_PAYMENT`). Duplicate-key races (double click / concurrent requests) are converted into `PAYMENT_PENDING`/idempotent responses.
9. **Gateway initiation (outside DB transaction)**: `sslcommerzClient.initSession` POSTs to `{sandbox|live}/gwprocess/v4/api.php` with `tran_id`, `total_amount` as decimal string, `currency`, `success_url = ${BACKEND_URL}/api/payments/sslcommerz/success`, `fail_url = .../fail`, `cancel_url = .../cancel`, `ipn_url = .../ipn`, customer name/email/phone/address/city and product info.
10. Failure: mark the attempt `FAILED` (with a short reason), set request `paymentStatus=FAILED` if still `PENDING`, respond `502 PAYMENT_GATEWAY_ERROR` so the customer can retry. Success: store `gatewaySessionId` (sessionkey) and `gatewayMetadata.gatewayPageUrl`; respond `201 { success:true, data:{ payment, gatewayPageUrl, reused:false } }`.

### 5.2 Gateway callbacks

| Route | Source | Behaviour |
| --- | --- | --- |
| `POST /api/payments/sslcommerz/success` | Browser redirect from gateway | **Never trusted.** Reads `tran_id` + `val_id` from body, validates via validator API, settles if valid; always redirects 302 to `${FRONTEND_URL}/payment/success?...` or `/payment/failed?reason=...`. |
| `POST /api/payments/sslcommerz/fail` | Browser redirect | Marks a `PENDING` attempt `FAILED` (only if `store_id` matches when present); 302 to `/payment/failed?reason=failed`. Never pays; never downgrades a `PAID` attempt. |
| `POST /api/payments/sslcommerz/cancel` | Browser redirect | Same as fail but reason `cancelled`; 302 to `/payment/cancelled?reason=cancelled`. |
| `POST /api/payments/sslcommerz/ipn` | Server-to-server IPN | If `val_id` present → verify & settle like success; else if `status` is `FAILED`/`CANCELLED`/`CANCELED`/`UNATTEMPTED`/`EXPIRED` → mark attempt failed/cancelled. **Always** responds `200 { success:true, message:'IPN processed', data:{ received:true } }` even for malformed/unknown payloads so SSLCommerz does not retry unboundedly. |

Redirect query parameters: `requestId`, `transactionId`, `reason` (for failure), all URL-encoded and truncated to 200 chars. Callback bodies are accepted as form-encoded or JSON; missing/invalid tokens are logged without secrets.

### 5.3 Server-side verification (`processSuccessfulCallback`)

1. Require `tran_id`; find `Payment` by `transactionId`. Unknown → no-op failure outcome (`unknown_transaction`).
2. If payment already `PAID` → return `{ ok: true, alreadyProcessed: true }` (idempotent; safe for callback/IPN replays/concurrency).
3. Require `val_id`; call `GET {host}/validator/api/validationserverAPI.php?val_id=...&store_id=...&store_passwd=...&format=json`.
4. If the validator request itself fails (network/HTTP/parse) → keep the attempt `PENDING` (IPN can retry) and report failure redirect.
5. Validate: `status ∈ {VALID, VALIDATED}`; `tran_id === payment.transactionId`; `amount` parsed exactly as decimal → minor units equals `payment.amount`; currency matches; `store_id` matches configured store when present; `sessionkey` matches stored `gatewaySessionId` when both present. Any mismatch → mark attempt `FAILED` with human-readable reasons (never marks request paid).
6. **Settlement transaction**:
   - reload payment + request in session;
   - if payment already `PAID` → idempotent success;
   - if request already `PAID`/`COMPLETED` or `paymentStatus === 'PAID'` → conflict refusal;
   - conditional update `Payment` `{_id, status: {$in:['PENDING','FAILED']}}` → `PAID`, `paidAt`, `gatewayValidationReference`, sanitized gateway metadata, unset `failureReason`;
   - `transitionRequest(AWAITING_PAYMENT → PAID, actor:null, session)` setting `paymentStatus:'PAID'`;
   - insert `PAYMENT_COMPLETED` notification for the customer in the same session.
7. Duplicate-key/unique-index conflicts (e.g. a concurrent callback won the race) are re-checked: if the payment is now `PAID` → idempotent success; otherwise a safe failure outcome.

**Retry after failure:** a `FAILED` attempt does not block a new session. A customer may call `POST /api/payments/:requestId/session` again (new `idempotencyKey` or none) and receive a new `transactionId`/session while the request remains `AWAITING_PAYMENT`. A late valid callback/IPN for a `FAILED` attempt is also settled because settlement accepts `PENDING` or `FAILED` origins (the `PENDING` unique partial index allows at most one live attempt, and the `PAID` index enforces at most one successful payment per request).

## 6. Money & weight rules

- **Integer minor units (poisha).** BDT `1.00 = 100`. All stored money fields are integers. Decimal strings only appear at the SSLCommerz boundary (`minorUnitsToDecimalString` → e.g. `"120.50"`; `decimalStringToMinorUnits` for verification).
- **Line fee:** `ceil(weightGrams * pricePerKgMinor / 1000)` using BigInt arithmetic (`src/common/utils/money.ts`). One rounding per line, rounded **up** to the next poisha; `sumLineFees` sums line fees and requires a safe positive integer.
- **Estimated fee** at creation uses `items[].estimatedWeight × category.pricePerKg` (current DB price) and snapshots that price as `savedUnitPrice`.
- **Final fee** at collection uses `items[].actualWeight × items[].savedUnitPrice`. Current category prices, operator-entered fees, or any client-supplied amount are never used. `pricePerKg` must be ≥ 1 minor unit, so payable amounts are positive.
- **Weights** are integer grams `1..1,000,000` for actual/estimated weights; `0` allowed for recycling split weights. No floating-point weights. Recycling reconciliation is exact (`recyclable + nonRecyclable === actualWeight`).
- **Collection date** is stored date-only UTC midnight (`collectionDate`), defaulting to today in `ANALYTICS_TIMEZONE`; analytics groups by this date. **Revenue** is grouped by `Payment.paidAt` (the verification timestamp), only for `Payment.status === 'PAID'`.
- **Collected waste analytics** only counts actual collected weights (`items.actualWeight`) on requests in `AWAITING_PAYMENT`, `PAID`, `COMPLETED`. **Recycled/non-recycled** only counts `RecyclingRecord`s with `processingStatus === 'PROCESSED'`.

## 7. Operator temporary-password gate

Operators created by Admin receive a temporary password (`mustChangePassword=true`, sessions removed after provisioning). Until they change it via Better Auth (`POST /api/auth/change-password`), every business API returns `403 FORBIDDEN` with `errors: [{ reason: 'PASSWORD_CHANGE_REQUIRED' }]` from `requirePasswordChanged`; only `GET /api/auth/me`, Better Auth endpoints and the AI endpoint gate consistently (AI/analytics/uploads/notifications all return the same 403). The `account.update.after` hook clears `mustChangePassword` once the password is set; the next requests succeed.

## 8. Audit timeline

Every transition adds `{ status, at, actorId, actorRole, note }` to `CollectionRequest.timeline[]` atomically with the state change. The timeline is returned by all request detail endpoints (customer, operator, admin) and is never writable from client input. Payment attempts also retain their own audit fields (`transactionId`, `gatewayValidationReference`, `paidAt`, `failureReason`, sanitized `gatewayMetadata`) and are listed in admin request detail.
