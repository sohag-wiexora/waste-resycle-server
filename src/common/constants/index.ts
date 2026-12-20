/**
 * Shared enums and constants. These are the exact allowed values used by
 * models, validation schemas, services and the API contract.
 */

export const ROLES = ['ADMIN', 'OPERATOR', 'CUSTOMER'] as const;
export type Role = (typeof ROLES)[number];

export const REQUEST_STATUSES = [
  'REQUESTED',
  'APPROVED',
  'REJECTED',
  'SCHEDULED',
  'COLLECTED',
  'AWAITING_PAYMENT',
  'PAID',
  'COMPLETED',
  'CANCELLED',
] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const PAYMENT_STATUSES = ['UNPAID', 'PENDING', 'PAID', 'FAILED'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PAYMENT_RECORD_STATUSES = ['PENDING', 'PAID', 'FAILED'] as const;
export type PaymentRecordStatus = (typeof PAYMENT_RECORD_STATUSES)[number];

export const RECYCLING_PROCESSING_STATUSES = ['PENDING', 'PROCESSED'] as const;
export type RecyclingProcessingStatus = (typeof RECYCLING_PROCESSING_STATUSES)[number];

export const ACTIVE_STATUSES = ['ACTIVE', 'INACTIVE'] as const;
export type ActiveStatus = (typeof ACTIVE_STATUSES)[number];

export const TIME_SLOTS = ['MORNING', 'AFTERNOON', 'EVENING'] as const;
export type TimeSlot = (typeof TIME_SLOTS)[number];

export const TIME_SLOT_LABELS: Record<TimeSlot, string> = {
  MORNING: 'Morning (08:00 - 12:00)',
  AFTERNOON: 'Afternoon (12:00 - 16:00)',
  EVENING: 'Evening (16:00 - 20:00)',
};

/** Request statuses in which a collection has been physically recorded (actual weights exist). */
export const COLLECTED_REQUEST_STATUSES: readonly RequestStatus[] = [
  'AWAITING_PAYMENT',
  'PAID',
  'COMPLETED',
];

/** Statuses a customer may cancel from (pre-collection only). */
export const CUSTOMER_CANCELLABLE_STATUSES: readonly RequestStatus[] = [
  'REQUESTED',
  'APPROVED',
  'SCHEDULED',
];

/** Statuses an admin may cancel from (pre-collection only). */
export const ADMIN_CANCELLABLE_STATUSES: readonly RequestStatus[] = [
  'REQUESTED',
  'APPROVED',
  'SCHEDULED',
];

/** Customer dashboard "pending" = in-progress before collection is recorded. */
export const CUSTOMER_PENDING_STATUSES: readonly RequestStatus[] = [
  'REQUESTED',
  'APPROVED',
  'SCHEDULED',
];

/** Statuses from which an admin may reject a request (before scheduling/collection). */
export const ADMIN_REJECTABLE_STATUSES: readonly RequestStatus[] = ['REQUESTED', 'APPROVED'];

/** Statuses in which an admin may (re)assign an operator (before collection starts). */
export const ADMIN_ASSIGNABLE_STATUSES: readonly RequestStatus[] = ['APPROVED', 'SCHEDULED'];

export const NOTIFICATION_TYPES = [
  'REQUEST_CREATED',
  'REQUEST_APPROVED',
  'REQUEST_REJECTED',
  'REQUEST_CANCELLED',
  'REQUEST_REASSIGNED',
  'PICKUP_SCHEDULED',
  'WASTE_COLLECTED',
  'PAYMENT_COMPLETED',
  'RECYCLING_COMPLETED',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const UPLOAD_PURPOSES = [
  'CATEGORY_IMAGE',
  'PROFILE_IMAGE',
  'WASTE_IMAGE',
  'COLLECTION_PROOF',
] as const;
export type UploadPurpose = (typeof UPLOAD_PURPOSES)[number];

export const UPLOAD_FOLDERS: Record<UploadPurpose, string> = {
  CATEGORY_IMAGE: 'loopwise/categories',
  PROFILE_IMAGE: 'loopwise/profiles',
  WASTE_IMAGE: 'loopwise/waste',
  COLLECTION_PROOF: 'loopwise/collection-proofs',
};

export const PAYMENT_GATEWAY_NAME = 'SSLCOMMERZ' as const;

/** Money is stored in integer minor units (poisha for BDT, 1 BDT = 100 poisha). */
export const CURRENCY_MINOR_UNIT_FACTOR = 100;

/** Numeric limits (keep integer arithmetic exact and inputs sane). */
export const LIMITS = {
  MAX_REQUEST_ITEMS: 20,
  MAX_WEIGHT_GRAMS_PER_ITEM: 1_000_000, // 1000 kg
  MAX_PRICE_PER_KG_MINOR: 10_000_000, // 100,000 BDT per kg
  MAX_PAGE_SIZE: 100,
  MAX_MESSAGE_CHARS: 1500,
  MAX_AI_MESSAGES: 20,
  MAX_TOTAL_AI_CHARS: 12000,
} as const;

export const ERROR_CODES = {
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  FORBIDDEN: 'FORBIDDEN',
  ACCOUNT_INACTIVE: 'ACCOUNT_INACTIVE',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  INVALID_TRANSITION: 'INVALID_TRANSITION',
  RATE_LIMITED: 'RATE_LIMITED',
  SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE',
  PAYMENT_PENDING: 'PAYMENT_PENDING',
  PAYMENT_GATEWAY_ERROR: 'PAYMENT_GATEWAY_ERROR',
  UPLOAD_ERROR: 'UPLOAD_ERROR',
  AI_TIMEOUT: 'AI_TIMEOUT',
  AI_PROVIDER_ERROR: 'AI_PROVIDER_ERROR',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
} as const;
export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];
