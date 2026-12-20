import type { Server } from 'node:http';
import mongoose from 'mongoose';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { getAuth, ensureAuthIndexes, resetAuthInstance } from '../../src/auth/auth.js';
import { resetJwksCache } from '../../src/auth/jwt.js';
import {
  deleteAuthSessionsForUser,
  updateAuthUser,
} from '../../src/auth/user.repository.js';
import type { Role } from '../../src/common/constants/index.js';
import { connectDatabase, disconnectDatabase } from '../../src/config/database.js';
import { ServiceAreaModel } from '../../src/modules/areas/area.model.js';
import { WasteCategoryModel } from '../../src/modules/categories/category.model.js';
import { RecyclingCenterModel } from '../../src/modules/recycling-centers/recycling-center.model.js';
import { cloudinaryClient } from '../../src/modules/uploads/cloudinary.client.js';
import { sslcommerzClient } from '../../src/modules/payments/sslcommerz.client.js';

export const TEST_PORT = 4599;
export const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;

let server: Server | null = null;

export async function startTestServer(): Promise<void> {
  await connectDatabase(process.env.MONGODB_URI as string);
  await ensureAuthIndexes();
  // By default never contact Cloudinary in tests; upload tests override these stubs.
  cloudinaryClient.destroy = async () => {};
  const app = createApp();
  // Register all models/imports before syncing indexes.
  await Promise.all(Object.values(mongoose.models).map((model) => model.createIndexes()));
  await new Promise<void>((resolve, reject) => {
    const s = app.listen(TEST_PORT, '127.0.0.1', () => {
      server = s;
      resolve();
    });
    s.once('error', reject);
  });
}

export async function stopTestServer(): Promise<void> {
  if (server) {
    const s = server;
    server = null;
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }
  await disconnectDatabase();
  resetJwksCache();
  resetAuthInstance();
}

export async function clearDatabase(): Promise<void> {
  // Clearing the database also removes Better Auth JWKS keys; drop the cached
  // remote JWKS so newly minted keys in the next test are fetched immediately.
  resetJwksCache();
  const db = mongoose.connection.db;
  if (!db) return;
  const collections = await db.listCollections().toArray();
  await Promise.all(
    collections
      .filter((c) => !c.name.startsWith('system.'))
      .map((c) => db.collection(c.name).deleteMany({})),
  );
}

export interface TestUser {
  id: string;
  email: string;
  password: string;
  name: string;
  role: Role;
  token: string;
  cookie: string;
  authHeader: { Authorization: string };
}

export const DEFAULT_PASSWORD = 'TestPass123!';

/** Registers through the public Better Auth HTTP endpoint (always creates a CUSTOMER). */
export async function signUpPublic(input: {
  email: string;
  password?: string;
  name?: string;
  phone?: string;
}): Promise<{ id: string; status: number; body: any }> {
  const res = await request(BASE_URL)
    .post('/api/auth/sign-up/email')
    .send({
      email: input.email,
      password: input.password ?? DEFAULT_PASSWORD,
      name: input.name ?? 'Test User',
      phone: input.phone ?? '+8801700000000',
    });
  return { id: String(res.body?.user?.id ?? ''), status: res.status, body: res.body };
}

export async function loginUser(email: string, password: string): Promise<TestUser> {
  const res = await request(BASE_URL).post('/api/auth/sign-in/email').send({ email, password });
  if (res.status !== 200) {
    throw new Error(`Login failed for ${email}: ${res.status} ${JSON.stringify(res.body)}`);
  }
  const raw = res.headers['set-cookie'] as unknown as string[] | string | undefined;
  const cookieList = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const cookie = cookieList.map((c) => c.split(';')[0]).join('; ');
  const tokenRes = await request(BASE_URL).get('/api/auth/token').set('Cookie', cookie);
  if (tokenRes.status !== 200 || typeof tokenRes.body?.token !== 'string') {
    throw new Error(`Token fetch failed for ${email}: ${tokenRes.status} ${JSON.stringify(tokenRes.body)}`);
  }
  const user = res.body.user;
  return {
    id: String(user.id),
    email,
    password,
    name: String(user.name),
    role: user.role,
    token: tokenRes.body.token,
    cookie,
    authHeader: { Authorization: `Bearer ${tokenRes.body.token}` },
  };
}

