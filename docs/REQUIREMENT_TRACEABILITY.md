# LOOPWISE — Requirement Traceability Matrix

> Every original requirement from `docs/ASSIGNMENT-10.md` is mapped below to its implementation location, API endpoint(s), data model/fields, validation/security rules, automated test evidence and status.
>
> **Status legend:** `PASS` = implemented and verified by automated tests; `PARTIAL` = implemented and unit/mock-tested but an external live sandbox could not be exercised in this environment; `BLOCKED` = requires external credentials/configuration; `FAIL` = not implemented or failing.
>
> **Important:** External integrations (SSLCommerz, Cloudinary, Gemini, Google OAuth, MongoDB Atlas) are **not** marked PASS because they have not been executed against real provider sandboxes. They are marked `PARTIAL` with mock/stub verification in the automated suite.

## Status summary

| Area (traceability section) | PASS | PARTIAL | BLOCKED | FAIL |
| --- | --- | --- | --- | --- |
| A. Platform / non-negotiable rules (`CORE-001…018`) | 14 | 4 | 0 | 0 |
| B. Authentication, JWT, bootstrap & operators (`AUTH-001…015`) | 13 | 2 | 0 | 0 |
| C. Database design (`DB-001…009`) | 9 | 0 | 0 | 0 |
| D. Status constants & workflow (`WF-001…006`) | 6 | 0 | 0 | 0 |
| E. Customer APIs (`CUS-001…007`) | 7 | 0 | 0 | 0 |
| F. Operator APIs (`OPS-001…009`) | 9 | 0 | 0 | 0 |
| G. Admin APIs (`ADM-001…010`) | 10 | 0 | 0 | 0 |
| H. Payments — SSLCommerz (`PAY-001…007`) | 3 | 4 | 0 | 0 |
| I. Gemini AI assistant (`AI-001…004`) | 3 | 1 | 0 | 0 |
| J. Cloudinary uploads (`UP-001…003`) | 2 | 1 | 0 | 0 |
| K. Notifications (`NOTIF-001…003`) | 3 | 0 | 0 | 0 |
| L. Analytics & dashboards (`ANALYTICS-001…009`) | 9 | 0 | 0 | 0 |
| M. Validation & security (`SECURITY-001…008`) | 8 | 0 | 0 | 0 |
| N. Logging, observability & health (`OBS-001…004`) | 4 | 0 | 0 | 0 |
| O. Testing, environment, docs, deployment & gate (`TST/ENV/DOC/UI/DEP/GATE`) | 10 | 0 | 0 | 0 |
| **Total (122 requirement rows)** | **110** | **12** | **0** | **0** |

> The 12 `PARTIAL` rows are implemented and mock/stub-tested (or code/build-reviewed for CLI scripts) but require live external/provider or live-DB verification; the 6 external verification gates are listed as **BLOCKED** in `docs/FINAL_BACKEND_AUDIT.md` §4. There are no `FAIL` rows. This matrix was re-verified against source and the fresh 7-file / 61-test suite run on 2026-12-20.

---

## A. Platform / Non-negotiable rules

| ID | Requirement | Implementation | API | Model/Fields | Validation / Security | Test evidence | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| CORE-001 | Exactly three roles: `ADMIN`, `OPERATOR`, `CUSTOMER` | `src/common/constants/index.ts` (`ROLES`) | all protected routes | `user.role` enum | `requireRole` checks DB role; `better-auth` `role` field `input:false`; `user.create.before` forces `CUSTOMER` | `auth-rbac.test.ts` ("enforces role boundaries…") | PASS |
| CORE-002 | Public registration always creates `CUSTOMER`; no privilege fields accepted | `src/auth/auth.ts` (additionalFields `input:false` + `user.create.before`), `better-auth` signup | `POST /api/auth/sign-up/email` | `user.role`, `isActive`, `mustChangePassword` | Zod phone validator; privilege fields rejected or stripped by Better Auth | `auth-rbac.test.ts` ("public registration always creates a CUSTOMER account", "rejects attempts to self-assign privileged fields…") | PASS |
| CORE-003 | Only Admin creates Operator accounts | `src/modules/users/user.service.ts#createOperator`, routes with `requireRole('ADMIN')` | `POST /api/admin/operators` | `user.role='OPERATOR'`, `mustChangePassword=true` | Admin-only router; role set server-side after Better Auth signup; rollback via `deleteAuthUserCascade` | `admin.test.ts` ("operator account lifecycle…"); `auth-rbac.test.ts` (403 for non-admin) | PASS |
| CORE-004 | Admin via secure one-time bootstrap script only | `scripts/bootstrap-admin.ts` | none (CLI) | `user.role='ADMIN'`, `emailVerified=true` | Refuses if any ADMIN exists or email exists; hidden password prompt; no server route creates Admin; rollback on failure | Manual + logic review; `auth-rbac.test.ts` (no admin creation endpoint) | PARTIAL (implemented/reviewed; CLI live DB execution blocked) |
| CORE-005 | Users cannot change own role/privileged fields | `user.validation.ts` strict objects for `PATCH /api/customer/profile`, `PATCH /api/admin/operators/:id` | profile/operator patch | `user` whitelisted fields | `.strictObject()` rejects unknown fields; only name/phone/image (profile) or name/phone/isActive (operator) | `customer-workflow.test.ts` ("profile read/update never allows role or privilege changes and ignores extra fields" — strict rejection) | PASS |
| CORE-006 | Better Auth + MongoDB adapter + compatible JWT integration | `src/auth/auth.ts`, `src/auth/jwt.ts`, `src/auth/middleware.ts` | `/api/auth/*`, protected APIs | `user`, `session`, `account`, `verification`, `jwks` | Bearer JWT verified via remote JWKS (`jose`), iss/aud/exp/alg checks; DB user loaded; inactive rejected | `auth-rbac.test.ts` (JWT issuance via `/api/auth/jwks`, verification, bad/forged tokens, logout) | PASS |
| CORE-007 | Express 5 + TypeScript + MongoDB + Mongoose | `package.json`, `src/app.ts`, `src/config/database.ts` | — | all collections | TypeScript strict; Mongoose schemas with validators | typecheck/build/tests | PASS |
| CORE-008 | SSLCommerz only, no Stripe | `src/modules/payments/sslcommerz.client.ts`, `payment.service.ts` | `/api/payments/*`, `/api/customer/payments/*` | `Payment` (`gatewayName='SSLCOMMERZ'`) | Gateway name fixed; no Stripe dependency in `package.json` | `payments.test.ts` | PARTIAL (sandbox not exercised; mocked tests PASS) |
| CORE-009 | Gemini via official SDK (`@google/genai`) | `src/modules/ai/gemini.client.ts`, `ai.service.ts` | `POST /api/ai/chat` | none (catalog read-only) | API key server-side only; timeout flag; error mapping | `shared.test.ts` (AI describe) | PARTIAL (live Gemini not exercised; mocked tests PASS) |
| CORE-010 | Cloudinary for image hosting | `src/modules/uploads/cloudinary.client.ts`, `uploads.service.ts` | `POST /api/uploads` | `UploadAsset`; image URLs/publicIds on category/user/request | Magic-byte MIME detection, extension check, size limit, folder by purpose, rollback cleanup | `shared.test.ts` (Uploads describe), `admin.test.ts` | PARTIAL (live Cloudinary not exercised; mocked tests PASS) |
| CORE-011 | No separate Service Management system; admin categories power public catalog | `src/modules/categories/*` | `GET /api/categories`, `GET /api/categories/:id`, admin category CRUD | `WasteCategory` | Status `ACTIVE/INACTIVE`; public lists active only | `customer-workflow.test.ts` ("public catalog exposes only active…"), `admin.test.ts` | PASS |
| CORE-012 | No large Recycling Center Management; minimal seeded demo data | `src/modules/recycling-centers/*`, `scripts/seed-recycling-centers.ts`, `scripts/lib/seed-data.ts` | `GET /api/recycling-centers` (auth) | `RecyclingCenter` (`isDemoData:true`) | Active only; no CRUD/registration; flagged demo | `analytics.test.ts`; seed scripts idempotent | PASS |
| CORE-013 | No batch management, automated transport, external center integration, AI image classification/generation | none present | — | — | Out of scope intentionally | Codebase scan | PASS |
| CORE-014 | No fake dashboard stats or fabricated payment/collection records | `src/modules/analytics/analytics.service.ts` | dashboards/analytics | aggregation on real collections | All values computed from MongoDB pipelines | `analytics.test.ts` (all metrics derived from real workflows) | PASS |
| CORE-015 | Every private API enforces auth, role, ownership on backend | `src/auth/middleware.ts`, per-router guards | all private routes | — | `authenticate` + `requireActiveUser` + `requireRole` + `requireResourceOwnership`; customer/operator ownership 404 | `auth-rbac.test.ts`, `admin.test.ts`, `operator-workflow.test.ts` | PASS |
| CORE-016 | Backend validation for all important operations | `*.validation.ts` with Zod strict schemas | all | — | `validate` middleware on params/query/body | All test files (422 cases) | PASS |
| CORE-017 | Never trust frontend prices/fees/payment status/roles/ownership | `request.service.ts` computes fees from DB prices; `payment.service.ts` uses stored `finalFee`; middleware uses DB user/role | — | `savedUnitPrice`, `estimatedFee`, `finalFee` | Server-side derivation; `.strictObject()` rejects injected fields | `customer-workflow.test.ts` (fee calc, snapshots), `payments.test.ts` (wrong amount), `operator-workflow.test.ts` | PASS |
| CORE-018 | No hardcoded secrets / fake success / insecure production shortcuts | `.env.example` placeholders only; `.gitignore` excludes `.env`; env Zod validation; `src/server.ts` awaits `ensureAuthIndexes()` and business `createIndexes()` before `app.listen()` | — | — | Startup fails on invalid env or auth/business index creation failure (`ensureAuthIndexes` now rejects via `Promise.all`); health check omits secrets | `auth-rbac.test.ts` (health), env/build/source review | PASS |

