import { Router, type Request, type Response } from 'express';
import { authenticate, requireActiveUser, requirePasswordChanged, requireRole } from '../../auth/middleware.js';
import { toPublicUser } from '../../auth/user.repository.js';
import { validate } from '../../common/middleware/validate.js';
import { sendSuccess } from '../../common/utils/response.js';
import {
  adminCreateOperatorController,
  adminDeleteOperatorController,
  adminGetOperatorController,
  adminListOperatorsController,
  adminUpdateOperatorController,
} from './user.controller.js';
import { getProfile, updateProfile } from './user.service.js';
import {
  adminListOperatorsQuerySchema,
  createOperatorBodySchema,
  operatorIdParamsSchema,
  updateOperatorBodySchema,
  updateProfileBodySchema,
  type UpdateProfileBody,
} from './user.validation.js';

/** ADMIN-only Operator account management. */
export const adminOperatorRouter = Router();
adminOperatorRouter.use(authenticate, requireActiveUser, requireRole('ADMIN'));
adminOperatorRouter.get('/', validate({ query: adminListOperatorsQuerySchema }), adminListOperatorsController);
adminOperatorRouter.post('/', validate({ body: createOperatorBodySchema }), adminCreateOperatorController);
adminOperatorRouter.get('/:id', validate({ params: operatorIdParamsSchema }), adminGetOperatorController);
adminOperatorRouter.patch(
  '/:id',
  validate({ params: operatorIdParamsSchema, body: updateOperatorBodySchema }),
  adminUpdateOperatorController,
);
adminOperatorRouter.delete('/:id', validate({ params: operatorIdParamsSchema }), adminDeleteOperatorController);

/** CUSTOMER profile endpoints (identity is always taken from the verified token). */
export const customerProfileRouter = Router();
customerProfileRouter.use(authenticate, requireActiveUser, requirePasswordChanged, requireRole('CUSTOMER'));
customerProfileRouter.get('/', (req: Request, res: Response) => {
  sendSuccess(res, { profile: getProfile(req.user!) }, 'Profile retrieved successfully');
});
customerProfileRouter.patch(
  '/',
  validate({ body: updateProfileBodySchema }),
  async (req: Request, res: Response) => {
    const body = req.validated?.body as UpdateProfileBody;
    const profile = await updateProfile(req.user!, body);
    sendSuccess(res, { profile }, 'Profile updated successfully');
  },
);

/** GET /api/auth/me — authenticated user info for any active role. */
export const authMeRouter = Router();
authMeRouter.get(
  '/me',
  authenticate,
  requireActiveUser,
  (req: Request, res: Response) => {
    sendSuccess(res, { user: toPublicUser(req.user!) }, 'Authenticated user retrieved successfully');
  },
);
