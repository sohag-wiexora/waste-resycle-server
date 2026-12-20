import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { toObjectId } from '../src/common/utils/mongo.js';
import { NotificationModel } from '../src/modules/notifications/notification.model.js';
import { UploadAssetModel } from '../src/modules/uploads/upload-asset.model.js';
import { cloudinaryClient } from '../src/modules/uploads/cloudinary.client.js';
import {
  BASE_URL,
  approveRequestViaApi,
  clearDatabase,
  collectViaApi,
  createAdmin,
  createCustomer,
  createOperator,
  createRequestViaApi,
  DEFAULT_PASSWORD,
  loginUser,
  scheduleViaApi,
  seedArea,
  seedCategory,
  startTestServer,
  stopTestServer,
} from './helpers/app.js';

async function createAsset(ownerId: string, purpose: 'CATEGORY_IMAGE' | 'PROFILE_IMAGE' | 'WASTE_IMAGE' | 'COLLECTION_PROOF', suffix: string) {
  const publicId = `loopwise-test/${purpose.toLowerCase()}/${suffix}`;
  return UploadAssetModel.create({
    ownerId: toObjectId(ownerId),
    purpose,
    url: `https://res.cloudinary.com/demo/image/upload/${publicId}.png`,
    publicId,
    mimeType: 'image/png',
    bytes: 120,
    originalName: `${suffix}.png`,
  });
}