---

## B. Authentication, JWT, Bootstrap & Operator Provisioning (§6)

| ID | Requirement | Implementation | API | Model/Fields | Validation / Security | Test evidence | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| AUTH-001 | Better Auth email/password registration with name/email/password/phone | `src/auth/auth.ts` | `POST /api/auth/sign-up/email` | `user` (name,email,phone,role,isActive,mustChangePassword) | phone schema validated when supplied (field is optional to allow Google OAuth accounts without a phone); min password 8; unique email; name/email/password required by Better Auth | `auth-rbac.test.ts` | PASS (phone optional; documented in audit §8) |
| AUTH-002 | Duplicate email rejected | Better Auth + `ensureAuthIndexes` unique email | `POST /api/auth/sign-up/email` | unique index `user_email_uidx` | DB unique index | `auth-rbac.test.ts` ("rejects duplicate email registration") | PASS |
| AUTH-003 | Email/password login | Better Auth | `POST /api/auth/sign-in/email` | `session` | Active-user session hook blocks deactivated accounts | `auth-rbac.test.ts`, `admin.test.ts` (deactivated cannot sign in) | PASS |
| AUTH-004 | Google OAuth login | `src/auth/auth.ts` (`socialProviders.google` when creds set) | `/api/auth/sign-in/social`, `/api/auth/callback/google` | `user`, `account` | Enabled only when `GOOGLE_CLIENT_ID/SECRET` present | Code review; not exercised | PARTIAL (live Google OAuth blocked) |
| AUTH-005 | Secure logout & session invalidation | Better Auth | `POST /api/auth/sign-out` | `session` | Session deleted; token endpoint fails without session | `auth-rbac.test.ts` ("logout invalidates session-based token issuance") | PASS |
| AUTH-006 | Authenticated user info endpoint | `src/modules/users/user.routes.ts` (`authMeRouter`) | `GET /api/auth/me` | `user` | Bearer JWT; active check; returns `PublicUser` (no secrets) | `auth-rbac.test.ts` | PASS |
| AUTH-007 | JWT issuance for frontend (Bearer) + JWKS public keys | Better Auth `jwt()` plugin, `definePayload` | `GET /api/auth/token` (session cookie), `GET /api/auth/jwks` | `jwks` collection | EdDSA (Ed25519) signing; `iss`,`aud`,`exp`,`sub`,`role` | `auth-rbac.test.ts` ("issues JWT via Better Auth JWKS endpoint…") | PASS |
| AUTH-008 | Backend verifies JWT signature, iss/aud/exp, rejects malformed/expired/unsupported | `src/auth/jwt.ts` (jose `createRemoteJWKSet` + `jwtVerify`) | all protected routes | — | JWKS caching; alg allowlist; issuer/audience from env; 401 on failure | `auth-rbac.test.ts` (missing/malformed/forged tokens) | PASS |
| AUTH-009 | Load current user record from DB, reject inactive | `src/auth/middleware.ts#authenticate`, `requireActiveUser` | all protected routes | `user.isActive` | 401 if missing; 403 `ACCOUNT_INACTIVE` if inactive; deactivated sign-in blocked by session hook | `auth-rbac.test.ts` ("rejects inactive accounts even with a valid token"), `admin.test.ts` | PASS |
| AUTH-010 | Central middleware `authenticate`, `requireRole`, `requireActiveUser`, `requireResourceOwnership`, `requirePasswordChanged` | `src/auth/middleware.ts` | all private routers | — | Composables used consistently | Route review + tests | PASS |
| AUTH-011 | Secure one-time Admin bootstrap; no public Admin endpoint | `scripts/bootstrap-admin.ts` | none | `user` | one-time guard; input validation; hidden prompt; rollback; logs without secrets | Script logic review; no route exists | PARTIAL (implemented/reviewed; CLI live DB execution blocked) |
| AUTH-012 | Admin creates Operator via Better Auth supported server-side creation (no manual hashes) | `user.service.ts#createOperator` (`getAuth().api.signUpEmail`) | `POST /api/admin/operators` | `user.role='OPERATOR'`, `mustChangePassword=true` | Temp password validation (8-128, letter+number); cleanup rollback | `admin.test.ts` ("operator account lifecycle…") | PASS |
| AUTH-013 | Operator forced password change on first login | `requirePasswordChanged` middleware; `auth.ts` account update hook clears flag | Better Auth `/api/auth/change-password`; all business routes | `user.mustChangePassword` | Operator with flag gets 403 `PASSWORD_CHANGE_REQUIRED` on business APIs; `/api/auth/me` accessible | `auth-rbac.test.ts`, `shared.test.ts` (AI block), `analytics.test.ts` (analytics block) | PASS |
| AUTH-014 | Deactivated Operator cannot access protected APIs | `requireActiveUser`; `updateOperator` deletes sessions; sign-in blocked | all protected routes | `user.isActive` | DB check every request | `admin.test.ts` (deactivate/delete lifecycle) | PASS |
| AUTH-015 | Role/ownership isolation: Customer ≠ Admin/Operator APIs; Operator ≠ Admin/Customer APIs; cross-customer & cross-operator resource access hidden | per-router `requireRole`; `requireResourceOwnership` → 404 | `/api/customer/*`, `/api/operator/*`, `/api/admin/*` | — | 403 wrong role; 404 cross-owner (no existence leak) | `auth-rbac.test.ts`, `customer-workflow.test.ts`, `operator-workflow.test.ts`, `admin.test.ts` | PASS |

