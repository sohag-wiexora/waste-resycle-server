import { conflict, notFound } from '../../common/errors/AppError.js';
import { normalizeName } from '../../common/utils/normalize.js';
import { escapeRegex, isDuplicateKeyError } from '../../common/utils/mongo.js';
import { buildPaginationMeta, paginated, type PaginationMeta } from '../../common/utils/response.js';
import { CollectionRequestModel } from '../requests/collection-request.model.js';
import { UploadAssetModel } from '../uploads/upload-asset.model.js';
import { claimUploadAsset, releaseUploadAsset } from '../uploads/upload-asset.service.js';
import { cloudinaryClient } from '../uploads/cloudinary.client.js';
import { WasteCategoryModel } from './category.model.js';
import type {
  AdminListCategoriesQuery,
  CreateCategoryBody,
  PublicListCategoriesQuery,
  UpdateCategoryBody,
} from './category.validation.js';

function serializeCategory(doc: { toJSON: () => any }): any {
  return doc.toJSON();
}

function serializePublicCategory(doc: any): Record<string, unknown> {
  const obj = doc.toJSON();
  return {
    id: obj.id,
    name: obj.name,
    description: obj.description,
    imageUrl: obj.imageUrl,
    acceptedWasteExamples: obj.acceptedWasteExamples,
    pricePerKg: obj.pricePerKg,
    status: obj.status,
    createdAt: obj.createdAt,
    updatedAt: obj.updatedAt,
  };
}

export async function listAdminCategories(
  query: AdminListCategoriesQuery,
): Promise<{ items: unknown[]; meta: PaginationMeta }> {
  const filter: Record<string, unknown> = {};
  if (query.status) filter.status = query.status;
  if (query.search?.trim()) {
    const rx = { $regex: escapeRegex(query.search.trim()), $options: 'i' };
    filter.$or = [{ name: rx }, { description: rx }];
  }
  const direction = query.sortOrder === 'asc' ? 1 : -1;
  const sort: Record<string, 1 | -1> = { [query.sortBy]: direction, _id: 1 };
  const skip = (query.page - 1) * query.limit;

  const [docs, total] = await Promise.all([
    WasteCategoryModel.find(filter).sort(sort).skip(skip).limit(query.limit),
    WasteCategoryModel.countDocuments(filter),
  ]);
  return paginated(docs.map(serializeCategory), buildPaginationMeta(query.page, query.limit, total));
}

export async function getAdminCategory(id: string): Promise<{ category: Record<string, unknown> }> {
  const doc = await WasteCategoryModel.findById(id);
  if (!doc) throw notFound('Waste category not found');
  const usageCount = await CollectionRequestModel.countDocuments({ 'items.categoryId': doc._id });
  return { category: { ...serializeCategory(doc), usageCount, isUsed: usageCount > 0 } };
}

export async function createCategory(adminId: string, input: CreateCategoryBody): Promise<unknown> {
  const normalizedName = normalizeName(input.name);
  const existing = await WasteCategoryModel.findOne({ normalizedName });
  if (existing) throw conflict('A waste category with this name already exists');

  const claimed = await claimUploadAsset({
    ownerId: adminId,
    purpose: 'CATEGORY_IMAGE',
    publicId: input.imagePublicId,
    url: input.imageUrl,
    fieldName: 'imagePublicId',
  });

  try {
    const doc = await WasteCategoryModel.create({
      name: input.name,
      normalizedName,
      description: input.description,
      imageUrl: input.imageUrl,
      imagePublicId: input.imagePublicId,
      acceptedWasteExamples: input.acceptedWasteExamples,
      pricePerKg: input.pricePerKg,
      status: input.status,
      createdBy: adminId,
    });
    return serializeCategory(doc);
  } catch (err) {
    await releaseUploadAsset(claimed.publicId, claimed.consumedAt as Date);
    if (isDuplicateKeyError(err)) throw conflict('A waste category with this name already exists');
    throw err;
  }
}