describe('Admin API: categories, areas, operators and request management', () => {
  beforeAll(async () => {
    await startTestServer();
  });
  afterAll(async () => {
    await stopTestServer();
  });
  beforeEach(async () => {
    await clearDatabase();
    cloudinaryClient.destroy = async () => {};
  });

  it('admin category CRUD: create with verified upload, duplicate checks, validation, update/cleanup, usage guards', async () => {
    const admin = await createAdmin();
    const destroyed: string[] = [];
    cloudinaryClient.destroy = async (publicId: string) => {
      destroyed.push(publicId);
    };

    const asset = await createAsset(admin.id, 'CATEGORY_IMAGE', 'plastic-1');

    // Unverified imagePublicId (never uploaded) is rejected.
    const badImage = await request(BASE_URL)
      .post('/api/admin/categories')
      .set(admin.authHeader)
      .send({
        name: 'Bad Image Cat',
        description: 'Category with an unverified image',
        imageUrl: asset.url,
        imagePublicId: 'not-uploaded/xyz',
        pricePerKg: 5000,
      });
    expect(badImage.status).toBe(422);

    // Wrong URL for a valid uploaded asset is rejected.
    const wrongUrl = await request(BASE_URL)
      .post('/api/admin/categories')
      .set(admin.authHeader)
      .send({
        name: 'Wrong Url Cat',
        description: 'Category with a mismatched url',
        imageUrl: 'https://example.com/other.png',
        imagePublicId: asset.publicId,
        pricePerKg: 5000,
      });
    expect(wrongUrl.status).toBe(422);

    // Invalid price (zero / non-integer / too large) rejected.
    for (const pricePerKg of [0, -100, 12.5, 10_000_000_000]) {
      const res = await request(BASE_URL)
        .post('/api/admin/categories')
        .set(admin.authHeader)
        .send({
          name: `Bad Price ${pricePerKg}`,
          description: 'Category with invalid price',
          imageUrl: asset.url,
          imagePublicId: asset.publicId,
          pricePerKg,
        });
      expect(res.status, `price ${pricePerKg}`).toBe(422);
    }

    // Valid creation.
    const created = await request(BASE_URL)
      .post('/api/admin/categories')
      .set(admin.authHeader)
      .send({
        name: 'Plastic Bottles',
        description: 'Clean PET bottles and plastic containers',
        imageUrl: asset.url,
        imagePublicId: asset.publicId,
        acceptedWasteExamples: ['Water bottles', 'Containers'],
        pricePerKg: 4500,
      });
    expect(created.status).toBe(201);
    const cat = created.body.data.category;
    expect(cat).toMatchObject({
      name: 'Plastic Bottles',
      pricePerKg: 4500,
      status: 'ACTIVE',
      acceptedWasteExamples: ['Water bottles', 'Containers'],
    });
    expect(cat.id).toBeTruthy();
    const firstAsset = await UploadAssetModel.findOne({ publicId: asset.publicId });
    expect(firstAsset?.consumedAt).toBeInstanceOf(Date);

    // Reusing the already-consumed upload is rejected.
    const reuse = await request(BASE_URL)
      .post('/api/admin/categories')
      .set(admin.authHeader)
      .send({
        name: 'Another Plastic',
        description: 'Trying to reuse an upload',
        imageUrl: asset.url,
        imagePublicId: asset.publicId,
        pricePerKg: 4000,
      });
    expect(reuse.status).toBe(422);

    // Duplicate name (case/space-insensitive) rejected.
    const asset2 = await createAsset(admin.id, 'CATEGORY_IMAGE', 'plastic-2');
    const dup = await request(BASE_URL)
      .post('/api/admin/categories')
      .set(admin.authHeader)
      .send({
        name: '  plastic   bottles ',
        description: 'Duplicate category name',
        imageUrl: asset2.url,
        imagePublicId: asset2.publicId,
        pricePerKg: 4200,
      });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('CONFLICT');

    // Second category for list/filter/sort tests.
    const paperAsset = await createAsset(admin.id, 'CATEGORY_IMAGE', 'paper-1');
    const paper = await request(BASE_URL)
      .post('/api/admin/categories')
      .set(admin.authHeader)
      .send({
        name: 'Paper & Cardboard',
        description: 'Newspapers, cartons and office paper',
        imageUrl: paperAsset.url,
        imagePublicId: paperAsset.publicId,
        pricePerKg: 2500,
        status: 'INACTIVE',
      });
    expect(paper.status).toBe(201);

    const list = await request(BASE_URL)
      .get('/api/admin/categories?search=plastic&status=ACTIVE')
      .set(admin.authHeader);
    expect(list.status).toBe(200);
    expect(list.body.data.items).toHaveLength(1);
    expect(list.body.data.items[0].id).toBe(cat.id);
    expect(list.body.data.meta.total).toBe(1);

    const adminDetail = await request(BASE_URL).get(`/api/admin/categories/${cat.id}`).set(admin.authHeader);
    expect(adminDetail.status).toBe(200);
    expect(adminDetail.body.data.category).toMatchObject({ usageCount: 0, isUsed: false });

    // Public catalog hides the inactive paper category.
    const publicList = await request(BASE_URL).get('/api/categories');
    expect(publicList.body.data.items.map((c: any) => c.id)).toEqual([cat.id]);
    const inactivePublic = await request(BASE_URL).get(`/api/categories/${paper.body.data.category.id}`);
    expect(inactivePublic.status).toBe(404);

    // Update price/status and replace image: old asset destroyed and removed from registry.
    const replacement = await createAsset(admin.id, 'CATEGORY_IMAGE', 'plastic-new');
    const updated = await request(BASE_URL)
      .patch(`/api/admin/categories/${cat.id}`)
      .set(admin.authHeader)
      .send({
        pricePerKg: 5200,
        status: 'ACTIVE',
        imageUrl: replacement.url,
        imagePublicId: replacement.publicId,
        acceptedWasteExamples: ['PET bottles'],
      });
    expect(updated.status).toBe(200);
    expect(updated.body.data.category).toMatchObject({
      pricePerKg: 5200,
      imagePublicId: replacement.publicId,
      acceptedWasteExamples: ['PET bottles'],
    });
    expect(destroyed).toContain(asset.publicId);
    expect(await UploadAssetModel.findOne({ publicId: asset.publicId })).toBeNull();

    // Empty PATCH rejected.
    const emptyPatch = await request(BASE_URL)
      .patch(`/api/admin/categories/${cat.id}`)
      .set(admin.authHeader)
      .send({});
    expect(emptyPatch.status).toBe(422);

    // Category used by a request cannot be deleted; unused can.
    const customer = await createCustomer();
    const area = await seedArea();
    const creq = await createRequestViaApi(customer, {
      categoryIds: [cat.id],
      areaId: area._id.toString(),
    });
    expect(creq.id).toBeTruthy();

    const deleteUsed = await request(BASE_URL).delete(`/api/admin/categories/${cat.id}`).set(admin.authHeader);
    expect(deleteUsed.status).toBe(409);
    expect(deleteUsed.body.code).toBe('CONFLICT');

    const usage = await request(BASE_URL).get(`/api/admin/categories/${cat.id}`).set(admin.authHeader);
    expect(usage.body.data.category).toMatchObject({ usageCount: 1, isUsed: true });

    const deleteUnused = await request(BASE_URL)
      .delete(`/api/admin/categories/${paper.body.data.category.id}`)
      .set(admin.authHeader);
    expect(deleteUnused.status).toBe(200);
    expect(deleteUnused.body.data).toMatchObject({ deleted: true });
    expect(destroyed).toContain(paperAsset.publicId);
    expect((await request(BASE_URL).get(`/api/admin/categories/${paper.body.data.category.id}`).set(admin.authHeader)).status).toBe(404);
  });

  it('admin area CRUD: duplicate per city, cross-city allowance, public visibility and usage guards', async () => {
    const admin = await createAdmin();

    const created = await request(BASE_URL)
      .post('/api/admin/areas')
      .set(admin.authHeader)
      .send({
        areaName: 'Dhanmondi',
        cityOrDistrict: 'Dhaka',
        description: 'Dhanmondi residential area',
      });
    expect(created.status).toBe(201);
    const area = created.body.data.area;
    expect(area).toMatchObject({ areaName: 'Dhanmondi', cityOrDistrict: 'Dhaka', status: 'ACTIVE' });

    // Duplicate name in same city (case-insensitive) rejected.
    const dupSameCity = await request(BASE_URL)
      .post('/api/admin/areas')
      .set(admin.authHeader)
      .send({ areaName: ' dhanmondi ', cityOrDistrict: 'dhaka', description: 'Duplicate in same city' });
    expect(dupSameCity.status).toBe(409);

    // Same name in different city allowed.
    const otherCity = await request(BASE_URL)
      .post('/api/admin/areas')
      .set(admin.authHeader)
      .send({ areaName: 'Dhanmondi', cityOrDistrict: 'Chattogram', description: 'Same name elsewhere' });
    expect(otherCity.status).toBe(201);

    // Validation errors.
    for (const payload of [
      { areaName: 'A', cityOrDistrict: 'Dhaka', description: 'Too short name' },
      { areaName: 'Valid Area', cityOrDistrict: 'D', description: 'Too short city' },
      { areaName: 'Valid Area', cityOrDistrict: 'Dhaka', description: 'abc' },
      { areaName: 'Valid Area', cityOrDistrict: 'Dhaka', description: 'Valid description', status: 'DELETED' },
      { areaName: 'Valid Area', cityOrDistrict: 'Dhaka', description: 'Valid description', extra: true },
    ]) {
      const res = await request(BASE_URL).post('/api/admin/areas').set(admin.authHeader).send(payload);
      expect(res.status).toBe(422);
    }

    // Update to conflict with existing sibling in same city.
    const otherCityId = otherCity.body.data.area.id;
    const conflictUpdate = await request(BASE_URL)
      .patch(`/api/admin/areas/${otherCityId}`)
      .set(admin.authHeader)
      .send({ cityOrDistrict: 'Dhaka' });
    expect(conflictUpdate.status).toBe(409);

    const updated = await request(BASE_URL)
      .patch(`/api/admin/areas/${area.id}`)
      .set(admin.authHeader)
      .send({ description: 'Updated description for Dhanmondi', status: 'INACTIVE' });
    expect(updated.status).toBe(200);
    expect(updated.body.data.area).toMatchObject({ description: 'Updated description for Dhanmondi', status: 'INACTIVE' });

    const publicAreas = await request(BASE_URL).get('/api/areas');
    expect(publicAreas.status).toBe(200);
    expect(publicAreas.body.data.items.map((a: any) => a.id)).not.toContain(area.id);
    expect(publicAreas.body.data.items.map((a: any) => a.id)).toContain(otherCityId);

    const adminList = await request(BASE_URL)
      .get('/api/admin/areas?search=chattogram&status=ACTIVE')
      .set(admin.authHeader);
    expect(adminList.body.data.items.map((a: any) => a.id)).toEqual([otherCityId]);

    const adminDetail = await request(BASE_URL).get(`/api/admin/areas/${otherCityId}`).set(admin.authHeader);
    expect(adminDetail.body.data.area).toMatchObject({ usageCount: 0, isUsed: false });

    // Usage guard: used area cannot be deleted.
    const customer = await createCustomer();
    const cat = await seedCategory();
    await createRequestViaApi(customer, { categoryIds: [cat._id.toString()], areaId: otherCityId });
    const deleteUsed = await request(BASE_URL).delete(`/api/admin/areas/${otherCityId}`).set(admin.authHeader);
    expect(deleteUsed.status).toBe(409);
    const deleteUnused = await request(BASE_URL).delete(`/api/admin/areas/${area.id}`).set(admin.authHeader);
    expect(deleteUnused.status).toBe(200);
    expect(deleteUnused.body.data.deleted).toBe(true);
  });

  it('operator account lifecycle: create with temporary password, forced password change, update, deactivate, delete guards', async () => {
    const admin = await createAdmin();

    // Weak/invalid temporary passwords rejected by validation.
    const baseOperator = {
      name: 'Fresh Operator',
      email: 'fresh.operator@example.com',
      phone: '+8801712345678',
      temporaryPassword: 'TempPass123',
    };
    for (const temporaryPassword of ['short1', 'alllettersonly', '1234567890']) {
      const bad = await request(BASE_URL)
        .post('/api/admin/operators')
        .set(admin.authHeader)
        .send({ ...baseOperator, temporaryPassword });
      expect(bad.status).toBe(422);
    }

    // Invalid phone/email rejected.
    const badEmail = await request(BASE_URL)
      .post('/api/admin/operators')
      .set(admin.authHeader)
      .send({ ...baseOperator, email: 'not-an-email' });
    expect(badEmail.status).toBe(422);
    const badPhone = await request(BASE_URL)
      .post('/api/admin/operators')
      .set(admin.authHeader)
      .send({ ...baseOperator, phone: 'abc' });
    expect(badPhone.status).toBe(422);

    // Privilege escalation fields rejected by strict validation.
    const escalated = await request(BASE_URL)
      .post('/api/admin/operators')
      .set(admin.authHeader)
      .send({ ...baseOperator, role: 'ADMIN', isActive: true });
    expect(escalated.status).toBe(422);

    const created = await request(BASE_URL).post('/api/admin/operators').set(admin.authHeader).send(baseOperator);
    expect(created.status).toBe(201);
    const operator = created.body.data.operator;
    expect(operator).toMatchObject({
      name: 'Fresh Operator',
      email: 'fresh.operator@example.com',
      role: 'OPERATOR',
      isActive: true,
      mustChangePassword: true,
    });
    expect(operator.password).toBeUndefined();
    expect(operator.id).toBeTruthy();

    // Duplicate email (case-insensitive) rejected.
    const dup = await request(BASE_URL)
      .post('/api/admin/operators')
      .set(admin.authHeader)
      .send({ ...baseOperator, email: 'FRESH.OPERATOR@example.com', name: 'Another Operator' });
    expect(dup.status).toBe(409);

    // Operator can log in but is blocked from business APIs until changing temporary password.
    const logged = await loginUser('fresh.operator@example.com', 'TempPass123');
    expect(logged.role).toBe('OPERATOR');
    const blocked = await request(BASE_URL).get('/api/operator/requests').set(logged.authHeader);
    expect(blocked.status).toBe(403);
    expect(blocked.body.errors?.[0]?.reason).toBe('PASSWORD_CHANGE_REQUIRED');

    // Admin endpoints still reject operators.
    const opOnAdmin = await request(BASE_URL).get('/api/admin/operators').set(logged.authHeader);
    expect(opOnAdmin.status).toBe(403);

    const changed = await request(BASE_URL)
      .post('/api/auth/change-password')
      .set('Cookie', logged.cookie)
      .send({ currentPassword: 'TempPass123', newPassword: 'ChangedPass456' });
    expect([200, 201]).toContain(changed.status);

    const relogged = await loginUser('fresh.operator@example.com', 'ChangedPass456');
    const allowed = await request(BASE_URL).get('/api/operator/requests').set(relogged.authHeader);
    expect(allowed.status).toBe(200);

    // List/filter/search operators.
    await createOperator({ name: 'Other Operator' });
    const list = await request(BASE_URL)
      .get('/api/admin/operators?search=fresh&isActive=true&sortBy=name&sortOrder=asc')
      .set(admin.authHeader);
    expect(list.status).toBe(200);
    expect(list.body.data.items).toHaveLength(1);
    expect(list.body.data.items[0].id).toBe(operator.id);
    expect(list.body.data.items[0].mustChangePassword).toBe(false);
    const listInactive = await request(BASE_URL).get('/api/admin/operators?isActive=false').set(admin.authHeader);
    expect(listInactive.body.data.items).toHaveLength(0);

    // Detail includes statistics and recent assigned requests.
    const cat = await seedCategory();
    const area = await seedArea();
    const customer = await createCustomer();
    const creq = await createRequestViaApi(customer, { categoryIds: [cat._id.toString()], areaId: area._id.toString() });
    await approveRequestViaApi(admin, creq.id, operator.id);
    const detail = await request(BASE_URL).get(`/api/admin/operators/${operator.id}`).set(admin.authHeader);
    expect(detail.status).toBe(200);
    expect(detail.body.data.operator).toMatchObject({ id: operator.id, role: 'OPERATOR' });
    expect(detail.body.data.statistics).toMatchObject({ totalAssignedRequests: 1, completedRequests: 0, collectedRequests: 0 });
    expect(detail.body.data.recentAssignedRequests).toHaveLength(1);
    expect(detail.body.data.recentAssignedRequests[0].id).toBe(creq.id);

    // Admin GET detail of non-operator (customer id) returns 404.
    const nonOp = await request(BASE_URL).get(`/api/admin/operators/${customer.id}`).set(admin.authHeader);
    expect(nonOp.status).toBe(404);

    // Update operator name/phone.
    const updated = await request(BASE_URL)
      .patch(`/api/admin/operators/${operator.id}`)
      .set(admin.authHeader)
      .send({ name: 'Renamed Operator', phone: '+8801798765432' });
    expect(updated.status).toBe(200);
    expect(updated.body.data.operator).toMatchObject({ name: 'Renamed Operator', phone: '+8801798765432' });

    // Cannot delete an operator with assigned requests.
    const deleteAssigned = await request(BASE_URL).delete(`/api/admin/operators/${operator.id}`).set(admin.authHeader);
    expect(deleteAssigned.status).toBe(409);

    // Deactivation blocks existing JWTs immediately (DB user checked per request) and invalidates login.
    const deactivated = await request(BASE_URL)
      .patch(`/api/admin/operators/${operator.id}`)
      .set(admin.authHeader)
      .send({ isActive: false });
    expect(deactivated.status).toBe(200);
    expect(deactivated.body.data.operator.isActive).toBe(false);

    const blockedToken = await request(BASE_URL).get('/api/operator/requests').set(relogged.authHeader);
    expect(blockedToken.status).toBe(403);
    expect(blockedToken.body.code).toBe('ACCOUNT_INACTIVE');
    const blockedMe = await request(BASE_URL).get('/api/auth/me').set(relogged.authHeader);
    expect(blockedMe.status).toBe(403);

    // New login is refused for deactivated accounts.
    const loginRes = await request(BASE_URL)
      .post('/api/auth/sign-in/email')
      .send({ email: 'fresh.operator@example.com', password: 'ChangedPass456' });
    expect(loginRes.status).toBeGreaterThanOrEqual(400);
    expect(loginRes.status).toBeLessThan(500);

    // Unassigned operator can be deleted; login no longer works and records are gone.
    const deletable = await createOperator({ email: 'deletable@example.com' });
    const deleted = await request(BASE_URL).delete(`/api/admin/operators/${deletable.id}`).set(admin.authHeader);
    expect(deleted.status).toBe(200);
    expect(deleted.body.data).toMatchObject({ id: deletable.id, deleted: true });
    const deletedLogin = await request(BASE_URL)
      .post('/api/auth/sign-in/email')
      .send({ email: 'deletable@example.com', password: DEFAULT_PASSWORD });
    expect(deletedLogin.status).toBeGreaterThanOrEqual(400);
    expect((await request(BASE_URL).get(`/api/admin/operators/${deletable.id}`).set(admin.authHeader)).status).toBe(404);

    // Empty update rejected.
    const emptyUpdate = await request(BASE_URL)
      .patch(`/api/admin/operators/${operator.id}`)
      .set(admin.authHeader)
      .send({});
    expect(emptyUpdate.status).toBe(422);
  });

  it('admin request management: list/filter/search/detail, reject, reassign and cancel rules with notifications', async () => {
    const [admin, op1, op2, customer, otherCustomer] = await Promise.all([
      createAdmin(),
      createOperator({ name: 'Operator Alpha' }),
      createOperator({ name: 'Operator Beta' }),
      createCustomer({ name: 'Karim Uddin' }),
      createCustomer({ name: 'Other Person' }),
    ]);
    const cat = await seedCategory({ name: 'Plastic', pricePerKg: 4500 });
    const cat2 = await seedCategory({ name: 'Paper', pricePerKg: 2500 });
    const area = await seedArea();

    const r1 = await createRequestViaApi(customer, { categoryIds: [cat._id.toString()], areaId: area._id.toString() });
    const r2 = await createRequestViaApi(customer, {
      categoryIds: [cat2._id.toString()],
      weights: [3000],
      areaId: area._id.toString(),
    });
    const r3 = await createRequestViaApi(otherCustomer, { categoryIds: [cat._id.toString()], areaId: area._id.toString() });

    // List all with pagination, status filter, customer-name search, request-number search and fee sort.
    const all = await request(BASE_URL).get('/api/admin/requests?limit=2&page=1').set(admin.authHeader);
    expect(all.status).toBe(200);
    expect(all.body.data.items).toHaveLength(2);
    expect(all.body.data.meta).toMatchObject({ page: 1, limit: 2, total: 3, totalPages: 2, hasNextPage: true });

    const searchByName = await request(BASE_URL).get('/api/admin/requests?search=Karim').set(admin.authHeader);
    expect(searchByName.body.data.meta.total).toBe(2);
    for (const item of searchByName.body.data.items) {
      expect(item.customer).toMatchObject({ id: customer.id, name: 'Karim Uddin' });
    }
    const searchByNumber = await request(BASE_URL)
      .get(`/api/admin/requests?search=${encodeURIComponent(r3.requestNumber)}`)
      .set(admin.authHeader);
    expect(searchByNumber.body.data.items.map((i: any) => i.id)).toEqual([r3.id]);

    const filteredStatus = await request(BASE_URL).get('/api/admin/requests?status=REQUESTED&paymentStatus=UNPAID').set(admin.authHeader);
    expect(filteredStatus.body.data.meta.total).toBe(3);
    const emptyStatus = await request(BASE_URL).get('/api/admin/requests?status=PAID').set(admin.authHeader);
    expect(emptyStatus.body.data.meta.total).toBe(0);

    const sorted = await request(BASE_URL)
      .get('/api/admin/requests?sortBy=estimatedFee&sortOrder=desc&limit=10')
      .set(admin.authHeader);
    expect(sorted.body.data.items[0].id).toBe(r1.id);

    // Bad query rejected.
    expect((await request(BASE_URL).get('/api/admin/requests?limit=999').set(admin.authHeader)).status).toBe(422);
    expect((await request(BASE_URL).get('/api/admin/requests?startDate=2026-02-01&endDate=2026-01-01').set(admin.authHeader)).status).toBe(422);

    // Detail includes customer, items, timeline and payments array.
    const detail = await request(BASE_URL).get(`/api/admin/requests/${r1.id}`).set(admin.authHeader);
    expect(detail.status).toBe(200);
    expect(detail.body.data.request).toMatchObject({ id: r1.id, status: 'REQUESTED', paymentStatus: 'UNPAID' });
    expect(detail.body.data.request.customer).toMatchObject({ id: customer.id, email: customer.email });
    expect(detail.body.data.request.payments).toEqual([]);
    expect(detail.body.data.request.timeline).toHaveLength(1);
    expect((await request(BASE_URL).get('/api/admin/requests/64b7f0c2f1a2b3c4d5e6f7a8').set(admin.authHeader)).status).toBe(404);

    // Reject rules: reason required; REQUESTED -> REJECTED; cannot reject/approve again.
    const noReason = await request(BASE_URL).patch(`/api/admin/requests/${r3.id}/reject`).set(admin.authHeader).send({});
    expect(noReason.status).toBe(422);
    const shortReason = await request(BASE_URL).patch(`/api/admin/requests/${r3.id}/reject`).set(admin.authHeader).send({ reason: 'x' });
    expect(shortReason.status).toBe(422);

    const rejected = await request(BASE_URL)
      .patch(`/api/admin/requests/${r3.id}/reject`)
      .set(admin.authHeader)
      .send({ reason: 'Waste type not accepted in this area' });
    expect(rejected.status).toBe(200);
    expect(rejected.body.data.request).toMatchObject({
      status: 'REJECTED',
      rejectionReason: 'Waste type not accepted in this area',
    });
    expect(rejected.body.data.request.timeline.at(-1)).toMatchObject({ status: 'REJECTED', actorRole: 'ADMIN' });
    expect(await NotificationModel.countDocuments({ recipientId: otherCustomer.id, type: 'REQUEST_REJECTED' })).toBe(1);

    const rejectAgain = await request(BASE_URL)
      .patch(`/api/admin/requests/${r3.id}/reject`)
      .set(admin.authHeader)
      .send({ reason: 'Trying again after rejection' });
    expect(rejectAgain.status).toBe(409);
    expect(rejectAgain.body.code).toBe('INVALID_TRANSITION');
    const approveRejected = await request(BASE_URL)
      .patch(`/api/admin/requests/${r3.id}/approve`)
      .set(admin.authHeader)
      .send({ operatorId: op1.id });
    expect(approveRejected.status).toBe(409);

    // Reject from APPROVED also allowed.
    const r4 = await createRequestViaApi(otherCustomer, { categoryIds: [cat._id.toString()], areaId: area._id.toString() });
    await approveRequestViaApi(admin, r4.id, op1.id);
    const rejectApproved = await request(BASE_URL)
      .patch(`/api/admin/requests/${r4.id}/reject`)
      .set(admin.authHeader)
      .send({ reason: 'Customer requested cancellation' });
    expect(rejectApproved.status).toBe(200);
    expect(rejectApproved.body.data.request.status).toBe('REJECTED');

    // Reassign from APPROVED: old operator loses access, new operator gains access and is notified.
    await approveRequestViaApi(admin, r1.id, op1.id);
    const reassignInvalid = await request(BASE_URL)
      .patch(`/api/admin/requests/${r1.id}/reassign`)
      .set(admin.authHeader)
      .send({ operatorId: customer.id });
    expect(reassignInvalid.status).toBe(422);
    const inactiveOp = await createOperator({ isActive: false });
    const reassignInactive = await request(BASE_URL)
      .patch(`/api/admin/requests/${r1.id}/reassign`)
      .set(admin.authHeader)
      .send({ operatorId: inactiveOp.id });
    expect(reassignInactive.status).toBe(422);

    const reassigned = await request(BASE_URL)
      .patch(`/api/admin/requests/${r1.id}/reassign`)
      .set(admin.authHeader)
      .send({ operatorId: op2.id });
    expect(reassigned.status).toBe(200);
    expect(reassigned.body.data.request).toMatchObject({ status: 'APPROVED', assignedOperatorId: op2.id });
    expect(reassigned.body.data.request.assignedOperator).toMatchObject({ id: op2.id });
    expect(reassigned.body.data.request.timeline.at(-1)).toMatchObject({
      status: 'APPROVED',
      actorRole: 'ADMIN',
      note: 'Reassigned to Operator Beta',
    });

    expect(await NotificationModel.countDocuments({ recipientId: op2.id, type: 'REQUEST_REASSIGNED' })).toBe(1);
    expect(await NotificationModel.countDocuments({ recipientId: op1.id, type: 'REQUEST_REASSIGNED' })).toBe(1);
    expect(await NotificationModel.countDocuments({ recipientId: customer.id, type: 'REQUEST_REASSIGNED' })).toBe(1);

    const op1Detail = await request(BASE_URL).get(`/api/operator/requests/${r1.id}`).set(op1.authHeader);
    expect(op1Detail.status).toBe(404);
    const op2Detail = await request(BASE_URL).get(`/api/operator/requests/${r1.id}`).set(op2.authHeader);
    expect(op2Detail.status).toBe(200);
    expect(op2Detail.body.data.request.assignedOperatorId).toBe(op2.id);
    const op1List = await request(BASE_URL).get('/api/operator/requests').set(op1.authHeader);
    expect(op1List.body.data.items.map((i: any) => i.id)).not.toContain(r1.id);

    // Reassign from SCHEDULED allowed.
    await scheduleViaApi(op2, r1.id);
    const reassignScheduled = await request(BASE_URL)
      .patch(`/api/admin/requests/${r1.id}/reassign`)
      .set(admin.authHeader)
      .send({ operatorId: op1.id });
    expect(reassignScheduled.status).toBe(200);
    expect(reassignScheduled.body.data.request.assignedOperatorId).toBe(op1.id);
    expect(reassignScheduled.body.data.request.status).toBe('SCHEDULED');

    // Reassign after collection is rejected.
    const r2Approved = await approveRequestViaApi(admin, r2.id, op1.id);
    expect(r2Approved.status).toBe('APPROVED');
    await scheduleViaApi(op1, r2.id);
    await collectViaApi(op1, r2.id, [{ categoryId: cat2._id.toString(), actualWeight: 2500 }]);
    const reassignCollected = await request(BASE_URL)
      .patch(`/api/admin/requests/${r2.id}/reassign`)
      .set(admin.authHeader)
      .send({ operatorId: op2.id });
    expect(reassignCollected.status).toBe(409);
    expect(reassignCollected.body.code).toBe('INVALID_TRANSITION');

    // Admin cancel from SCHEDULED notifies customer and assigned operator; cancel after collection rejected.
    const cancelScheduled = await request(BASE_URL)
      .patch(`/api/admin/requests/${r1.id}/cancel`)
      .set(admin.authHeader)
      .send({ reason: 'Operational issue' });
    expect(cancelScheduled.status).toBe(200);
    expect(cancelScheduled.body.data.request.status).toBe('CANCELLED');
    expect(await NotificationModel.countDocuments({ recipientId: customer.id, type: 'REQUEST_CANCELLED' })).toBe(1);
    expect(await NotificationModel.countDocuments({ recipientId: op1.id, type: 'REQUEST_CANCELLED' })).toBe(1);

    const cancelCollected = await request(BASE_URL)
      .patch(`/api/admin/requests/${r2.id}/cancel`)
      .set(admin.authHeader)
      .send({});
    expect(cancelCollected.status).toBe(409);

    // Delete rules: deletable before collection/payment; blocked once collection/payment data exists.
    const r5 = await createRequestViaApi(customer, { categoryIds: [cat._id.toString()], areaId: area._id.toString() });
    const deleted = await request(BASE_URL).delete(`/api/admin/requests/${r5.id}`).set(admin.authHeader);
    expect(deleted.status).toBe(200);
    expect(deleted.body.data).toMatchObject({ id: r5.id, deleted: true });
    expect((await request(BASE_URL).get(`/api/admin/requests/${r5.id}`).set(admin.authHeader)).status).toBe(404);

    const deleteCollected = await request(BASE_URL).delete(`/api/admin/requests/${r2.id}`).set(admin.authHeader);
    expect(deleteCollected.status).toBe(409);
  });
});