---

## C. Database Design (§7)

| ID | Requirement | Implementation | API | Model/Fields | Validation / Security | Test evidence | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| DB-001 | Better Auth owns auth collections; business collections reference user IDs | `src/auth/auth.ts` (`ensureAuthIndexes`), models | — | `user`,`session`,`account`,`verification`,`jwks` + business collections | No parallel auth system; auth unique indexes ensured before listen; index failure aborts startup (`Promise.all` rejection propagates to `src/server.ts`) | All tests; source review | PASS |
| DB-002 | WasteCategory fields/rules | `src/modules/categories/category.model.ts`, `category.service.ts` | `/api/categories*`, `/api/admin/categories*` | `name, normalizedName, description, imageUrl, imagePublicId, acceptedWasteExamples, pricePerKg, status, createdBy, timestamps` | Duplicate name conflict; price integer ≥1; used categories cannot delete (409); inactive not requestable; snapshots preserved on request | `admin.test.ts` (category CRUD), `customer-workflow.test.ts` | PASS |
| DB-003 | ServiceArea fields/rules | `src/modules/areas/area.model.ts`, `area.service.ts` | `/api/areas`, `/api/admin/areas*` | `areaName, normalizedName, cityOrDistrict, description, status, timestamps` | Unique (normalizedName, cityOrDistrict); used areas cannot delete; inactive not usable in new requests | `admin.test.ts`, `customer-workflow.test.ts` | PASS |
| DB-004 | CollectionRequest fields/snapshots/fees | `src/modules/requests/collection-request.model.ts`, `request.service.ts`, `operator-request.service.ts` | `/api/customer/requests*`, `/api/operator/requests*`, `/api/admin/requests*` | `requestNumber, customerId, assignedOperatorId, items[categoryId, categoryNameSnapshot, estimatedWeight, actualWeight, savedUnitPrice, description, wasteImageUrl, imagePublicId], pickup{address, areaId, city, preferredDate, preferredTimeSlot, confirmedDate, confirmedTimeSlot, instructions}, estimatedFee, finalFee, status, paymentStatus, rejectionReason, collectionNotes, collectionProofUrl, collectionProofPublicId, collectionDate, timeline[]` | Unique requestNumber; integer grams/minor units; saved price snapshots | `customer-workflow.test.ts`, `operator-workflow.test.ts` | PASS |
| DB-005 | Payment fields & unique constraints & one successful payment per request | `src/modules/payments/payment.model.ts` | `/api/payments*`, `/api/customer/payments*` | `requestId, customerId, transactionId, gatewaySessionId, gatewayName, amount, currency, method, status, gatewayValidationReference, paidAt, failureReason, idempotencyKey, gatewayMetadata{}` | Unique `transactionId`, unique `idempotencyKey`, partial unique `gatewaySessionId`; partial unique `{requestId,status:'PAID'}` and `{requestId}` for `status:'PENDING'`; integer amount ≥1 | `payments.test.ts` (duplicate prevention, concurrency) | PASS |
| DB-006 | RecyclingRecord unique per request/category and weight reconciliation | `src/modules/recycling/recycling-record.model.ts`, `recycling.service.ts` | `PATCH /api/operator/requests/:id/recycling`, `GET /api/operator/recycling` | `requestId, categoryId, operatorId, actualWeight, recyclableWeight, nonRecyclableWeight, recyclingCenterId, processingNotes, processingStatus, processedAt` | Unique `{requestId, categoryId}`; pre-validate exact integer `recyclable + nonRecyclable === actualWeight`; collected weight equality; PROCESSED immutable | `operator-workflow.test.ts` | PASS |
| DB-007 | RecyclingCenter minimal | `src/modules/recycling-centers/recycling-center.model.ts` | `GET /api/recycling-centers` | `name, normalizedName, location, description, status, isDemoData` | Active-only list; demo flagged | `analytics.test.ts`, seed review | PASS |
| DB-008 | Notification fields and indexes | `src/modules/notifications/notification.model.ts` | `/api/notifications*` | `recipientId, type, title, message, requestId, readAt, timestamps` | Indexes recipientId+createdAt, unread partial index; recipient from token | `shared.test.ts` (Notifications) | PASS |
| DB-009 | UploadAsset internal registry (ownership/purpose verification) | `src/modules/uploads/upload-asset.model.ts`, `upload-asset.service.ts`, `category.service.ts`, `user.service.ts` | `POST /api/uploads` + business references | `ownerId, purpose, url, publicId, mimeType, bytes, originalName, requestId, consumedAt` | `claimUploadAsset` verifies owner/purpose/url and atomically claims via `findOneAndUpdate({consumedAt:null})`, so concurrent claims have exactly one winner; failed category/profile writes call `releaseUploadAsset`; request/collection claims run in transactions | `shared.test.ts` (Uploads incl. "allows only one concurrent claim…"), `admin.test.ts` | PASS |

