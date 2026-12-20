import { z } from 'zod';
import {
  LIMITS,
  PAYMENT_STATUSES,
  REQUEST_STATUSES,
  TIME_SLOTS,
} from '../../common/constants/index.js';
import {
  dateOnlySchema,
  dateRangeFields,
  dateRangeRefineOptions,
  objectIdSchema,
  paginationFields,
  searchField,
  sortOrderSchema,
  validateDateRange,
} from '../../common/validators/common.js';
import { env } from '../../config/env.js';
import { addDaysToDateOnly, todayInTimeZone } from '../../common/utils/dates.js';

function isBookablePreferredDate(value: string): boolean {
  const today = todayInTimeZone(env.ANALYTICS_TIMEZONE);
  const maxDate = addDaysToDateOnly(today, env.MAX_ADVANCE_BOOKING_DAYS);
  return value >= today && value <= maxDate;
}

function isNotFutureDate(value: string): boolean {
  return value <= todayInTimeZone(env.ANALYTICS_TIMEZONE);
}

export const requestIdParamsSchema = z.strictObject({ id: objectIdSchema });

const weightSchema = z
  .number()
  .int('Weight must be an integer number of grams')
  .min(1, 'Weight must be positive')
  .max(LIMITS.MAX_WEIGHT_GRAMS_PER_ITEM);

export const createRequestItemSchema = z
  .strictObject({
    categoryId: objectIdSchema,
    estimatedWeight: weightSchema,
    description: z.string().trim().min(1).max(500).optional(),
    wasteImageUrl: z.string().trim().url().max(600).optional(),
    imagePublicId: z.string().trim().min(1).max(300).optional(),
  })
  .refine((item) => (item.wasteImageUrl === undefined) === (item.imagePublicId === undefined), {
    message: 'wasteImageUrl and imagePublicId must be provided together',
    path: ['imagePublicId'],
  });

export const createRequestBodySchema = z.strictObject({
  items: z
    .array(createRequestItemSchema)
    .min(1, 'At least one waste category is required')
    .max(LIMITS.MAX_REQUEST_ITEMS, `At most ${LIMITS.MAX_REQUEST_ITEMS} items are allowed`)
    .refine(
      (items) => new Set(items.map((i) => i.categoryId.toLowerCase())).size === items.length,
      { message: 'Each waste category may appear only once in a request' },
    ),
  pickup: z.strictObject({
    address: z.string().trim().min(5).max(500),
    areaId: objectIdSchema,
    city: z.string().trim().min(2).max(120),
    preferredDate: dateOnlySchema.refine(
      isBookablePreferredDate,
      `preferredDate must be today or within the next ${env.MAX_ADVANCE_BOOKING_DAYS} days`,
    ),
    preferredTimeSlot: z.enum(TIME_SLOTS),
    instructions: z.string().trim().max(1000).optional(),
  }),
});

export const customerListRequestsQuerySchema = z
  .strictObject({
    ...paginationFields,
    ...dateRangeFields,
    search: searchField,
    status: z.enum(REQUEST_STATUSES).optional(),
    sortBy: z
      .enum(['createdAt', 'updatedAt', 'preferredDate', 'estimatedFee', 'finalFee'])
      .default('createdAt'),
    sortOrder: sortOrderSchema,
  })
  .refine(validateDateRange, dateRangeRefineOptions);

export const operatorListRequestsQuerySchema = z
  .strictObject({
    ...paginationFields,
    ...dateRangeFields,
    search: searchField,
    status: z.enum(REQUEST_STATUSES).optional(),
    sortBy: z
      .enum(['createdAt', 'updatedAt', 'preferredDate', 'estimatedFee', 'finalFee'])
      .default('createdAt'),
    sortOrder: sortOrderSchema,
  })
  .refine(validateDateRange, dateRangeRefineOptions);

export const adminListRequestsQuerySchema = z
  .strictObject({
    ...paginationFields,
    ...dateRangeFields,
    search: searchField,
    status: z.enum(REQUEST_STATUSES).optional(),
    paymentStatus: z.enum(PAYMENT_STATUSES).optional(),
    sortBy: z
      .enum(['createdAt', 'updatedAt', 'preferredDate', 'estimatedFee', 'finalFee', 'status'])
      .default('createdAt'),
    sortOrder: sortOrderSchema,
  })
  .refine(validateDateRange, dateRangeRefineOptions);

export const approveRequestBodySchema = z.strictObject({
  operatorId: objectIdSchema,
});

export const rejectRequestBodySchema = z.strictObject({
  reason: z.string().trim().min(3, 'Rejection reason is required').max(500),
});

export const reassignRequestBodySchema = z.strictObject({
  operatorId: objectIdSchema,
});

export const cancelRequestBodySchema = z
  .strictObject({
    reason: z.string().trim().min(3).max(500).optional(),
  })
  .optional()
  .transform((v) => v ?? {});

export const scheduleRequestBodySchema = z.strictObject({
  confirmedDate: dateOnlySchema.refine(
    (value) => value >= todayInTimeZone(env.ANALYTICS_TIMEZONE),
    'confirmedDate cannot be in the past',
  ),
  confirmedTimeSlot: z.enum(TIME_SLOTS),
});

export const collectionItemBodySchema = z.strictObject({
  categoryId: objectIdSchema,
  actualWeight: weightSchema,
});

export const collectionRequestBodySchema = z
  .strictObject({
    items: z
      .array(collectionItemBodySchema)
      .min(1)
      .max(LIMITS.MAX_REQUEST_ITEMS)
      .refine(
        (items) => new Set(items.map((i) => i.categoryId.toLowerCase())).size === items.length,
        { message: 'Duplicate category entries are not allowed' },
      ),
    collectionNotes: z.string().trim().max(1000).optional(),
    collectionDate: dateOnlySchema.refine(isNotFutureDate, 'collectionDate cannot be in the future').optional(),
    collectionProofUrl: z.string().trim().url().max(600).optional(),
    collectionProofPublicId: z.string().trim().min(1).max(300).optional(),
  })
  .refine(
    (data) => (data.collectionProofUrl === undefined) === (data.collectionProofPublicId === undefined),
    { message: 'collectionProofUrl and collectionProofPublicId must be provided together', path: ['collectionProofPublicId'] },
  );

export type CreateRequestBody = z.infer<typeof createRequestBodySchema>;
export type CustomerListRequestsQuery = z.infer<typeof customerListRequestsQuerySchema>;
export type OperatorListRequestsQuery = z.infer<typeof operatorListRequestsQuerySchema>;
export type AdminListRequestsQuery = z.infer<typeof adminListRequestsQuerySchema>;
export type ApproveRequestBody = z.infer<typeof approveRequestBodySchema>;
export type RejectRequestBody = z.infer<typeof rejectRequestBodySchema>;
export type ReassignRequestBody = z.infer<typeof reassignRequestBodySchema>;
export type CancelRequestBody = z.infer<typeof cancelRequestBodySchema>;
export type ScheduleRequestBody = z.infer<typeof scheduleRequestBodySchema>;
export type CollectionRequestBody = z.infer<typeof collectionRequestBodySchema>;
