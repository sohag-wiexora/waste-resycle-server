import { z } from 'zod';
import { ACTIVE_STATUSES, LIMITS } from '../../common/constants/index.js';
import {
  nonEmptyUpdate,
  objectIdSchema,
  paginationFields,
  searchField,
  sortOrderSchema,
} from '../../common/validators/common.js';

const acceptedExamplesSchema = z
  .array(z.string().trim().min(1).max(80))
  .max(30, 'At most 30 accepted waste examples are allowed');

const categoryFields = {
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().min(5).max(2000),
  imageUrl: z.string().trim().url().max(600),
  imagePublicId: z.string().trim().min(1).max(300),
  acceptedWasteExamples: acceptedExamplesSchema,
  pricePerKg: z.number().int().min(1).max(LIMITS.MAX_PRICE_PER_KG_MINOR),
  status: z.enum(ACTIVE_STATUSES),
};

export const categoryIdParamsSchema = z.strictObject({ id: objectIdSchema });

export const createCategoryBodySchema = z.strictObject({
  name: categoryFields.name,
  description: categoryFields.description,
  imageUrl: categoryFields.imageUrl,
  imagePublicId: categoryFields.imagePublicId,
  acceptedWasteExamples: categoryFields.acceptedWasteExamples.optional().default([]),
  pricePerKg: categoryFields.pricePerKg,
  status: categoryFields.status.optional().default('ACTIVE'),
});

export const updateCategoryBodySchema = z
  .strictObject({
    name: categoryFields.name.optional(),
    description: categoryFields.description.optional(),
    imageUrl: categoryFields.imageUrl.optional(),
    imagePublicId: categoryFields.imagePublicId.optional(),
    acceptedWasteExamples: categoryFields.acceptedWasteExamples.optional(),
    pricePerKg: categoryFields.pricePerKg.optional(),
    status: categoryFields.status.optional(),
  })
  .refine((data) => (data.imageUrl === undefined) === (data.imagePublicId === undefined), {
    message: 'imageUrl and imagePublicId must be provided together',
    path: ['imagePublicId'],
  })
  .refine((data) => nonEmptyUpdate(data), {
    message: 'At least one field must be provided for update',
  });

export const adminListCategoriesQuerySchema = z.strictObject({
  ...paginationFields,
  search: searchField,
  status: z.enum(ACTIVE_STATUSES).optional(),
  sortBy: z.enum(['name', 'pricePerKg', 'status', 'createdAt', 'updatedAt']).default('createdAt'),
  sortOrder: sortOrderSchema,
});

export const publicListCategoriesQuerySchema = z.strictObject({
  ...paginationFields,
  search: searchField,
});

export type CreateCategoryBody = z.infer<typeof createCategoryBodySchema>;
export type UpdateCategoryBody = z.infer<typeof updateCategoryBodySchema>;
export type AdminListCategoriesQuery = z.infer<typeof adminListCategoriesQuerySchema>;
export type PublicListCategoriesQuery = z.infer<typeof publicListCategoriesQuerySchema>;