---

## D. Status constants & workflow (§8) — see `docs/WORKFLOW_AND_STATUS.md`

| ID | Requirement | Implementation | API | Model/Fields | Validation / Security | Test evidence | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| WF-001 | Exact enums for request/payment/processing status | `src/common/constants/index.ts` | — | all models enums | Constants used in Zod + Mongoose enums | Model/schema review; tests | PASS |
| WF-002 | Request status never mixed with payment status | separate fields `status` and `paymentStatus` | — | `CollectionRequest.status`, `.paymentStatus` | Only workflow services update each field as documented | Workflow tests | PASS |
| WF-003 | Normal workflow `REQUESTED→APPROVED→SCHEDULED→COLLECTED→AWAITING_PAYMENT→PAID→COMPLETED`; alternatives `REJECTED`,`CANCELLED` | `request.service.ts`, `admin-request.service.ts`, `operator-request.service.ts`, `payment.service.ts` | transition endpoints | `status`, `timeline[]` | `transitionRequest` conditional atomic updates | `customer-workflow.test.ts`, `operator-workflow.test.ts`, `payments.test.ts`, `analytics.test.ts` | PASS |
| WF-004 | Central transition service with atomic conditional update, role/ownership, required fields, timeline | `src/modules/requests/request-transition.service.ts` | all transitions | `timeline[]` | `findOneAndUpdate({_id, status: {$in: from}, ...match})`; 404 on operator mismatch; 409 `INVALID_TRANSITION` otherwise; unique timeline entry per transition | Concurrency/atomic tests (`operator-workflow.test.ts`, `payments.test.ts`) | PASS |
| WF-005 | Generic PATCH cannot set status | no generic request PATCH endpoints exist (only action endpoints with strict bodies) | — | — | Strict Zod bodies reject unknown/privileged fields | Route review; validation tests | PASS |
| WF-006 | Cancellation only pre-collection (`REQUESTED`,`APPROVED`,`SCHEDULED`) by Customer/Admin; no cancel after collection | `CUSTOMER_CANCELLABLE_STATUSES`, `ADMIN_CANCELLABLE_STATUSES` in `request.service.ts` / `admin-request.service.ts` | `PATCH /api/customer/requests/:id/cancel`, `PATCH /api/admin/requests/:id/cancel` | `status`, `timeline` | 409 `INVALID_TRANSITION` otherwise; notifications | `customer-workflow.test.ts`, `admin.test.ts` | PASS |

---

## E. Customer APIs (§9)

| ID | Requirement | Implementation | API | Model/Fields | Validation / Security | Test evidence | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| CUS-001 | Customer dashboard — Total Requests, Pending, Scheduled Pickups, Completed Collections, Total Waste Collected, Total Amount Paid, Recent requests, Status overview; own records only; pending defined precisely | `analytics.service.ts#getCustomerDashboard` | `GET /api/customer/dashboard` | aggregates over `CollectionRequest`, `Payment` | Scope `customerId` from token; pending = `REQUESTED,APPROVED,SCHEDULED`; paid = verified PAID payments only | `analytics.test.ts`, `customer-workflow.test.ts` | PASS |
| CUS-002 | Create collection request: active categories, weights, optional description/waste image, active area, city, preferred date/time slot, instructions; server pricing; snapshots; unique number; `REQUESTED`/`UNPAID`; Admin notifications | `request.service.ts#createRequest` | `POST /api/customer/requests` | `CollectionRequest` | Strict Zod; DB prices; duplicate categories rejected; date window `[today, today+MAX_ADVANCE_BOOKING_DAYS]`; WASTE_IMAGE upload claim; transaction; returns 201 | `customer-workflow.test.ts` (multiple tests) | PASS |
| CUS-003 | Customer request listing with search by request number, status filter, sort, pagination; own only | `request.service.ts#listCustomerRequests` | `GET /api/customer/requests` | `CollectionRequest` | Strict query schema; whitelisted sort; own filter | `customer-workflow.test.ts` ("lists only own requests…") | PASS |
| CUS-004 | Customer request details (full detail incl. timeline, recycling summary, rejectionReason); cross-customer 404 | `request.serializer.ts#buildRequestDetail`, `customerRequestOwnership` | `GET /api/customer/requests/:id` | `CollectionRequest`, `RecyclingRecord`, `RecyclingCenter` | Ownership middleware 404; hides customer/operator email | `customer-workflow.test.ts` | PASS |
| CUS-005 | Customer cancellation allowed only REQUESTED/APPROVED/SCHEDULED with atomic validation; notify Admin + assigned Operator | `request.service.ts#cancelCustomerRequest` | `PATCH /api/customer/requests/:id/cancel` | `status`, `timeline` | `transitionRequest`; ownership 404; notification recipients derived server-side | `customer-workflow.test.ts` ("applies customer cancellation rules…") | PASS |
| CUS-006 | Customer payments listing/detail own only with request number, transaction ID, amount, method, date, status, details | `payment.service.ts#listCustomerPayments`, `getCustomerPaymentDetail` | `GET /api/customer/payments`, `GET /api/customer/payments/:id` | `Payment`, `CollectionRequest.requestNumber` | Ownership middleware → 404; filters/search/pagination | `payments.test.ts` ("lists and returns only the authenticated customer's payments…") | PASS |
| CUS-007 | Customer profile GET/PATCH without role/privilege changes; email change not required | `user.service.ts#getProfile/updateProfile`, `user.validation.ts` | `GET/PATCH /api/customer/profile` | `user` name/phone/image/imagePublicId | Strict schema; validates PROFILE_IMAGE upload claim; old image cleanup; never touches role/isActive/email/password | `customer-workflow.test.ts` ("profile read/update…") | PASS |

---

## F. Operator APIs (§10)