/**
 * Creates a user and forces a role directly in the database (test-only helper).
 * Production role assignment happens only through bootstrap/Admin endpoints.
 */
export async function createUser(
  role: Role,
  overrides: { email?: string; name?: string; phone?: string; isActive?: boolean; mustChangePassword?: boolean } = {},
): Promise<TestUser> {
  const email = overrides.email ?? `${role.toLowerCase()}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;
  const signed = await signUpPublic({
    email,
    name: overrides.name ?? `${role} User`,
    phone: overrides.phone,
  });
  if (signed.status !== 200 && signed.status !== 201) {
    throw new Error(`Sign up failed: ${signed.status} ${JSON.stringify(signed.body)}`);
  }
  await updateAuthUser(signed.id, {
    role,
    isActive: overrides.isActive ?? true,
    mustChangePassword: overrides.mustChangePassword ?? false,
  });
  await deleteAuthSessionsForUser(signed.id);
  if (overrides.isActive === false) {
    // Deactivated users cannot sign in (enforced by Better Auth hooks), so skip login.
    return {
      id: signed.id,
      email,
      password: DEFAULT_PASSWORD,
      name: overrides.name ?? `${role} User`,
      role,
      token: '',
      cookie: '',
      authHeader: { Authorization: 'Bearer inactive' },
    };
  }
  const loggedIn = await loginUser(email, DEFAULT_PASSWORD);
  return { ...loggedIn, role };
}

export const createCustomer = (overrides?: { email?: string; name?: string }): Promise<TestUser> =>
  createUser('CUSTOMER', overrides);
export const createOperator = (overrides?: { email?: string; name?: string; isActive?: boolean }): Promise<TestUser> =>
  createUser('OPERATOR', overrides);
export const createAdmin = (overrides?: { email?: string; name?: string }): Promise<TestUser> =>
  createUser('ADMIN', overrides);

export function bearer(token: string): { Authorization: string } {
  return { Authorization: `Bearer ${token}` };
}

export function futureDate(days = 2): string {
  // Asia/Dhaka is UTC+6; using UTC date here is safe for dates within 1..59 days.
  const d = new Date(Date.now() + days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

export async function seedCategory(
  overrides: Partial<{
    name: string;
    pricePerKg: number;
    status: 'ACTIVE' | 'INACTIVE';
    description: string;
    acceptedWasteExamples: string[];
  }> = {},
) {
  const name = overrides.name ?? `Category ${Math.random().toString(36).slice(2, 8)}`;
  const doc = await WasteCategoryModel.create({
    name,
    normalizedName: name.trim().toLowerCase(),
    description: overrides.description ?? `Description for ${name}`,
    imageUrl: `https://res.cloudinary.com/demo/image/upload/${encodeURIComponent(name)}.png`,
    imagePublicId: `tests/categories/${name}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    acceptedWasteExamples: overrides.acceptedWasteExamples ?? ['Bottles', 'Containers'],
    pricePerKg: overrides.pricePerKg ?? 5000,
    status: overrides.status ?? 'ACTIVE',
    createdBy: 'test-seed',
  });
  return doc;
}

export async function seedArea(
  overrides: Partial<{ areaName: string; cityOrDistrict: string; status: 'ACTIVE' | 'INACTIVE' }> = {},
) {
  const areaName = overrides.areaName ?? `Area ${Math.random().toString(36).slice(2, 8)}`;
  const cityOrDistrict = overrides.cityOrDistrict ?? 'Dhaka';
  const doc = await ServiceAreaModel.create({
    areaName,
    normalizedName: areaName.trim().toLowerCase(),
    cityOrDistrict,
    description: `Description for ${areaName}`,
    status: overrides.status ?? 'ACTIVE',
  });
  return doc;
}

export async function seedCenter(overrides: Partial<{ name: string; status: 'ACTIVE' | 'INACTIVE' }> = {}) {
  const name = overrides.name ?? `Center ${Math.random().toString(36).slice(2, 8)}`;
  const doc = await RecyclingCenterModel.create({
    name,
    normalizedName: name.trim().toLowerCase(),
    location: 'Dhaka, Bangladesh',
    description: 'Test recycling center',
    status: overrides.status ?? 'ACTIVE',
    isDemoData: true,
  });
  return doc;
}

export async function createRequestViaApi(
  customer: TestUser,
  opts: { categoryIds: string[]; weights?: number[]; areaId: string; preferredDate?: string },
): Promise<any> {
  const res = await request(BASE_URL)
    .post('/api/customer/requests')
    .set(customer.authHeader)
    .send({
      items: opts.categoryIds.map((categoryId, i) => ({
        categoryId,
        estimatedWeight: opts.weights?.[i] ?? 2000,
      })),
      pickup: {
        address: 'House 12, Road 5, Test Area',
        areaId: opts.areaId,
        city: 'Dhaka',
        preferredDate: opts.preferredDate ?? futureDate(2),
        preferredTimeSlot: 'MORNING',
      },
    });
  if (res.status !== 201) {
    throw new Error(`Create request failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body.data.request;
}

