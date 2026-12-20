import { z } from 'zod';
import { ACTIVE_STATUSES } from '../../common/constants/index.js';
import {
  nonEmptyUpdate,
  objectIdSchema,
  paginationFields,
  searchField,
  sortOrderSchema,
} from '../../common/validators/common.js';

const areaFields = {
  areaName: z.string().trim().min(2).max(120),
  cityOrDistrict: z.string().trim().min(2).max(120),
  description: z.string().trim().min(5).max(2000),
  status: z.enum(ACTIVE_STATUSES),
};

export const areaIdParamsSchema = z.strictObject({ id: objectIdSchema });

export const createAreaBodySchema = z.strictObject({
  areaName: areaFields.areaName,
  cityOrDistrict: areaFields.cityOrDistrict,
  description: areaFields.description,
  status: areaFields.status.optional().default('ACTIVE'),
});

export const updateAreaBodySchema = z
  .strictObject({
    areaName: areaFields.areaName.optional(),
    cityOrDistrict: areaFields.cityOrDistrict.optional(),
    description: areaFields.description.optional(),
    status: areaFields.status.optional(),
  })
  .refine((data) => nonEmptyUpdate(data), {
    message: 'At least one field must be provided for update',
  });

export const adminListAreasQuerySchema = z.strictObject({
  ...paginationFields,
  search: searchField,
  status: z.enum(ACTIVE_STATUSES).optional(),
  sortBy: z.enum(['areaName', 'cityOrDistrict', 'status', 'createdAt', 'updatedAt']).default('createdAt'),
  sortOrder: sortOrderSchema,
});

export const publicListAreasQuerySchema = z.strictObject({
  ...paginationFields,
  search: searchField,
});

export type CreateAreaBody = z.infer<typeof createAreaBodySchema>;
export type UpdateAreaBody = z.infer<typeof updateAreaBodySchema>;
export type AdminListAreasQuery = z.infer<typeof adminListAreasQuerySchema>;
export type PublicListAreasQuery = z.infer<typeof publicListAreasQuerySchema>;