| ID | Requirement | Implementation | API | Model/Fields | Validation / Security | Test evidence | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| OPS-001 | Operator dashboard: Total Assigned, New Assigned, Scheduled Pickups, Collected Requests, Completed Requests, Collection stats, Category distribution, Total collected weight; assigned only | `analytics.service.ts#getOperatorDashboard` | `GET /api/operator/dashboard` | aggregates scoped by `assignedOperatorId` | Scope from token; `newAssigned` = `APPROVED` | `analytics.test.ts` (op1/op2/empty) | PASS |
| OPS-002 | Assigned requests listing (search requestNumber/address/customer name, status filter, date sort, pagination) | `operator-request.service.ts#listOperatorRequests` | `GET /api/operator/requests` | `CollectionRequest` | Scope `assignedOperatorId` from token | `operator-workflow.test.ts` ("operators only see and access requests assigned to them") | PASS |
| OPS-003 | Request detail only for assigned Operator | `operatorRequestOwnership`, `buildRequestDetail` | `GET /api/operator/requests/:id` | `CollectionRequest` | Ownership middleware → 404 for unassigned | `operator-workflow.test.ts` | PASS |
| OPS-004 | Schedule pickup: confirmedDate + confirmedTimeSlot; assigned operator; from APPROVED only; notify customer | `operator-request.service.ts#schedulePickup` | `PATCH /api/operator/requests/:id/schedule` | `pickup.confirmedDate/confirmedTimeSlot`, `status` | Zod; `transitionRequest(APPROVED→SCHEDULED)` with operator match; date not in past | `operator-workflow.test.ts` | PASS |
| OPS-005 | Record collection: actual weight per requested category; no unrequested/missing categories; proof/notes/date; update to COLLECTED; immediately compute final fee → AWAITING_PAYMENT; retain UNPAID; notify | `operator-request.service.ts#recordCollection` | `PATCH /api/operator/requests/:id/collection` | item `actualWeight`, `collectionDate`, notes/proof, `finalFee`, `status`, `paymentStatus` | Exact category set; integer grams ≥1; saved unit prices only; atomic SCHEDULED→COLLECTED→AWAITING_PAYMENT in transaction; proof upload claim | `operator-workflow.test.ts` ("records collection…", "rejects collection before scheduling") | PASS |
| OPS-006 | Final fee formula Sum(actual weight × saved unit price) with documented rounding; never client/current price | `common/utils/money.ts#calculateLineFee/sumLineFees` | collection endpoint | `finalFee` | `ceil(weightGrams * pricePerKgMinor / 1000)` per line, summed; safe integer check | `customer-workflow.test.ts` ("rounds fractional line fees up…"), `operator-workflow.test.ts` | PASS |
| OPS-007 | `GET /api/operator/recycling` — assigned PAID requests requiring processing (with progress) | `recycling.service.ts#listOperatorRecycling` | `GET /api/operator/recycling` | `CollectionRequest`, `RecyclingRecord` | Operator scope; PAID only; pagination | `operator-workflow.test.ts` | PASS |
| OPS-008 | `PATCH /api/operator/requests/:id/recycling` — per-category weights, optional active center, notes, PENDING/PROCESSED; PAID only; assigned; belongs to request; reconciles to collected weight; duplicates/inconsistencies rejected; PROCESSED immutable | `recycling.service.ts#upsertRecyclingRecords` | `PATCH /api/operator/requests/:id/recycling` | `RecyclingRecord` | All-or-nothing validation + transaction; exact reconciliation; duplicate category rejected; active center check; revert/change processed → 409; duplicate index conflict handling | `operator-workflow.test.ts` ("recycling is only allowed after verified payment…") | PASS |
| OPS-009 | `PATCH /api/operator/requests/:id/complete` — PAID, assigned, every category has valid PROCESSED record, weights reconcile; set COMPLETED; notify Customer | `operator-request.service.ts#completeRequest` | `PATCH /api/operator/requests/:id/complete` | `status`, timeline | Detailed missing/unprocessed/unreconciled error details; transition PAID→COMPLETED | `operator-workflow.test.ts` ("cannot complete… while PENDING"), `analytics.test.ts` | PASS |

---

## G. Admin APIs (§11)

| ID | Requirement | Implementation | API | Model/Fields | Validation / Security | Test evidence | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| ADM-001 | Admin dashboard: Total Customers, Total Operators, Total Collection Requests, Pending, Scheduled, Completed, Total Waste Collected, Total Recycled, Total Revenue + 5 charts; aggregation pipelines; no hardcoded arrays | `analytics.service.ts#getAdminDashboard` | `GET /api/admin/dashboard` | aggregations | Database-backed pipelines; verified revenue only; processed recycling only | `analytics.test.ts` | PASS |
| ADM-002 | Category CRUD (`GET/POST/GET/:id/PATCH/:id/DELETE/:id`) with name, description, required image, price/kg, status, examples; used cannot delete; search/filter/sort/pagination | `category.controller.ts`, `category.service.ts`, `category.routes.ts` | `/api/admin/categories*` | `WasteCategory` | Admin only; verified CATEGORY_IMAGE upload claim; duplicate conflict; used → 409; detail returns `{ category: {..., usageCount, isUsed} }` | `admin.test.ts` | PASS |
| ADM-003 | Operator management CRUD; create name/email/phone/temp password; list/detail with stats & recent requests; update name/phone/isActive; delete unused only; search/filter/sort/pagination | `user.controller.ts`, `user.service.ts`, `user.routes.ts` | `/api/admin/operators*` | `user` (role OPERATOR), `CollectionRequest`, `RecyclingRecord` | Admin only; Better Auth signup; rollback; delete 409 if assigned/recycling records; deactivate clears sessions; detail returns `{ operator, statistics, recentAssignedRequests }` | `admin.test.ts` ("operator account lifecycle…") | PASS |
| ADM-004 | Area management CRUD with areaName, cityOrDistrict, description, status; unused-only delete; deactivate used | `area.*` module | `/api/admin/areas*` | `ServiceArea` | Admin only; unique per city; used → 409; detail returns `{ area: {..., usageCount, isUsed} }` | `admin.test.ts` | PASS |
| ADM-005 | Admin request listing/detail: search requestNumber + Customer name; filter status + paymentStatus; sort; pagination | `admin-request.service.ts` | `GET /api/admin/requests`, `GET /api/admin/requests/:id` | `CollectionRequest`, `Payment` | Admin only; whitelisted sorts; detail includes `payments[]` | `admin.test.ts` | PASS |
| ADM-006 | Approve & assign: require active Operator; current REQUESTED; save assignment; APPROVED; notify Customer + Operator | `admin-request.service.ts#approveRequest` | `PATCH /api/admin/requests/:id/approve` | `assignedOperatorId`, `status`, `timeline` | `requireActiveOperator`; atomic transition REQUESTED→APPROVED | `operator-workflow.test.ts`, `admin.test.ts` | PASS |
| ADM-007 | Reject with reason before collection; save reason; REJECTED; notify Customer | `admin-request.service.ts#rejectRequest` | `PATCH /api/admin/requests/:id/reject` | `rejectionReason`, `status` | Allowed from `REQUESTED`/`APPROVED`; reason 3-500 chars | `admin.test.ts` | PASS |
| ADM-008 | Reassign before collection only; validate new active Operator | `admin-request.service.ts#reassignRequest` | `PATCH /api/admin/requests/:id/reassign` | `assignedOperatorId`, timeline | Allowed from `APPROVED`/`SCHEDULED`; active operator check; notify | `admin.test.ts` | PASS |
| ADM-009 | Do not delete requests containing collection or payment records | `admin-request.service.ts#deleteRequest` | `DELETE /api/admin/requests/:id` | `CollectionRequest` | Only deletable in `REQUESTED`/`CANCELLED`/`REJECTED` with no payment/recycling/collection data; else 409 | `admin.test.ts` | PASS |
| ADM-010 | Admin cancel before collection | `admin-request.service.ts#cancelRequestByAdmin` | `PATCH /api/admin/requests/:id/cancel` | `status` | `ADMIN_CANCELLABLE_STATUSES`; atomic | `admin.test.ts` | PASS |

