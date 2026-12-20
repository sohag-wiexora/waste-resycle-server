import { Router } from 'express';
import { authenticate, requireActiveUser, requireRole } from '../../auth/middleware.js';
import { validate } from '../../common/middleware/validate.js';
import {
  adminCreateAreaController,
  adminDeleteAreaController,
  adminGetAreaController,
  adminListAreasController,
  adminUpdateAreaController,
  publicListAreasController,
} from './area.controller.js';
import {
  adminListAreasQuerySchema,
  areaIdParamsSchema,
  createAreaBodySchema,
  publicListAreasQuerySchema,
  updateAreaBodySchema,
} from './area.validation.js';

/** Public catalog of ACTIVE service areas. */
export const publicAreaRouter = Router();
publicAreaRouter.get('/', validate({ query: publicListAreasQuerySchema }), publicListAreasController);

/** Admin-managed service areas. */
export const adminAreaRouter = Router();
adminAreaRouter.use(authenticate, requireActiveUser, requireRole('ADMIN'));
adminAreaRouter.get('/', validate({ query: adminListAreasQuerySchema }), adminListAreasController);
adminAreaRouter.post('/', validate({ body: createAreaBodySchema }), adminCreateAreaController);
adminAreaRouter.get('/:id', validate({ params: areaIdParamsSchema }), adminGetAreaController);
adminAreaRouter.patch(
  '/:id',
  validate({ params: areaIdParamsSchema, body: updateAreaBodySchema }),
  adminUpdateAreaController,
);
adminAreaRouter.delete('/:id', validate({ params: areaIdParamsSchema }), adminDeleteAreaController);
