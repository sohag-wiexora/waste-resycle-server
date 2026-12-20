# LOOPWISE — Principal-Level Backend Engineering Master Prompt

> Authoritative requirement source for LOOPWISE Assignment 10 backend (saved from the project specification provided by the project owner; treated as the single source of requirements for traceability).

## ROLE AND EXPECTED ENGINEERING STANDARD

Act as a Principal-Level Full-Stack Software Engineer, Backend Architect, Database Engineer, Application Security Engineer, Payment Integration Engineer, and QA Lead.

You are responsible for building the complete production-quality backend for:

**LOOPWISE — Smart Waste Collection & Recycling Platform**

Tagline: **Waste. Reimagined.**

Your engineering objective is to deliver a reliable, secure, maintainable, fully integrated backend that supports the complete Assignment 10 specification.

Do not behave like a code generator that creates files without understanding the project. First inspect the existing repository, identify its current state, preserve working code, and create a technical implementation plan. Then implement, integrate, test, and document the complete backend.

Do not claim completion when features are only scaffolded, mocked, partially implemented, or untested.

---

# 1. NON-NEGOTIABLE PROJECT RULES

1. Exactly THREE roles: `ADMIN`, `OPERATOR`, `CUSTOMER`.
2. Do not create any additional user role.
3. Public registration must always create a `CUSTOMER`.
4. Only Admin can create Operator accounts.
5. Admin accounts must be created through a secure initial setup process.
6. Users must never be able to change their own roles.
7. Use Better Auth with MongoDB and a compatible JWT integration.
8. Use Express.js as the business API server.
9. Use MongoDB and Mongoose for business data.
10. Use SSLCommerz as the single payment gateway. Do not integrate Stripe.
11. Use Google Gemini API for the AI Waste Management Assistant.
12. Use Cloudinary for image hosting.
13. Do not create a separate Service Management system. Admin-managed Waste Categories must power public category/service displays.
14. Do not create a large Recycling Center Management module. Use a minimal seeded/configured active recycling-center data source.
15. Do not implement complicated batch management, automated transportation, external recycling center integration, AI image classification, or AI image generation.
16. Do not use fake dashboard statistics or fabricated payment/collection records.
17. Every private API must enforce authentication, role authorization, and resource ownership on the backend.
18. Every important business operation must have backend validation.
19. Never trust frontend-calculated prices, final fees, payment status, user roles, or ownership claims.
20. Do not use hardcoded secrets, fake API responses, placeholder success handlers, or insecure development shortcuts in production code.

---

# 2. SOURCE REQUIREMENTS AND TRACEABILITY

The complete original assignment must be available in `docs/ASSIGNMENT-10.md`.

Create: `docs/REQUIREMENT_TRACEABILITY.md`, `docs/ARCHITECTURE.md`, `docs/DATA_MODEL.md`, `docs/API_CONTRACT.md`, `docs/SECURITY.md`, `docs/WORKFLOW_AND_STATUS.md`, `docs/ENVIRONMENT.md`, `docs/TEST_PLAN.md`, `docs/DEPLOYMENT.md`.

Assign stable requirement IDs such as: AUTH-001, AUTH-002, CAT-001, AREA-001, CUS-001, REQ-001, OPS-001, ADM-001, PAY-001, REC-001, AI-001, NOTIF-001, ANALYTICS-001, SECURITY-001, UI-001.

For every original assignment requirement, record: Requirement ID; original requirement; backend implementation location; API endpoint; database model/field; validation/security rule; test case; completion status.

Do not mark a requirement complete merely because an endpoint or model exists. It must work and pass its test.

Create a requirement gap report before implementation.

---

# 3. INITIAL REPOSITORY AUDIT

Inspect all files and folders, `package.json`, dependencies, TypeScript config, env examples, routes, models, middleware, services; identify existing working functionality, broken/incomplete functionality, dependency conflicts, authentication, MongoDB connection, business logic/API contracts; preserve reusable code; never delete a working module without technical reason.

Create `docs/INITIAL_AUDIT.md` containing: existing architecture, existing features, missing features, broken features, security risks, required migrations, proposed implementation phases.

If credentials are missing, implement the integration safely, provide `.env.example`, and report the exact missing credentials. Never invent credentials.

---

# 4. APPROVED TECHNOLOGY STACK

