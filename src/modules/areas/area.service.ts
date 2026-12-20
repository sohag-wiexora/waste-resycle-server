import { conflict, notFound } from '../../common/errors/AppError.js';
import { normalizeName } from '../../common/utils/normalize.js';
import { escapeRegex, isDuplicateKeyError } from '../../common/utils/mongo.js';
import { buildPaginationMeta, paginated, type PaginationMeta } from '../../common/utils/response.js';
import { CollectionRequestModel } from '../requests/collection-request.model.js';
import { ServiceAreaModel } from './area.model.js';
import type {
  AdminListAreasQuery,
  CreateAreaBody,
  PublicListAreasQuery,
  UpdateAreaBody,
} from './area.validation.js';

function serializeArea(doc: { toJSON: () => any }): any {
  return doc.toJSON();
}

function serializePublicArea(doc: any): Record<string, unknown> {
  const obj = doc.toJSON();
  return {
    id: obj.id,
    areaName: obj.areaName,
    cityOrDistrict: obj.cityOrDistrict,
    description: obj.description,
    status: obj.status,
    createdAt: obj.createdAt,
    updatedAt: obj.updatedAt,
  };
}

async function findDuplicate(
  normalizedName: string,
  cityOrDistrict: string,
  excludeId?: unknown,
): Promise<boolean> {
  const filter: Record<string, unknown> = {
    normalizedName,
    cityOrDistrict: { $regex: `^${escapeRegex(cityOrDistrict.trim())}$`, $options: 'i' },
  };
  if (excludeId) filter._id = { $ne: excludeId };
  return Boolean(await ServiceAreaModel.exists(filter));
}

export async function listAdminAreas(
  query: AdminListAreasQuery,
): Promise<{ items: unknown[]; meta: PaginationMeta }> {
  const filter: Record<string, unknown> = {};
  if (query.status) filter.status = query.status;
  if (query.search?.trim()) {
    const rx = { $regex: escapeRegex(query.search.trim()), $options: 'i' };
    filter.$or = [{ areaName: rx }, { cityOrDistrict: rx }, { description: rx }];
  }
  const direction = query.sortOrder === 'asc' ? 1 : -1;
  const sort: Record<string, 1 | -1> = { [query.sortBy]: direction, _id: 1 };
  const skip = (query.page - 1) * query.limit;

  const [docs, total] = await Promise.all([
    ServiceAreaModel.find(filter).sort(sort).skip(skip).limit(query.limit),
    ServiceAreaModel.countDocuments(filter),
  ]);
  return paginated(docs.map(serializeArea), buildPaginationMeta(query.page, query.limit, total));
}

export async function getAdminArea(id: string): Promise<{ area: Record<string, unknown> }> {
  const doc = await ServiceAreaModel.findById(id);
  if (!doc) throw notFound('Service area not found');
  const usageCount = await CollectionRequestModel.countDocuments({ 'pickup.areaId': doc._id });
  return { area: { ...serializeArea(doc), usageCount, isUsed: usageCount > 0 } };
}

export async function createArea(input: CreateAreaBody): Promise<unknown> {
  const normalizedName = normalizeName(input.areaName);
  if (await findDuplicate(normalizedName, input.cityOrDistrict)) {
    throw conflict('A service area with this name already exists in this city/district');
  }
  try {
    const doc = await ServiceAreaModel.create({
      areaName: input.areaName,
      normalizedName,
      cityOrDistrict: input.cityOrDistrict,
      description: input.description,
      status: input.status,
    });
    return serializeArea(doc);
  } catch (err) {
    if (isDuplicateKeyError(err)) {
      throw conflict('A service area with this name already exists in this city/district');
    }
    throw err;
  }
}

export async function updateArea(id: string, input: UpdateAreaBody): Promise<unknown> {
  const doc = await ServiceAreaModel.findById(id);
  if (!doc) throw notFound('Service area not found');

  const nextName = input.areaName ?? doc.areaName;
  const nextCity = input.cityOrDistrict ?? doc.cityOrDistrict;
  const nextNormalized = normalizeName(nextName);
  const changed =
    nextNormalized !== doc.normalizedName || nextCity.trim().toLowerCase() !== doc.cityOrDistrict.toLowerCase();

  if (changed && (await findDuplicate(nextNormalized, nextCity, doc._id))) {
    throw conflict('A service area with this name already exists in this city/district');
  }

  doc.areaName = nextName;
  doc.normalizedName = nextNormalized;
  doc.cityOrDistrict = nextCity;
  if (input.description !== undefined) doc.description = input.description;
  if (input.status !== undefined) doc.status = input.status;

  try {
    await doc.save();
  } catch (err) {
    if (isDuplicateKeyError(err)) {
      throw conflict('A service area with this name already exists in this city/district');
    }
    throw err;
  }
  return serializeArea(doc);
}

export async function deleteArea(id: string): Promise<{ id: string; deleted: true }> {
  const doc = await ServiceAreaModel.findById(id);
  if (!doc) throw notFound('Service area not found');

  const usageCount = await CollectionRequestModel.countDocuments({ 'pickup.areaId': doc._id });
  if (usageCount > 0) {
    throw conflict(
      `This service area is used by ${usageCount} collection request(s) and cannot be deleted. Deactivate it instead.`,
    );
  }
  await ServiceAreaModel.deleteOne({ _id: doc._id });
  return { id: doc._id.toString(), deleted: true };
}

export async function listPublicAreas(
  query: PublicListAreasQuery,
): Promise<{ items: unknown[]; meta: PaginationMeta }> {
  const filter: Record<string, unknown> = { status: 'ACTIVE' };
  if (query.search?.trim()) {
    const rx = { $regex: escapeRegex(query.search.trim()), $options: 'i' };
    filter.$or = [{ areaName: rx }, { cityOrDistrict: rx }];
  }
  const skip = (query.page - 1) * query.limit;
  const [docs, total] = await Promise.all([
    ServiceAreaModel.find(filter).sort({ cityOrDistrict: 1, areaName: 1, _id: 1 }).skip(skip).limit(query.limit),
    ServiceAreaModel.countDocuments(filter),
  ]);
  return paginated(docs.map(serializePublicArea), buildPaginationMeta(query.page, query.limit, total));
}
