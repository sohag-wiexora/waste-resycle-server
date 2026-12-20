import { z } from 'zod';
import { LIMITS } from '../constants/index.js';
import { isValidDateOnly } from '../utils/dates.js';

export const emailSchema = z.string().trim().toLowerCase().email('A valid email address is required').max(254);

export const phoneSchema = z
  .string()
  .trim()
  .min(6, 'Phone number must be at least 6 characters')
  .max(20, 'Phone number must be at most 20 characters')
  .regex(/^[+]?[0-9-\s()]{6,20}$/, 'Invalid phone number format');

export const objectIdSchema = z
  .string()
  .regex(/^[a-fA-F0-9]{24}$/, 'Invalid identifier format');

export const dateOnlySchema = z
  .string()
  .refine(isValidDateOnly, 'Date must be a valid calendar date in YYYY-MM-DD format');

export const paginationFields = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(LIMITS.MAX_PAGE_SIZE).default(10),
};

export const sortOrderSchema = z.enum(['asc', 'desc']).default('desc');

export const searchField = z.string().trim().max(100).optional();

export const dateRangeFields = {
  startDate: dateOnlySchema.optional(),
  endDate: dateOnlySchema.optional(),
};

export function validateDateRange<T extends { startDate?: string; endDate?: string }>(query: T): boolean {
  if (query.startDate && query.endDate) return query.startDate <= query.endDate;
  return true;
}

export const dateRangeRefineOptions = {
  message: 'startDate must be on or before endDate',
  path: ['startDate'],
};

export const nonEmptyUpdate = (data: Record<string, unknown>): boolean =>
  Object.values(data).some((v) => v !== undefined);