- Node.js LTS-compatible version supported by the repository
- Express.js, TypeScript, MongoDB, Mongoose
- Better Auth, Better Auth MongoDB Adapter, Better Auth JWT-compatible integration
- Zod for request validation
- Cloudinary SDK
- SSLCommerz integration
- Google Gemini SDK/API
- Pino or another structured logger
- Helmet, CORS, Express rate limiting
- Maintained security-conscious dependency set

Do not guess Better Auth plugin APIs, JWT verification behavior, SSLCommerz callback contracts, or Gemini SDK method names.

---

# 5. BACKEND ARCHITECTURE

Modular, maintainable structure: `docs/`, `src/` (`config/`, `database/`, `auth/`, `common/` (`constants/`, `errors/`, `middleware/`, `utils/`, `validators/`), `modules/` (`users/`, `categories/`, `areas/`, `requests/`, `operators/`, `collection/`, `recycling/`, `recycling-centers/`, `payments/`, `notifications/`, `analytics/`, `uploads/`, `ai/`), `routes/`, `app.ts`, `server.ts`), `scripts/`, `tests/`, `.env.example`, `package.json`, `tsconfig.json`.

Each module separates: Model, Validation schema, Service/business logic, Controller, Routes, Types, Tests. Keep controllers thin; business rules belong in services.

---

# 6. AUTHENTICATION — BETTER AUTH

Implement Better Auth as the single authentication system.

Requirements: MongoDB Adapter; email/password registration; email/password login; Google OAuth login; secure password handling through Better Auth; unique email enforcement; user session handling; compatible JWT issuance for Express API access; user role and phone fields; secure logout; authenticated user information endpoint.

Registration fields: Full Name, Email, Password, Phone Number.

Public registration always creates `CUSTOMER`. Never accept `role`, `isAdmin`, `isOperator`, or privilege fields from public registration payloads.

## 6.1 JWT integration

The Next.js frontend sends `Authorization: Bearer <token>`. The Express backend must verify the token using the official supported Better Auth JWT integration.

Verify signature, issuer/audience where configured, expiry, token validity; extract trusted user identity; load current user record; check active account status; never trust a role supplied by the request body or query string; reject malformed, expired, invalid, or unsupported tokens.

Use a supported public-key/JWKS verification approach if supported by the selected Better Auth JWT configuration. Document exactly how frontend and backend obtain and verify tokens.

Create `authenticate`, `requireRole`, `requireActiveUser`, `requireResourceOwnership`. Use centralized authorization middleware.

## 6.2 Admin bootstrap

Secure initial Admin setup script: environment-protected initial Admin email; strong password supplied securely; one-time bootstrap behavior; refuse duplicate initial Admin; no public endpoint that lets anyone create an Admin; never store plain-text password in source or seed files; log setup outcome without secrets.

Only Admin can create Operator accounts.

## 6.3 Operator account provisioning

Admin creation form supports: Full Name, Email, Phone, Temporary Password.

Use Better Auth's supported server-side user creation method. Do not manually create incompatible Better Auth password hashes or a parallel password system. Assign `OPERATOR` server-side only. Recommended: require the Operator to change the temporary password after first successful login. Deactivated Operator accounts must not access protected APIs.

---

# 7. DATABASE DESIGN

Mongoose models for business data; Better Auth owns its authentication collections. No second independent authentication user system. Single trusted Better Auth user identity; business profiles and records reference that user ID.

Required business collections: WasteCategory, ServiceArea, CollectionRequest, Payment, RecyclingRecord, RecyclingCenter, Notification (plus optional operator profile only if required).

## 7.1 WasteCategory

Fields: name, normalizedName, description, imageUrl, imagePublicId, acceptedWasteExamples, pricePerKg, status (ACTIVE/INACTIVE), createdBy, timestamps.

Rules: category image required; price valid non-negative amount; validate duplicate names; inactive categories cannot be used in new requests; used categories cannot be physically deleted (deactivate instead); historical requests retain category name and saved unit price snapshots.

## 7.2 ServiceArea

Fields: areaName, normalizedName, cityOrDistrict, description, status (ACTIVE/INACTIVE), timestamps.

Rules: customers choose active areas only; delete only unused areas; used areas should be deactivated.

## 7.3 CollectionRequest

