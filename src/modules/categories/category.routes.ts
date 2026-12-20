import { Router } from 'express';
import { authenticate, requireActiveUser, requireRole } from '../../auth/middleware.js';
import { validate } from '../../common/middleware/validate.js';
import {
  adminCreateCategoryController,
  adminDeleteCategoryController,
  adminGetCategoryController,
  adminListCategoriesController,
  adminUpdateCategoryController,
  publicGetCategoryController,
  publicListCategoriesController,
} from './category.controller.js';
import {
  adminListCategoriesQuerySchema,
  categoryIdParamsSchema,
  createCategoryBodySchema,
  publicListCategoriesQuerySchema,
  updateCategoryBodySchema,
} from './category.validation.js';

/** Public catalog (active categories only) — powers frontend category/service displays. */
export const publicCategoryRouter = Router();
publicCategoryRouter.get(
  '/',
  validate({ query: publicListCategoriesQuerySchema }),
  publicListCategoriesController,
);
publicCategoryRouter.get(
  '/:id',
  validate({ params: categoryIdParamsSchema }),
  publicGetCategoryController,
);

/** Admin-managed categories (ADMIN only). */
export const adminCategoryRouter = Router();
adminCategoryRouter.use(authenticate, requireActiveUser, requireRole('ADMIN'));
adminCategoryRouter.get(
  '/',
  validate({ query: adminListCategoriesQuerySchema }),
  adminListCategoriesController,
);
adminCategoryRouter.post(
  '/',
  validate({ body: createCategoryBodySchema }),
  adminCreateCategoryController,
);
adminCategoryRouter.get(
  '/:id',
  validate({ params: categoryIdParamsSchema }),
  adminGetCategoryController,
);
adminCategoryRouter.patch(
  '/:id',
  validate({ params: categoryIdParamsSchema, body: updateCategoryBodySchema }),
  adminUpdateCategoryController,
);
adminCategoryRouter.delete(
  '/:id',
  validate({ params: categoryIdParamsSchema }),
  adminDeleteCategoryController,
);