export async function updateCategory(
  id: string,
  adminId: string,
  input: UpdateCategoryBody,
): Promise<unknown> {
  const doc = await WasteCategoryModel.findById(id);
  if (!doc) throw notFound('Waste category not found');

  if (input.name !== undefined && input.name !== doc.name) {
    const normalizedName = normalizeName(input.name);
    const duplicate = await WasteCategoryModel.exists({ normalizedName, _id: { $ne: doc._id } });
    if (duplicate) throw conflict('A waste category with this name already exists');
    doc.name = input.name;
    doc.normalizedName = normalizedName;
  }

  let oldImagePublicId: string | null = null;
  let oldImageUrl: string | null = null;
  let newClaim: { publicId: string; consumedAt: Date } | null = null;
  if (input.imagePublicId !== undefined && input.imageUrl !== undefined) {
    const imageChanged = input.imagePublicId !== doc.imagePublicId || input.imageUrl !== doc.imageUrl;
    if (imageChanged) {
      const claimed = await claimUploadAsset({
        ownerId: adminId,
        purpose: 'CATEGORY_IMAGE',
        publicId: input.imagePublicId,
        url: input.imageUrl,
        fieldName: 'imagePublicId',
      });
      newClaim = { publicId: claimed.publicId, consumedAt: claimed.consumedAt as Date };
      oldImagePublicId = doc.imagePublicId;
      oldImageUrl = doc.imageUrl;
      doc.imageUrl = input.imageUrl;
      doc.imagePublicId = input.imagePublicId;
    }
  }

  if (input.description !== undefined) doc.description = input.description;
  if (input.acceptedWasteExamples !== undefined) doc.acceptedWasteExamples = input.acceptedWasteExamples;
  if (input.pricePerKg !== undefined) doc.pricePerKg = input.pricePerKg;
  if (input.status !== undefined) doc.status = input.status;

  try {
    await doc.save();
  } catch (err) {
    if (newClaim) await releaseUploadAsset(newClaim.publicId, newClaim.consumedAt);
    if (isDuplicateKeyError(err)) throw conflict('A waste category with this name already exists');
    throw err;
  }

  if (oldImagePublicId) {
    await UploadAssetModel.deleteOne({ publicId: oldImagePublicId });
    await cloudinaryClient.destroy(oldImagePublicId);
  }
  if (oldImageUrl) {
    // nothing else to clean for the old URL; Cloudinary asset destroyed above
  }
  return serializeCategory(doc);
}

export async function deleteCategory(id: string): Promise<{ id: string; deleted: true }> {
  const doc = await WasteCategoryModel.findById(id);
  if (!doc) throw notFound('Waste category not found');

  const usageCount = await CollectionRequestModel.countDocuments({ 'items.categoryId': doc._id });
  if (usageCount > 0) {
    throw conflict(
      `This category is used by ${usageCount} collection request(s) and cannot be deleted. Deactivate it instead.`,
    );
  }

  await WasteCategoryModel.deleteOne({ _id: doc._id });
  await UploadAssetModel.deleteOne({ publicId: doc.imagePublicId });
  await cloudinaryClient.destroy(doc.imagePublicId);
  return { id: doc._id.toString(), deleted: true };
}

export async function listPublicCategories(
  query: PublicListCategoriesQuery,
): Promise<{ items: unknown[]; meta: PaginationMeta }> {
  const filter: Record<string, unknown> = { status: 'ACTIVE' };
  if (query.search?.trim()) {
    const rx = { $regex: escapeRegex(query.search.trim()), $options: 'i' };
    filter.$or = [{ name: rx }, { description: rx }, { acceptedWasteExamples: rx }];
  }
  const skip = (query.page - 1) * query.limit;
  const [docs, total] = await Promise.all([
    WasteCategoryModel.find(filter).sort({ name: 1, _id: 1 }).skip(skip).limit(query.limit),
    WasteCategoryModel.countDocuments(filter),
  ]);
  return paginated(docs.map(serializePublicCategory), buildPaginationMeta(query.page, query.limit, total));
}

export async function getPublicCategory(id: string): Promise<Record<string, unknown>> {
  const doc = await WasteCategoryModel.findOne({ _id: id, status: 'ACTIVE' });
  if (!doc) throw notFound('Waste category not found');
  return serializePublicCategory(doc);
}