Fields: requestNumber (unique), customerId, assignedOperatorId (optional), items (selected waste categories), pickup information, estimatedFee, finalFee, request status, payment status, rejectionReason, collection notes, collection proof, collection date, confirmed schedule, timestamps.

Each item preserves: categoryId, categoryNameSnapshot, estimatedWeight, actualWeight, savedUnitPrice, optional description, optional wasteImageUrl, optional imagePublicId.

Pickup information: address, areaId, city, preferredDate, preferredTimeSlot, confirmedDate, confirmedTimeSlot, optional instructions.

All money calculations use a consistent decimal strategy; avoid floating-point precision errors. Document money representation and rounding rules. All weight values finite, non-negative, consistent precision.

## 7.4 Payment

Store each payment attempt separately. Fields: requestId, customerId, transactionId, gatewaySessionId, gatewayName: SSLCOMMERZ, amount, currency, method, status (PENDING/PAID/FAILED), gatewayValidationReference, paidAt, failureReason, idempotencyKey, rawGatewayResponse reference or sanitized metadata, timestamps.

Do not store sensitive card details. Unique indexes for gateway transaction identifiers and idempotency keys. Enforce at most one successful payment per collection request with a database-level constraint and transaction-safe business logic.

## 7.5 RecyclingRecord

One record per request/category combination. Fields: requestId, categoryId, operatorId, actualWeight, recyclableWeight, nonRecyclableWeight, recyclingCenterId (optional), processingNotes, processingStatus (PENDING/PROCESSED), processedAt, timestamps.

Unique compound index requestId + categoryId. Validation: `recyclableWeight + nonRecyclableWeight === actualWeight` with documented precision/tolerance strategy; reject inconsistent records. Only assigned Operators can modify the related request's processing data.

## 7.6 RecyclingCenter

Minimal collection for active center selection and analytics: name, location or city, status (ACTIVE/INACTIVE), optional description, timestamps. Safe seed script with clearly identified sample/demo records not presented as real verified partnerships. No public registration, no fourth role.

## 7.7 Notification

Fields: recipientId, type, title, message, requestId, readAt, timestamps. Indexes for recipientId + createdAt and unread queries. Notifications always associated with the correct authenticated user.

---

# 8. EXACT STATUS CONSTANTS AND WORKFLOW

Request statuses: `REQUESTED`, `APPROVED`, `REJECTED`, `SCHEDULED`, `COLLECTED`, `AWAITING_PAYMENT`, `PAID`, `COMPLETED`, `CANCELLED`.

Payment statuses: `UNPAID`, `PENDING`, `PAID`, `FAILED`.

Recycling processing statuses: `PENDING`, `PROCESSED`.

Never mix request status with payment status.

Normal workflow: `REQUESTED → APPROVED → SCHEDULED → COLLECTED → AWAITING_PAYMENT → PAID → COMPLETED`. Alternative statuses: `REJECTED`, `CANCELLED`.

Allowed transitions: Customer creates REQUESTED; Admin approves and assigns APPROVED; Admin rejects with reason REJECTED; Operator schedules SCHEDULED; Operator records actual collection COLLECTED; backend calculates final fee AWAITING_PAYMENT; backend verifies successful gateway payment PAID; Operator completes all processing COMPLETED; Customer/Admin cancels before collection CANCELLED.

Customer cancellation allowed only in REQUESTED, APPROVED, SCHEDULED. Admin can cancel before collection starts. No cancellation after collection begins.

Use a central transition service. Every transition validates: current database status; requested transition; authenticated actor; actor role; resource ownership or assignment; required fields; related payment/collection state. Never permit arbitrary status changes from generic PATCH requests. Use atomic conditional updates to prevent concurrent invalid transitions. Record important status changes in an audit trail or request timeline.

---

# 9. CUSTOMER API REQUIREMENTS

All Customer APIs use authenticated Customer identity from the verified token; never accept customerId from frontend as authority.

## 9.1 Customer dashboard — `GET /api/customer/dashboard`
Return Total Requests, Pending Requests, Scheduled Pickups, Completed Collections, Total Waste Collected, Total Amount Paid, Recent requests, Request status overview. Own records only. Define precisely which statuses count as pending.

## 9.2 Create collection request — `POST /api/customer/requests`
Accept selected active categories, estimated weight per category, optional description, optional waste image URL from a verified upload process, pickup address, active area ID, city, preferred date, preferred time slot, optional instructions.