export async function approveRequestViaApi(admin: TestUser, requestId: string, operatorId: string): Promise<any> {
  const res = await request(BASE_URL)
    .patch(`/api/admin/requests/${requestId}/approve`)
    .set(admin.authHeader)
    .send({ operatorId });
  if (res.status !== 200) {
    throw new Error(`Approve failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body.data.request;
}

export async function scheduleViaApi(operator: TestUser, requestId: string, date?: string): Promise<any> {
  const res = await request(BASE_URL)
    .patch(`/api/operator/requests/${requestId}/schedule`)
    .set(operator.authHeader)
    .send({ confirmedDate: date ?? futureDate(3), confirmedTimeSlot: 'AFTERNOON' });
  if (res.status !== 200) {
    throw new Error(`Schedule failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body.data.request;
}

export async function collectViaApi(
  operator: TestUser,
  requestId: string,
  items: Array<{ categoryId: string; actualWeight: number }>,
  collectionDate?: string,
): Promise<any> {
  const res = await request(BASE_URL)
    .patch(`/api/operator/requests/${requestId}/collection`)
    .set(operator.authHeader)
    .send({ items, ...(collectionDate ? { collectionDate } : {}), collectionNotes: 'Collected for test' });
  if (res.status !== 200) {
    throw new Error(`Collection failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body.data.request;
}

export async function getAllUsersCount(): Promise<number> {
  return mongoose.connection.db!.collection('user').countDocuments();
}

export function getAuthInstance() {
  return getAuth();
}

/**
 * Drives a request in AWAITING_PAYMENT through a stubbed SSLCommerz session and
 * verified success callback so the request ends up PAID.
 */
export async function payRequestViaApi(customer: TestUser, requestId: string): Promise<{ transactionId: string; paymentId: string }> {
  const sessions = new Map<string, { amount: string; currency: string }>();
  sslcommerzClient.initSession = async (params) => {
    sessions.set(params.transactionId, { amount: params.amount, currency: params.currency });
    return {
      gatewayPageUrl: `https://sandbox.sslcommerz.com/pay/${params.transactionId}`,
      sessionKey: `sess_${params.transactionId}`,
    };
  };
  sslcommerzClient.validateTransaction = async (validationId) => {
    const tx = validationId.replace(/^val_/, '');
    const s = sessions.get(tx);
    return {
      validationStatus: 'VALID',
      transactionId: tx,
      validationId,
      amount: s?.amount,
      currency: s?.currency,
      storeId: 'testbox',
      sessionKey: `sess_${tx}`,
      bankTransactionId: 'BANKTX123',
      cardType: 'VISA',
      riskLevel: 'Low',
    };
  };

  const sessionRes = await request(BASE_URL)
    .post(`/api/payments/${requestId}/session`)
    .set(customer.authHeader)
    .send({});
  if (sessionRes.status !== 201) {
    throw new Error(`Payment session failed: ${sessionRes.status} ${JSON.stringify(sessionRes.body)}`);
  }
  const txId: string = sessionRes.body.data.payment.transactionId;
  const cb = await request(BASE_URL)
    .post('/api/payments/sslcommerz/success')
    .send({ tran_id: txId, val_id: `val_${txId}`, status: 'VALID' });
  if (cb.status !== 302) {
    throw new Error(`Payment callback failed: ${cb.status} ${JSON.stringify(cb.body)}`);
  }
  return { transactionId: txId, paymentId: sessionRes.body.data.payment.id };
}

/** Loads a minimal 1x1 PNG buffer for upload tests. */
export const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==',
  'base64',
);
