import { z } from 'zod';
import { PAYMENT_RECORD_STATUSES } from '../../common/constants/index.js';
import {
  dateRangeFields,
  dateRangeRefineOptions,
  objectIdSchema,
  paginationFields,
  searchField,
  sortOrderSchema,
  validateDateRange,
} from '../../common/validators/common.js';

export const paymentRequestIdParamsSchema = z.strictObject({ requestId: objectIdSchema });
export const paymentIdParamsSchema = z.strictObject({ id: objectIdSchema });

export const createPaymentSessionBodySchema = z
  .strictObject({
    idempotencyKey: z.string().trim().min(8).max(100).optional(),
  })
  .optional()
  .transform((v) => v ?? {});

export const customerListPaymentsQuerySchema = z
  .strictObject({
    ...paginationFields,
    ...dateRangeFields,
    search: searchField,
    status: z.enum(PAYMENT_RECORD_STATUSES).optional(),
    sortBy: z.enum(['createdAt', 'updatedAt', 'paidAt', 'amount']).default('createdAt'),
    sortOrder: sortOrderSchema,
  })
  .refine(validateDateRange, dateRangeRefineOptions);

export type CreatePaymentSessionBody = z.infer<typeof createPaymentSessionBodySchema>;
export type CustomerListPaymentsQuery = z.infer<typeof customerListPaymentsQuerySchema>;