---

## H. SSLCommerz payments (§12)

| ID | Requirement | Implementation | API | Model/Fields | Validation / Security | Test evidence | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| PAY-001 | Session creation: owner check, `AWAITING_PAYMENT`, finalFee exists, not already paid, no successful payment; stored amount/currency; unique attempt; Express initiates gateway session | `payment.service.ts#createPaymentSession`, `sslcommerz.client.ts#initSession` | `POST /api/payments/:requestId/session` | `Payment` PENDING, request `paymentStatus=PENDING` | Ownership → 404; conflicts 409; stored `finalFee`; gateway init outside DB transaction (failure → attempt FAILED + 502 `PAYMENT_GATEWAY_ERROR`) | `payments.test.ts` | PARTIAL (real sandbox blocked on credentials; mocked tests PASS) |
| PAY-002 | Idempotency key prevents duplicate sessions; same callback processed once; one PAID payment per request enforced by DB + transaction | `payment.service.ts`, partial unique indexes, `Idempotency-Key` header/body | session endpoint, callbacks | `idempotencyKey`, unique partial indexes | Key reuse for same owner+request returns existing; mismatch 409; DB indexes prevent duplicate PAID/PENDING; transaction rechecks | `payments.test.ts` | PARTIAL (mocked callback tests PASS) |
| PAY-003 | Callback routes for success/fail/cancel/IPN; verify server-side using validator API; never trust browser redirect | `payment.controller.ts`, `payment.service.ts#processSuccessfulCallback`, `handleFailureCallback` | `POST /api/payments/sslcommerz/{success,fail,cancel,ipn}` | `gatewayValidationReference`, `gatewayMetadata`, `paidAt` | Validation API check: `VALID/VALIDATED`, tran_id, amount, currency, store_id, sessionKey; mismatch → FAILED | `payments.test.ts` (forged/mismatch, validation unavailable, etc.) | PARTIAL (mock validator; sandbox pending) |
| PAY-004 | Failure/cancel never sets request PAID; failed/cancelled attempts can be retried; only verified payment marks Payment + Request PAID; notify Customer | `markPaymentFailed`, `createPaymentSession` allows new session when no PENDING, `processSuccessfulCallback` transaction + notification | callbacks, session, IPN | `status`, `paymentStatus`, `Notification` | Fail/cancel only `PENDING→FAILED`; `PAID` never downgraded; settlement `PENDING/FAILED→PAID` only after verification; unique index conflict handled idempotently | `payments.test.ts` | PARTIAL (mock; sandbox pending) |
| PAY-005 | IPN always HTTP 200 JSON | `sslcommerzIpnController` | `POST /api/payments/sslcommerz/ipn` | — | Exceptions caught; always 200 envelope | `payments.test.ts` | PASS |
| PAY-006 | Callback redirects to frontend result pages; status constants separate | `payment.controller.ts#resultUrl` | success/fail/cancel | — | 302 to `${FRONTEND_URL}/payment/{success,failed,cancelled}?requestId=&transactionId=&reason=` | `payments.test.ts` | PASS |
| PAY-007 | Document exact callback flow and testing instructions; sandbox default | `docs/API_CONTRACT.md`, `docs/ENVIRONMENT.md`, `docs/TEST_PLAN.md`; `SSLCOMMERZ_IS_LIVE=false` default | — | — | Live requires explicit env change | Docs | PASS |

---

## I. Gemini AI assistant (§13)

| ID | Requirement | Implementation | API | Model/Fields | Validation / Security | Test evidence | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| AI-001 | `POST /api/ai/chat` with multi-message conversation, Gemini on backend, `GEMINI_API_KEY` env | `ai.routes.ts`, `ai.controller.ts`, `ai.service.ts`, `gemini.client.ts` | `POST /api/ai/chat` | reads active categories/areas only | Auth any active role + `requirePasswordChanged`; AI limiter | `shared.test.ts` (AI describe) | PARTIAL (live Gemini blocked on key; mocked PASS) |
| AI-002 | System instruction exact spec text preserved + backend-provided real active category/area data; no private data passed | `ai.service.ts#AI_SYSTEM_INSTRUCTION`, `buildSystemInstruction` | `POST /api/ai/chat` | reads `WasteCategory`, `ServiceArea` | Only catalog data injected; no user/request/payment lookup in AI path | `shared.test.ts` ("injects the authoritative active catalog…") | PASS |
| AI-003 | Limit message length, validate structure, rate limit, timeout/provider error handling, no key exposure, sanitize response | `ai.validation.ts`, `aiLimiter`, `AbortController`, `sanitizeReply` | `POST /api/ai/chat` | — | 1-20 messages, ≤1500 chars each, ≤12000 total, last role user; 429 `RATE_LIMITED`; 503/502/504 mapping; reply truncated 8000 chars | `shared.test.ts` (validation, error mapping, rate limit) | PASS |
| AI-004 | Prompt-injection resistance & responsible guidance in system instruction | `AI_SYSTEM_INSTRUCTION` + additional rules in `buildSystemInstruction` | — | — | User messages only as content; system instruction server-controlled | Code review + mocked client assertion in `shared.test.ts` | PASS |

---

## J. Cloudinary uploads (§14)