Backend must: validate category IDs; reject inactive categories; validate positive estimated weights; validate area is active; validate preferred date/time; fetch actual category prices from database; never trust client unit prices; calculate estimated fee on backend; save category name and price snapshots; generate unique request number; set status REQUESTED; set payment status UNPAID; create Admin notification(s); return request details and confirmation. Customers cannot assign Operators or approve their own requests.

## 9.3 Customer request listing — `GET /api/customer/requests`
Search by request number; filter by request status; sort by request date; pagination. Own records only.

## 9.4 Customer request details — `GET /api/customer/requests/:id`
Return request number, categories, estimated weight, actual weight, pickup address, scheduled date/time, assigned Operator information, estimated fee, final fee, payment status, request status, collection notes, recycling summary, status timeline, rejection reason where applicable. Return 404 or consistent safe response for unauthorized cross-customer access; do not leak another Customer's record.

## 9.5 Customer cancellation — `PATCH /api/customer/requests/:id/cancel`
Only allowed for REQUESTED, APPROVED, SCHEDULED. Atomic status validation. Create notification for Admin and assigned Operator where applicable.

## 9.6 Customer payments — `GET /api/customer/payments`, `GET /api/customer/payments/:id`
Own payment records only. Include request number, transaction ID, amount, payment method, payment date, payment status, view details data.

## 9.7 Customer profile — `GET /api/customer/profile`, `PATCH /api/customer/profile`
Support profile information update. Email changes not required. Never allow profile update to change role, authentication status, or privileged fields.

---

# 10. OPERATOR API REQUIREMENTS

Operator APIs use authenticated Operator ID and assigned request ownership.

## 10.1 Operator dashboard — `GET /api/operator/dashboard`
Return Total Assigned Requests, New Assigned Requests, Scheduled Pickups, Collected Requests, Completed Requests, Collection statistics, Waste category distribution, Total collected waste weight. Assigned work only.

## 10.2 Assigned requests — `GET /api/operator/requests`
Search where useful, status filter, date sorting, pagination. Return request number, customer name, address, preferred date, categories, estimated weight, current status.

## 10.3 Request details — `GET /api/operator/requests/:id`
Only assigned Operator. Return customer information, pickup address, categories, estimated quantities, instructions, preferred date, relevant status/history.

## 10.4 Schedule pickup — `PATCH /api/operator/requests/:id/schedule`
Accept confirmed pickup date, confirmed time slot. Only assigned Operator. Allowed current status APPROVED. Update to SCHEDULED and notify Customer.

## 10.5 Record collection — `PATCH /api/operator/requests/:id/collection`
Accept actual weight per selected category, optional collection proof image, optional collection notes, collection date.

Validate: every requested category has a valid actual weight; no unrequested category is added; no negative or non-finite weight; correct assigned Operator; correct current status. Update request to COLLECTED.

## 10.6 Final fee calculation
Immediately after valid collection data is saved: `Final Fee = Sum(Actual Weight × Saved Unit Price)` using stored unit-price snapshots; never current category price; never accept finalFee from frontend or Operator. Save final fee and change status to AWAITING_PAYMENT. Retain payment status UNPAID until a payment attempt begins. Notify Customer.

## 10.7 Recycling
`GET /api/operator/recycling` — assigned paid requests requiring processing.

`PATCH /api/operator/requests/:id/recycling` — accept per-category actual weight, recyclable weight, non-recyclable weight, optional active recycling center ID, optional processing notes. Request must be PAID; Operator assigned; each category belongs to request; recycling weight total equals actual collected weight; reject duplicate/inconsistent records; support PENDING and PROCESSED; no arbitrary third status.

`PATCH /api/operator/requests/:id/complete` — only if request is PAID, Operator assigned, every requested category has a valid RecyclingRecord, every record is PROCESSED, all weight totals reconcile. Set COMPLETED and notify Customer. Recycling data visible to Customer and Admin.

---

# 11. ADMIN API REQUIREMENTS

Only ADMIN can access these routes.

