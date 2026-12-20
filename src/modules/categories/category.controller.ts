import type { Request, Response } from 'express';
import { sendSuccess } from '../../common/utils/response.js';
import {
  createCategory,
  deleteCategory,
  getAdminCategory,
  getPublicCategory,
  listAdminCategories,
  listPublicCategories,
  updateCategory,
} from './category.service.js';
import type {
  AdminListCategoriesQuery,
  CreateCategoryBody,
  PublicListCategoriesQuery,
  UpdateCategoryBody,
} from './category.validation.js';

export async function adminListCategoriesController(req: Request, res: Response): Promise<void> {
  const query = req.validated?.query as AdminListCategoriesQuery;
  sendSuccess(res, await listAdminCategories(query), 'Categories retrieved successfully');
}

export async function adminGetCategoryController(req: Request, res: Response): Promise<void> {
  const { id } = req.validated?.params as { id: string };
  sendSuccess(res, await getAdminCategory(id), 'Category retrieved successfully');
}

export async function adminCreateCategoryController(req: Request, res: Response): Promise<void> {
  const body = req.validated?.body as CreateCategoryBody;
  const category = await createCategory(req.user!.id, body);
  sendSuccess(res, { category }, 'Category created successfully', 201);
}

export async function adminUpdateCategoryController(req: Request, res: Response): Promise<void> {
  const { id } = req.validated?.params as { id: string };
  const body = req.validated?.body as UpdateCategoryBody;
  const category = await updateCategory(id, req.user!.id, body);
  sendSuccess(res, { category }, 'Category updated successfully');
}

export async function adminDeleteCategoryController(req: Request, res: Response): Promise<void> {
  const { id } = req.validated?.params as { id: string };
  sendSuccess(res, await deleteCategory(id), 'Category deleted successfully');
}

export async function publicListCategoriesController(req: Request, res: Response): Promise<void> {
  const query = req.validated?.query as PublicListCategoriesQuery;
  sendSuccess(res, await listPublicCategories(query), 'Categories retrieved successfully');
}

export async function publicGetCategoryController(req: Request, res: Response): Promise<void> {
  const { id } = req.validated?.params as { id: string };
  sendSuccess(res, { category: await getPublicCategory(id) }, 'Category retrieved successfully');
}
