import { z } from 'zod';
import {
  LIMITS,
  RECYCLING_PROCESSING_STATUSES,
} from '../../common/constants/index.js';
import {
  objectIdSchema,
  paginationFields,
  searchField,
  sortOrderSchema,
} from '../../common/validators/common.js';

export const recyclingRecordInputSchema = z.strictObject({
  categoryId: objectIdSchema,
  actualWeight: z
    .number()
    .int('Weight must be an integer number of grams')
    .min(1)
    .max(LIMITS.MAX_WEIGHT_GRAMS_PER_ITEM)
    .optional(),
  recyclableWeight: z
    .number()
    .int('Weight must be an integer number of grams')
    .min(0)
    .max(LIMITS.MAX_WEIGHT_GRAMS_PER_ITEM),
  nonRecyclableWeight: z
    .number()
    .int('Weight must be an integer number of grams')
    .min(0)
    .max(LIMITS.MAX_WEIGHT_GRAMS_PER_ITEM),
  recyclingCenterId: objectIdSchema.optional(),
  processingNotes: z.string().trim().max(1000).optional(),
  processingStatus: z.enum(RECYCLING_PROCESSING_STATUSES).optional(),
});

export const updateRecyclingBodySchema = z.strictObject({
  records: z
    .array(recyclingRecordInputSchema)
    .min(1, 'At least one recycling record is required')
    .max(LIMITS.MAX_REQUEST_ITEMS)
    .refine(
      (records) => new Set(records.map((r) => r.categoryId.toLowerCase())).size === records.length,
      { message: 'Duplicate category entries are not allowed in a single submission' },
    ),
});

export const operatorRecyclingListQuerySchema = z.strictObject({
  ...paginationFields,
  search: searchField,
  sortBy: z.enum(['createdAt', 'updatedAt']).default('createdAt'),
  sortOrder: sortOrderSchema,
});

export type UpdateRecyclingBody = z.infer<typeof updateRecyclingBodySchema>;
export type OperatorRecyclingListQuery = z.infer<typeof operatorRecyclingListQuerySchema>;