## 11.1 Admin dashboard — `GET /api/admin/dashboard`
Actual database-backed: Total Customers, Total Operators, Total Collection Requests, Pending Requests, Scheduled Pickups, Completed Requests, Total Waste Collected, Total Recycled Waste, Total Revenue. Charts: Monthly Collection Requests, Monthly Revenue, Waste Category Distribution, Recycled vs Non-Recycled Waste, Collection Request Status Distribution. Use aggregation pipelines. No hardcoded chart arrays.

## 11.2 Category CRUD
`GET /api/admin/categories`, `POST /api/admin/categories`, `GET /api/admin/categories/:id`, `PATCH /api/admin/categories/:id`, `DELETE /api/admin/categories/:id`.
Fields: name, description, required image, price per kg, active/inactive status, accepted waste examples. Used category cannot be physically deleted; deactivate used categories; preserve historical snapshots. Support search, filtering, sorting, pagination.

## 11.3 Operator management
`GET /api/admin/operators`, `POST /api/admin/operators`, `GET /api/admin/operators/:id`, `PATCH /api/admin/operators/:id`, `DELETE /api/admin/operators/:id`.
Create fields: full name, email, phone, temporary password. Read all Operators, details, assigned requests, collection statistics. Update personal information and activation status. Delete only unused accounts; deactivate Operators with existing collection records. Only Admin creates Operators. Support pagination, search, filters, sorting.

## 11.4 Area management
`GET /api/admin/areas`, `POST /api/admin/areas`, `GET /api/admin/areas/:id`, `PATCH /api/admin/areas/:id`, `DELETE /api/admin/areas/:id`.
Fields: area name, city/district, description, status. Delete unused areas only; deactivate used areas.

## 11.5 Request management
`GET /api/admin/requests`, `GET /api/admin/requests/:id`. Support search request number, search Customer name, filter request status, filter payment status, sort, pagination.

Approve and assign — `PATCH /api/admin/requests/:id/approve`: require active Operator ID; validate current status REQUESTED; save assignment; set APPROVED; notify Customer and Operator.

Reject — `PATCH /api/admin/requests/:id/reject`: require rejection reason; reject only before collection starts; save reason; set REJECTED; notify Customer.

Reassign — `PATCH /api/admin/requests/:id/reassign`: allow before collection starts only; validate new Operator active.

Do not delete requests containing collection or payment records.

---

# 12. SSLCommerz PAYMENT INTEGRATION

Integrate SSLCommerz only. Use official, current SSLCommerz documentation and supported API behavior. Do not invent callback parameters or transaction verification endpoints.

## 12.1 Payment session creation — `POST /api/payments/:requestId/session`
Validate: authenticated Customer owns request; status AWAITING_PAYMENT; final fee exists; not already paid; no successful payment exists; currency and amount valid. Create unique payment attempt and initiate gateway session from Express. Frontend never supplies the trusted amount; use final fee stored in database.

## 12.2 Gateway callback/return routes
Implement gateway-appropriate success, failure, cancellation and IPN/notification handling. Verify the transaction server-side using official verification mechanism. Verify transaction ID, amount, currency, transaction status, merchant/session association, request/payment association, supported signature/validation data. Never trust a browser redirect as proof of payment.

## 12.3 Idempotency and duplicate prevention
Same callback may arrive more than once; same transaction must never be processed twice; multiple successful payments for one request must be prevented; unique indexes and atomic updates; MongoDB transactions where supported; callback processing safe to retry; handle concurrent callbacks; failed/cancelled attempts must not set request PAID; Customer may retry failed/cancelled attempts; only verified successful payment changes payment status to PAID and request status to PAID; create Customer notification after verified payment.

Payment statuses: UNPAID, PENDING, PAID, FAILED. Request statuses remain separate.

Document exact callback flow and testing instructions. Use test/sandbox mode during development; do not switch to live without explicit credentials.

---

# 13. GEMINI AI WASTE MANAGEMENT ASSISTANT

`POST /api/ai/chat` — Gemini on Express backend only. `GEMINI_API_KEY` in environment variables. Support multiple conversation messages.

AI must: explain waste categories; suggest category from descriptions; explain recycling of plastic, paper, glass and metal; explain platform-accepted waste using real active category data; guide collection request process; explain collection workflow; provide waste reduction tips; answer general recycling questions.