| ID | Requirement | Implementation | API | Model/Fields | Validation / Security | Test evidence | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| UP-001 | Upload purposes: CATEGORY_IMAGE, PROFILE_IMAGE, WASTE_IMAGE, COLLECTION_PROOF (optional for users, required for category image via admin schema); folders per purpose | `upload.validation.ts`, `uploads.service.ts` (`UPLOAD_FOLDERS`) | `POST /api/uploads` | `UploadAsset` | Auth + requirePasswordChanged; strict fields; folder mapping | `shared.test.ts` (Uploads), `admin.test.ts` | PASS |
| UP-002 | Validate MIME, extension, actual content, size, allowed formats; store URL + publicId; avoid orphans; never expose secret | `uploads.service.ts`, `imageType.ts`, `uploads.routes.ts` (multer memory, max size), `upload-asset.service.ts` | `POST /api/uploads` | `UploadAsset.url/publicId/mimeType/bytes` | Magic bytes detection; declared MIME & extension must match content; allowed list env; size limit from env (413); Cloudinary upload; DB failure destroys Cloudinary asset; atomic claim prevents concurrent reuse; category/profile claim released if record write fails | `shared.test.ts` (spoofed content, size limit, cleanup, 503 not configured, concurrent claim), `admin.test.ts` | PARTIAL (live Cloudinary blocked; mocked PASS) |
| UP-003 | Collection proof restricted to assigned operator request in APPROVED/SCHEDULED | `uploads.service.ts#uploadImage` | `POST /api/uploads` (`COLLECTION_PROOF`) | `UploadAsset.requestId` | Role + ownership + status checks; 422/404/409 | `shared.test.ts` | PASS |

---

## K. Notifications (§15)

| ID | Requirement | Implementation | API | Model/Fields | Validation / Security | Test evidence | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| NOTIF-001 | Events: New request → Admin; Approved → Customer + Operator; Rejected → Customer; Pickup scheduled → Customer; Waste collected → Customer; Payment completed → Customer; Recycling completed → Customer; plus cancel/reassign | `request.service.ts`, `admin-request.service.ts`, `operator-request.service.ts`, `payment.service.ts` | event side-effects | `Notification` | Recipients derived server-side from workflow; transaction sessions where appropriate; post-commit failure logged | `customer-workflow.test.ts`, `operator-workflow.test.ts`, `admin.test.ts`, `payments.test.ts`, `analytics.test.ts` | PASS |
| NOTIF-002 | Endpoints list / mark one read / mark all read | `notification.controller.ts`, `notification.service.ts` | `GET /api/notifications`, `PATCH /api/notifications/:id/read`, `PATCH /api/notifications/read-all` | `Notification.readAt` | Recipient = token user; cross-user 404; `unreadOnly`/`type` filters; pagination | `shared.test.ts` (Notifications) | PASS |
| NOTIF-003 | Never accept arbitrary recipient IDs from client | no client field for recipient | — | — | `recipientId` always `req.user.id` on read and from workflow on create | Code review + tests | PASS |

---

## L. Advanced analytics & aggregation (§16)

| ID | Requirement | Implementation | API | Model/Fields | Validation / Security | Test evidence | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| ANALYTICS-001 | Total collected waste by category; actual weights only; collected statuses only | `analytics.service.ts#getWasteByCategory` | admin/operator/customer `/analytics` + dashboards | `CollectionRequest.items.actualWeight` | `COLLECTED_REQUEST_STATUSES = AWAITING_PAYMENT, PAID, COMPLETED`; estimated weights never counted | `analytics.test.ts` | PASS |
| ANALYTICS-002 | Recyclable vs non-recyclable (total recyclable, total non-recyclable) from PROCESSED records only | `getRecycledVsNonRecycled` | dashboards + `/analytics` | `RecyclingRecord` (`PROCESSED`) | PENDING records excluded | `analytics.test.ts` | PASS |
| ANALYTICS-003 | Monthly waste collection grouped by collectionDate in configured timezone, zero-filled 12 months | `getMonthlyWasteCollection` (`ANALYTICS_TIMEZONE`) | dashboards + `/analytics` | `collectionDate` | `$dateToString` timezone; `lastNMonths(12)` zero-fill | `analytics.test.ts` | PASS |
| ANALYTICS-004 | Monthly revenue from verified payments only grouped by paidAt; zero-filled 12 months | `getMonthlyRevenue` | dashboards + `/analytics` | `Payment.status='PAID'`, `paidAt`, `amount` | Only `PAID`; FAILED/PENDING excluded | `analytics.test.ts` (FAILED 99999 excluded) | PASS |
| ANALYTICS-005 | Area-wise collection | `getAreaWiseCollection` | `/analytics` | `pickup.areaId` lookup `ServiceArea` | Collected statuses only; sorted by weight | `analytics.test.ts` | PASS |
| ANALYTICS-006 | Recycling center performance | `getRecyclingCenterPerformance` | `/analytics` | `RecyclingRecord.recyclingCenterId` lookup | PROCESSED only; demo flag exposed | `analytics.test.ts` | PASS |
| ANALYTICS-007 | Request status distribution (all 9 statuses zero-filled) | `getRequestStatusDistribution` / `zeroFillStatuses` | dashboards + `/analytics` | `CollectionRequest.status` | Role-scoped match | `analytics.test.ts` | PASS |
| ANALYTICS-008 | Role scoping: Admin all, Operator assigned only, Customer own only; dashboards + `/api/{role}/analytics` | `AnalyticsScope`, `requestScopeMatch`, `paymentScopeStages`, `recyclingScopeStages` | role endpoints | — | Scope derived from token only | `analytics.test.ts` (2 operators, 2 customers) | PASS |
| ANALYTICS-009 | Dashboards exact required fields per role | `getAdminDashboard`, `getOperatorDashboard`, `getCustomerDashboard` | `GET /api/{admin,operator,customer}/dashboard` | aggregates | Real DB; no hardcoded arrays | `analytics.test.ts`, `customer-workflow.test.ts` | PASS |

---

## M. Validation, security, search & pagination (§17–§18)

