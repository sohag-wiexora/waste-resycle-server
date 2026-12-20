import { z } from 'zod';
import {
  emailSchema,
  nonEmptyUpdate,
  objectIdSchema,
  paginationFields,
  phoneSchema,
  searchField,
  sortOrderSchema,
} from '../../common/validators/common.js';

export const operatorIdParamsSchema = z.strictObject({ id: objectIdSchema });

export const adminListOperatorsQuerySchema = z.strictObject({
  ...paginationFields,
  search: searchField,
  isActive: z
    .preprocess((v) => {
      if (v === undefined) return undefined;
      if (v === true || v === 'true' || v === '1') return true;
      if (v === false || v === 'false' || v === '0') return false;
      return v;
    }, z.boolean().optional()),
  sortBy: z.enum(['name', 'email', 'createdAt', 'updatedAt']).default('createdAt'),
  sortOrder: sortOrderSchema,
});

export const createOperatorBodySchema = z.strictObject({
  name: z.string().trim().min(2).max(100),
  email: emailSchema,
  phone: phoneSchema,
  temporaryPassword: z
    .string()
    .min(8, 'Temporary password must be at least 8 characters')
    .max(128, 'Temporary password is too long')
    .refine(
      (v) => /[A-Za-z]/.test(v) && /[0-9]/.test(v),
      'Temporary password must contain at least one letter and one number',
    ),
});

export const updateOperatorBodySchema = z
  .strictObject({
    name: z.string().trim().min(2).max(100).optional(),
    phone: phoneSchema.optional(),
    isActive: z.boolean().optional(),
  })
  .refine((data) => nonEmptyUpdate(data), { message: 'At least one field must be provided for update' });

export const updateProfileBodySchema = z
  .strictObject({
    name: z.string().trim().min(2).max(100).optional(),
    phone: phoneSchema.optional(),
    imageUrl: z.string().trim().url().max(600).optional(),
    imagePublicId: z.string().trim().min(1).max(300).optional(),
  })
  .refine((data) => (data.imageUrl === undefined) === (data.imagePublicId === undefined), {
    message: 'imageUrl and imagePublicId must be provided together',
    path: ['imagePublicId'],
  })
  .refine((data) => nonEmptyUpdate(data), { message: 'At least one field must be provided for update' });

export type AdminListOperatorsQuery = z.infer<typeof adminListOperatorsQuerySchema>;
export type CreateOperatorBody = z.infer<typeof createOperatorBodySchema>;
export type UpdateOperatorBody = z.infer<typeof updateOperatorBodySchema>;
export type UpdateProfileBody = z.infer<typeof updateProfileBodySchema>;