System instruction: "You are LOOPWISE's waste management and recycling assistant. Provide clear, practical and responsible guidance. Explain recycling methods, waste categories and collection processes. Use platform category data supplied by the backend when answering which waste types are accepted. Never invent customer requests, payment details, transaction information, collection records, operator assignments or platform statistics. Do not claim access to account data unless the backend explicitly provides authorized context. If information is unavailable, say so clearly. Do not fabricate platform prices or service areas."

Security: limit message length; validate message structure; limit request rate; handle provider timeouts and errors; never expose API key; resist prompt injection overriding system rules; do not pass private account/payment data to Gemini; clean response format.

---

# 14. CLOUDINARY IMAGE UPLOADS

Use Cloudinary. Support waste category images (required), customer/operator profile images (optional), waste images (optional), collection proof images (optional). Authenticated upload endpoints with ownership checks.

Validate MIME type, file extension, actual file content where feasible, file size, allowed formats, max upload size from environment. Do not trust client MIME type alone. Store Cloudinary URL and public ID. Folders: `loopwise/categories`, `loopwise/profiles`, `loopwise/waste`, `loopwise/collection-proofs`. Avoid orphaned files where practical. Never expose Cloudinary API secret to frontend.

---

# 15. NOTIFICATIONS

MongoDB notifications (no WebSockets required). Events: New collection request → Admin; Request approved → Customer and assigned Operator; Request rejected → Customer; Pickup scheduled → Customer; Waste collected → Customer; Payment completed → Customer; Recycling completed → Customer.

Endpoints: `GET /api/notifications`, `PATCH /api/notifications/:id/read`, `PATCH /api/notifications/read-all`. Always derive recipient identity from authenticated user and trusted workflow; never accept arbitrary recipient IDs from clients.

---

# 16. ADVANCED ANALYTICS AND MONGODB AGGREGATION

Real MongoDB aggregation for: total collected waste by category; total recyclable waste; total non-recyclable waste; monthly waste collection; monthly revenue; area-wise collection; recycling center performance; request status distribution.

Definitions: Collected waste = actual recorded collection weight; Recycled waste = recyclable weight in processed recycling records; Non-recycled waste = non-recyclable weight in processed recycling records; Revenue = verified successful payments only; Monthly collection = collection date; Monthly revenue = verified payment date.

Ensure correct timezone boundaries and date grouping. Admin sees platform-wide; Operator sees only assigned work; Customer sees only own metrics. Never count estimated quantities as actual collected quantities. Never count pending/failed payments as revenue.

---

# 17. VALIDATION AND SECURITY

Zod schemas for all request bodies, query parameters, route parameters. Validate registration, login inputs, collection requests, category creation, pricing, operator creation, service areas, scheduling, actual collection weights, recycling records, payment requests, AI messages, uploads.

Security: Helmet; CORS allowlist; rate limiting; safe error handling; input validation; no mass assignment; no unsafe MongoDB operators from user input; no secrets in logs; no stack traces in production responses; secure environment configuration; resource ownership; role-based access; atomic status changes; idempotent payment handling; audit trail for sensitive operations.

Success response: `{ "success": true, "message": "Operation completed successfully", "data": {} }`. Error response: `{ "success": false, "message": "A clear error message", "code": "VALIDATION_ERROR", "errors": [] }`. Appropriate HTTP status codes; no sensitive internal details.

---

# 18. SEARCH, FILTER, SORT AND PAGINATION

Server-side pagination. Query conventions: `page`, `limit`, `search`, `status`, `paymentStatus`, `sortBy`, `sortOrder`, `startDate`, `endDate`. Validate all query parameters. Whitelist sort fields. Cap maximum page size. Consistent metadata: page, limit, total, totalPages, hasNextPage, hasPreviousPage. Relevant pages: admin requests, admin categories, admin operators, admin areas, operator assigned requests, customer requests and payments.

---

# 19. LOGGING, ERROR HANDLING AND OBSERVABILITY

Centralized error middleware; structured logs; request IDs; safe production errors; health endpoint; database connection monitoring; payment event logs without sensitive info; authentication/security event logs; AI provider failure logs. `GET /api/health`. Never expose secrets or database credentials via health checks.

---

# 20. TESTING REQUIREMENTS

Use Vitest/Jest + Supertest. Test at minimum:

- **Auth/RBAC:** public registration always Customer; duplicate email rejected; admin bootstrap protected; only Admin creates Operator; Customer cannot access Admin/Operator APIs; Operator cannot access Admin APIs; inactive account rejected; invalid/expired JWT rejected; Customer cannot access another Customer's request; Operator cannot access another Operator's request.
- **Customer:** active category selection; inactive category rejection; multiple categories; estimated fee calculation; saved price snapshots; active area validation; unique request number; own request listing; cancellation status rules.
- **Admin:** category CRUD and deletion restrictions; Operator creation and deletion restrictions; area CRUD and deletion restrictions; approve and assign; reject with reason; reassign before collection; search/filter/pagination; prevent request deletion with collection/payment records.
- **Operator:** assigned request listing only; schedule pickup; record actual weight; calculate final fee; cannot edit unit price; recycling after payment only; weight reconciliation; complete only after all categories processed.
- **Payment:** session creation; wrong owner rejected; wrong amount rejected; invalid gateway response rejected; failed payment remains unpaid/not paid; cancelled payment retry; duplicate callback idempotency; duplicate successful payment prevention; request/payment statuses update correctly.
- **AI/uploads/notifications:** Gemini error handling; AI response validation; no invented private records; upload type/size validation; correct notification recipients; notification ownership.
- **Analytics:** actual collected weights; processed recycling totals; verified revenue only; correct monthly grouping; operator ownership filters.

Do not use production credentials in tests. Use test databases and mocked external gateway/provider responses. Keep a separate manual sandbox integration checklist.

---

# 21. ENVIRONMENT CONFIGURATION

`.env.example` with all required keys, descriptions and safe placeholder values. Categories: NODE_ENV, PORT, FRONTEND_URL, BACKEND_URL, MONGODB_URI, BETTER_AUTH_SECRET, BETTER_AUTH_URL, BETTER_AUTH_JWT_ISSUER, BETTER_AUTH_JWT_AUDIENCE, BETTER_AUTH_JWT_PUBLIC_KEY_OR_JWKS_URL, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_NAME, CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET, GEMINI_API_KEY, SSLCOMMERZ_STORE_ID, SSLCOMMERZ_STORE_PASSWORD, SSLCOMMERZ_IS_LIVE, SSLCOMMERZ_CURRENCY, REQUEST_NUMBER_PREFIX, MAX_UPLOAD_SIZE_MB, ALLOWED_IMAGE_TYPES. Adapt exact names to the actual implementation. Never commit `.env`.

---

# 22. API CONTRACT AND FRONTEND INTEGRATION

Complete `docs/API_CONTRACT.md`: endpoint, method, authentication, role, request schema, response schema, error cases, pagination format, status transition behavior, ownership rules. Document all public, Customer, Operator, Admin, payment, AI, upload and notification endpoints. Do not rename endpoints or fields without updating the contract.

`docs/DATA_MODEL.md`: exact field names, types, enums, indexes, references, embedded structures.

---

# 23. IMPLEMENTATION PHASES

1. Audit and planning
2. Foundation (Express, MongoDB, Mongoose, errors, logging, env, health)
3. Authentication and RBAC
4. Core resources (categories, areas, requests, admin request management, operator assignment)
5. Collection lifecycle (scheduling, actual weight, final fee, recycling, completion)
6. Payment (SSLCommerz session, callbacks/IPN, verification, idempotency, retry)
7. AI, uploads, notifications
8. Analytics (admin, operator, customer aggregations)
9. Quality and deployment (tests, security checks, docs, deployment, production readiness report)

---

# 24. COMPLETION GATE

Before reporting completion: run TypeScript checks, lint, automated tests, production build; check all route registrations, model indexes, status transitions, resource ownership, payment idempotency, aggregation outputs, environment documentation, frontend API contract, requirement traceability. Create `docs/FINAL_BACKEND_AUDIT.md` reporting for every requirement: PASS (implemented and verified), PARTIAL (implemented, not fully verified), BLOCKED (requires external credential/configuration), FAIL (not implemented or test failed). Never mark an external integration PASS if it has not been tested against its sandbox.

Provide completed features, incomplete features, known issues, required env variables, database setup, seed instructions, admin bootstrap instructions, local development commands, test commands, deployment instructions, API contract location.

**Final quality rule:** A clean architecture is not enough. The complete business workflow must work end-to-end, and the backend must enforce every important rule independently of frontend behavior.