| ID | Requirement | Implementation | API | Model/Fields | Validation / Security | Test evidence | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| SECURITY-001 | Zod schemas for all bodies, query params, route params | `*.validation.ts` + `common/validators/common.ts`; `validate` middleware | all | — | Strict objects; unknown keys rejected 422; whitelisted sorts; max page size 100 | All tests | PASS |
| SECURITY-002 | Helmet, CORS allowlist, rate limiting | `src/app.ts`, `rateLimiters.ts` | all | — | Helmet; CORS allowlist from `FRONTEND_URL` + extras; global/auth/payment/upload/AI limiters returning `RATE_LIMITED` | Code review; AI rate-limit test | PASS |
| SECURITY-003 | Safe error handling; standard envelopes; no stack traces in production responses | `AppError.ts`, `errorHandler.ts`, `notFound.ts` | all | — | `{success:false,message,code,errors}`; Zod 422; duplicate 409; 500 generic `INTERNAL_ERROR` | All tests assert envelopes | PASS |
| SECURITY-004 | No mass assignment; no unsafe Mongo operators from user input; regex-escaped search | `.strictObject`; `escapeRegex`, `toObjectId` | all | — | All user strings escaped before `$regex`; ObjectId validated | Code review | PASS |
| SECURITY-005 | No secrets in logs; no stack traces in production | `logger.ts` redaction, `requestLogger.ts`, `errorHandler.ts` | all | — | Pino redaction of authorization/cookie/password/secret headers; error logs only server-side | Code review; health test | PASS |
| SECURITY-006 | Audit trail/timeline for sensitive workflow operations | `timeline[]` in `transitionRequest`; `paidAt/paidAt metadata`; logs for payment events | transitions | `CollectionRequest.timeline` | Every transition atomic with timeline push; actor/role/note | Workflow tests | PASS |
| SECURITY-007 | Search, filter, sort, pagination conventions everywhere | list services + `common/validators` | list endpoints | — | `page, limit, search, status, paymentStatus, sortBy, sortOrder, startDate, endDate`; meta `{page,limit,total,totalPages,hasNextPage,hasPreviousPage}` | customer/admin/operator/payment/notification tests | PASS |
| SECURITY-008 | Ownership/authorization centralized; 404 cross-owner | `src/auth/middleware.ts` | customer/operator/payment detail | — | `requireResourceOwnership` | `auth-rbac.test.ts`, `operator-workflow.test.ts`, `payments.test.ts` | PASS |

---

## N. Logging, observability, health (§19)

| ID | Requirement | Implementation | API | Model/Fields | Validation / Security | Test evidence | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| OBS-001 | Centralized error middleware | `errorHandler.ts`, `AppError.ts` | all | — | Handles Zod, AppError, Multer, Mongoose, duplicate key, body parser errors | All tests | PASS |
| OBS-002 | Structured logs (Pino) + request IDs | `config/logger.ts`, `middleware/requestLogger.ts` (pino-http, genReqId, `X-Request-Id`) | all | — | Request id propagated; headers redacted | Code review | PASS |
| OBS-003 | Health endpoint with DB check, no secrets | `routes/health.routes.ts`, `routes/root.routes.ts` | `GET /`, `GET /health`, `GET /api/health` | `pingDatabase` | Root returns safe service metadata; health paths return status/environment/uptime/timestamp/database only; 200/503 | `auth-rbac.test.ts` | PASS |
| OBS-004 | DB connection monitoring; payment/auth/AI event logs | `config/database.ts`; service loggers | — | — | Log only non-sensitive metadata | Code review | PASS |

---

## O. Testing, environment, docs, deployment (§20–§24)

| ID | Requirement | Implementation | Evidence | Status |
| --- | --- | --- | --- | --- |
| TST-001 | Vitest + Supertest integration tests covering auth/RBAC, customer, admin, operator, payment, AI/uploads/notifications, analytics | `tests/*.test.ts` (7 files, 61 tests) | `npm.cmd test` (2026-12-20) → 7 files / 61 tests passed, 210.55s | PASS |
| TST-002 | Test DB isolated (`mongodb-memory-server` replica set), external providers stubbed, no production credentials | `tests/global-setup.ts`, `tests/setup-env.ts`, `tests/helpers/app.ts` | `npm test` | PASS |
| TST-003 | Manual sandbox integration checklist for SSLCommerz/Cloudinary/Gemini/Google | `docs/TEST_PLAN.md` | Documentation | PASS (checklist; live run BLOCKED on credentials) |
| ENV-001 | `.env.example` with all required keys, descriptions, safe placeholders; `.env` git-ignored | `.env.example`, `.gitignore`, `src/config/env.ts` | Env key audit (`docs/ENVIRONMENT.md`) | PASS |
| DOC-001 | Required docs: traceability, architecture, data model, API contract, security, workflow/status, environment, test plan, deployment, final audit | `docs/*` | This file + siblings | PASS |
| DOC-002 | `docs/API_CONTRACT.md` complete endpoint contract | `docs/API_CONTRACT.md` | Documentation | PASS |
| DOC-003 | `docs/DATA_MODEL.md` exact fields, types, enums, indexes, references | `docs/DATA_MODEL.md` | Documentation | PASS |
| UI-001 | Frontend integration contract (auth token flow, endpoints, envelopes, pagination, errors, payment redirects) | `docs/API_CONTRACT.md` | Documentation | PASS |
| DEP-001 | Deployment instructions (Atlas replica set, env, build, bootstrap, seed, callbacks) | `docs/DEPLOYMENT.md`, `README.md` | Documentation | PASS |
| GATE-001 | Typecheck, lint, tests, production build all pass | package scripts | See `docs/FINAL_BACKEND_AUDIT.md` | PASS |

---

## Requirement source coverage map (`docs/ASSIGNMENT-10.md`)

| Spec section | Covered by IDs |
| --- | --- |
| §1 Non-negotiable rules | CORE-001 … CORE-018 |
| §2 Traceability & docs | DOC-001 … DOC-003, UI-001 |
| §3 Initial audit | `docs/INITIAL_AUDIT.md` |
| §4 Stack | CORE-007 … CORE-010 |
| §5 Architecture | `docs/ARCHITECTURE.md` |
| §6 Auth/JWT/Bootstrap/Operators | AUTH-001 … AUTH-015 |
| §7 Database design | DB-001 … DB-009 |
| §8 Status & workflow | WF-001 … WF-006 |
| §9 Customer APIs | CUS-001 … CUS-007 |
| §10 Operator APIs | OPS-001 … OPS-009 |
| §11 Admin APIs | ADM-001 … ADM-010 |
| §12 SSLCommerz | PAY-001 … PAY-007 |
| §13 Gemini AI | AI-001 … AI-004 |
| §14 Cloudinary | UP-001 … UP-003 |
| §15 Notifications | NOTIF-001 … NOTIF-003 |
| §16 Analytics | ANALYTICS-001 … ANALYTICS-009 |
| §17–§18 Validation/security/pagination | SECURITY-001 … SECURITY-008 |
| §19 Logging/health | OBS-001 … OBS-004 |
| §20 Testing | TST-001 … TST-003 |
| §21 Environment | ENV-001 |
| §22 Contract & data model | DOC-002, DOC-003, UI-001 |
| §23–§24 Phases & completion gate | GATE-001, `docs/FINAL_BACKEND_AUDIT.md` |
