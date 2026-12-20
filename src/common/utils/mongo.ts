import mongoose from 'mongoose';
import type { SchemaOptions } from 'mongoose';

export const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;

export function isValidObjectIdString(value: unknown): value is string {
  return typeof value === 'string' && OBJECT_ID_REGEX.test(value);
}

export function toObjectId(value: string): mongoose.Types.ObjectId {
  if (!isValidObjectIdString(value)) {
    throw new Error('Invalid ObjectId string');
  }
  return new mongoose.Types.ObjectId(value);
}

/** Escapes user input for safe use inside a RegExp (search filters). */
export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Detects a MongoDB duplicate key error (code 11000) and optionally a specific field. */
export function isDuplicateKeyError(err: unknown, field?: string): boolean {
  const e = err as { code?: number; keyPattern?: Record<string, unknown>; message?: string } | null;
  if (!e || e.code !== 11000) return false;
  if (!field) return true;
  return Boolean(e.keyPattern && field in e.keyPattern);
}

/**
 * Shared schema options: timestamps, no __v, and JSON/object transform that exposes
 * `id` instead of `_id`.
 */
export const baseSchemaOptions: SchemaOptions = {
  timestamps: true,
  versionKey: false,
  toJSON: {
    virtuals: false,
    transform: (_doc: any, ret: any) => {
      if (ret._id !== undefined) {
        ret.id = ret._id.toString();
        delete ret._id;
      }
      return ret;
    },
  },
  toObject: {
    virtuals: false,
    transform: (_doc: any, ret: any) => {
      if (ret._id !== undefined) {
        ret.id = ret._id.toString();
        delete ret._id;
      }
      return ret;
    },
  },
};

export function serialize<T>(doc: { toJSON: () => unknown } | null | undefined): T | null {
  if (!doc) return null;
  return doc.toJSON() as T;
}
