import { ObjectId, type Collection, type Filter, type Sort } from 'mongodb';
import { getDb } from '../config/database.js';
import { ROLES, type Role } from '../common/constants/index.js';
import { escapeRegex, isValidObjectIdString } from '../common/utils/mongo.js';
import type { AuthUser, PublicUser } from './types.js';

/**
 * Repository for the Better Auth-owned `user` collection.
 * Better Auth remains the single owner of credentials/sessions; this module only
 * reads and updates whitelisted profile/role/status fields for business logic.
 */

function usersCollection(): Collection<Record<string, any>> {
  return getDb().collection('user');
}

function idFilter(id: string): Record<string, unknown> {
  if (isValidObjectIdString(id)) return { _id: new ObjectId(id) };
  return { _id: id as unknown as ObjectId };
}

function userRefFilter(field: string, id: string): Record<string, unknown> {
  if (isValidObjectIdString(id)) {
    const oid = new ObjectId(id);
    return { $or: [{ [field]: oid }, { [field]: id }] };
  }
  return { [field]: id };
}

export type { AuthUser, PublicUser };

export function mapAuthUser(doc: Record<string, any>): AuthUser {
  const id = doc._id instanceof ObjectId ? doc._id.toHexString() : String(doc._id ?? doc.id);
  const role: Role = (ROLES as readonly string[]).includes(doc.role) ? (doc.role as Role) : 'CUSTOMER';
  return {
    id,
    name: String(doc.name ?? ''),
    email: String(doc.email ?? ''),
    phone: doc.phone ?? null,
    role,
    isActive: doc.isActive !== false,
    mustChangePassword: doc.mustChangePassword === true,
    emailVerified: doc.emailVerified === true,
    image: doc.image ?? null,
    imagePublicId: doc.imagePublicId ?? null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export function toPublicUser(user: AuthUser): PublicUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone ?? null,
    role: user.role,
    isActive: user.isActive,
    mustChangePassword: user.mustChangePassword,
    image: user.image ?? null,
  };
}

export async function findAuthUserById(id: string): Promise<AuthUser | null> {
  if (!id) return null;
  const doc = await usersCollection().findOne(idFilter(id));
  return doc ? mapAuthUser(doc) : null;
}

export async function findAuthUserByEmail(email: string): Promise<AuthUser | null> {
  const doc = await usersCollection().findOne({ email: email.trim().toLowerCase() });
  return doc ? mapAuthUser(doc) : null;
}

export async function findAuthUserByEmailAnyCase(email: string): Promise<AuthUser | null> {
  const exact = await findAuthUserByEmail(email);
  if (exact) return exact;
  const escaped = escapeRegex(email.trim());
  const doc = await usersCollection().findOne({ email: { $regex: `^${escaped}$`, $options: 'i' } });
  return doc ? mapAuthUser(doc) : null;
}

export async function findAuthUsersByIds(ids: string[]): Promise<Map<string, AuthUser>> {
  const unique = Array.from(new Set(ids.filter(Boolean)));
  const result = new Map<string, AuthUser>();
  if (unique.length === 0) return result;
  const objectIds = unique.filter(isValidObjectIdString).map((id) => new ObjectId(id));
  const doc = await usersCollection()
    .find({ $or: [{ _id: { $in: objectIds } }, { _id: { $in: unique as unknown as ObjectId[] } }] })
    .toArray();
  for (const d of doc) {
    const mapped = mapAuthUser(d);
    result.set(mapped.id, mapped);
  }
  return result;
}

export async function countUsersByRole(role: Role): Promise<number> {
  return usersCollection().countDocuments({ role });
}

export async function findActiveUserIdsByRole(role: Role): Promise<string[]> {
  const docs = await usersCollection()
    .find({ role, isActive: { $ne: false } }, { projection: { _id: 1 } })
    .toArray();
  return docs.map((d) => (d._id instanceof ObjectId ? d._id.toHexString() : String(d._id)));
}

export async function findUserIdsByNameSearch(term: string, limit = 500): Promise<string[]> {
  if (!term.trim()) return [];
  const escaped = escapeRegex(term.trim());
  const docs = await usersCollection()
    .find({ name: { $regex: escaped, $options: 'i' } }, { projection: { _id: 1 } })
    .limit(limit)
    .toArray();
  return docs.map((d) => (d._id instanceof ObjectId ? d._id.toHexString() : String(d._id)));
}

export interface ListAuthUsersOptions {
  role: Role;
  search?: string;
  isActive?: boolean;
  sortBy: 'name' | 'email' | 'createdAt' | 'updatedAt';
  sortOrder: 'asc' | 'desc';
  page: number;
  limit: number;
}

export async function listAuthUsers(options: ListAuthUsersOptions): Promise<{ users: AuthUser[]; total: number }> {
  const filter: Filter<Record<string, any>> = { role: options.role };
  if (typeof options.isActive === 'boolean') {
    filter.isActive = options.isActive ? { $ne: false } : false;
  }
  if (options.search?.trim()) {
    const escaped = escapeRegex(options.search.trim());
    const rx = { $regex: escaped, $options: 'i' };
    filter.$or = [{ name: rx }, { email: rx }, { phone: rx }];
  }
  const sort: Sort = { [options.sortBy]: options.sortOrder === 'asc' ? 1 : -1, _id: 1 };
  const col = usersCollection();
  const [docs, total] = await Promise.all([
    col
      .find(filter)
      .sort(sort)
      .skip((options.page - 1) * options.limit)
      .limit(options.limit)
      .toArray(),
    col.countDocuments(filter),
  ]);
  return { users: docs.map(mapAuthUser), total };
}

export interface AuthUserUpdate {
  name?: string;
  phone?: string | null;
  role?: Role;
  isActive?: boolean;
  mustChangePassword?: boolean;
  emailVerified?: boolean;
  image?: string | null;
  imagePublicId?: string | null;
}

export async function updateAuthUser(id: string, updates: AuthUserUpdate): Promise<AuthUser | null> {
  const set: Record<string, unknown> = { updatedAt: new Date() };
  for (const key of [
    'name',
    'phone',
    'role',
    'isActive',
    'mustChangePassword',
    'emailVerified',
    'image',
    'imagePublicId',
  ] as const) {
    if (updates[key] !== undefined) set[key] = updates[key];
  }
  const res = await usersCollection().findOneAndUpdate(idFilter(id), { $set: set }, { returnDocument: 'after' });
  return res ? mapAuthUser(res) : null;
}

export async function clearMustChangePasswordByUserId(userId: string): Promise<void> {
  await usersCollection().updateOne(idFilter(userId), { $set: { mustChangePassword: false, updatedAt: new Date() } });
}

export async function deleteAuthSessionsForUser(id: string): Promise<void> {
  await getDb().collection('session').deleteMany(userRefFilter('userId', id));
}

/** Deletes a Better Auth user and associated sessions/accounts (only for unused accounts). */
export async function deleteAuthUserCascade(id: string): Promise<boolean> {
  const db = getDb();
  await db.collection('session').deleteMany(userRefFilter('userId', id));
  await db.collection('account').deleteMany(userRefFilter('userId', id));
  const res = await usersCollection().deleteOne(idFilter(id));
  return res.deletedCount === 1;
}
