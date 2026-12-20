import { Router, type Request } from 'express';
import type { ClientSession } from 'mongoose';
import { authenticate, requireActiveUser, requirePasswordChanged, requireResourceOwnership, requireRole } from '../../auth/middleware.js';
import { validate } from '../../common/middleware/validate.js';
import { loadRequestById, type RequestDoc } from './request.serializer.js';
import {
  cancelCustomerRequestController,
  createRequestController,
  getCustomerRequestController,
  listCustomerRequestsController,
} from './customer-request.controller.js';
import {
  completeRequestController,
  getOperatorRequestController,
  listOperatorRecyclingController,
  listOperatorRequestsController,
  recordCollectionController,
  schedulePickupController,
  updateRecyclingController,
} from './operator-request.controller.js';
import {
  adminApproveRequestController,
  adminCancelRequestController,
  adminDeleteRequestController,
  adminGetRequestController,
  adminListRequestsController,
  adminReassignRequestController,
  adminRejectRequestController,
} from './admin-request.controller.js';
import {
  adminListRequestsQuerySchema,
  approveRequestBodySchema,
  cancelRequestBodySchema,
  collectionRequestBodySchema,
  createRequestBodySchema,
  customerListRequestsQuerySchema,
  operatorListRequestsQuerySchema,
  reassignRequestBodySchema,
  rejectRequestBodySchema,
  requestIdParamsSchema,
  scheduleRequestBodySchema,
} from './request.validation.js';
import {
  operatorRecyclingListQuerySchema,
  updateRecyclingBodySchema,
} from '../recycling/recycling.validation.js';

const requestIdFromValidated = (req: Request): string => String(req.validated?.params?.id ?? '');

function ownsRequest(req: Request): boolean {
  return Boolean(req.user);
}

/** Customer-owned request guard: cross-customer access returns the same 404 as a missing record. */
export const customerRequestOwnership = requireResourceOwnership<RequestDoc>(
  (req) => loadRequestById(requestIdFromValidated(req)),
  (doc, req) => ownsRequest(req) && String(doc.customerId) === req.user!.id,
);

/** Operator-assignment guard: only the assigned Operator may access the request. */
export const operatorRequestOwnership = requireResourceOwnership<RequestDoc>(
  (req) => loadRequestById(requestIdFromValidated(req)),
  (doc, req) =>
    ownsRequest(req) &&
    Boolean(doc.assignedOperatorId) &&
    String(doc.assignedOperatorId) === req.user!.id,
);

/** Base path: /api/customer/requests */
export const customerRequestRouter = Router();
customerRequestRouter.use(authenticate, requireActiveUser, requirePasswordChanged, requireRole('CUSTOMER'));
customerRequestRouter.post('/', validate({ body: createRequestBodySchema }), createRequestController);
customerRequestRouter.get('/', validate({ query: customerListRequestsQuerySchema }), listCustomerRequestsController);
customerRequestRouter.get(
  '/:id',
  validate({ params: requestIdParamsSchema }),
  customerRequestOwnership,
  getCustomerRequestController,
);
customerRequestRouter.patch(
  '/:id/cancel',
  validate({ params: requestIdParamsSchema, body: cancelRequestBodySchema }),
  customerRequestOwnership,
  cancelCustomerRequestController,
);

/** Base path: /api/operator/requests and /api/operator/recycling */
export const operatorRequestRouter = Router();
operatorRequestRouter.use(authenticate, requireActiveUser, requirePasswordChanged, requireRole('OPERATOR'));
operatorRequestRouter.get('/', validate({ query: operatorListRequestsQuerySchema }), listOperatorRequestsController);
operatorRequestRouter.get(
  '/:id',
  validate({ params: requestIdParamsSchema }),
  operatorRequestOwnership,
  getOperatorRequestController,
);
operatorRequestRouter.patch(
  '/:id/schedule',
  validate({ params: requestIdParamsSchema, body: scheduleRequestBodySchema }),
  operatorRequestOwnership,
  schedulePickupController,
);
operatorRequestRouter.patch(
  '/:id/collection',
  validate({ params: requestIdParamsSchema, body: collectionRequestBodySchema }),
  operatorRequestOwnership,
  recordCollectionController,
);
operatorRequestRouter.patch(
  '/:id/recycling',
  validate({ params: requestIdParamsSchema, body: updateRecyclingBodySchema }),
  operatorRequestOwnership,
  updateRecyclingController,
);
operatorRequestRouter.patch(
  '/:id/complete',
  validate({ params: requestIdParamsSchema }),
  operatorRequestOwnership,
  completeRequestController,
);

export const operatorRecyclingRouter = Router();
operatorRecyclingRouter.use(authenticate, requireActiveUser, requirePasswordChanged, requireRole('OPERATOR'));
operatorRecyclingRouter.get(
  '/',
  validate({ query: operatorRecyclingListQuerySchema }),
  listOperatorRecyclingController,
);

/** Base path: /api/admin/requests */
export const adminRequestRouter = Router();
adminRequestRouter.use(authenticate, requireActiveUser, requireRole('ADMIN'));
adminRequestRouter.get('/', validate({ query: adminListRequestsQuerySchema }), adminListRequestsController);
adminRequestRouter.get('/:id', validate({ params: requestIdParamsSchema }), adminGetRequestController);
adminRequestRouter.patch(
  '/:id/approve',
  validate({ params: requestIdParamsSchema, body: approveRequestBodySchema }),
  adminApproveRequestController,
);
adminRequestRouter.patch(
  '/:id/reject',
  validate({ params: requestIdParamsSchema, body: rejectRequestBodySchema }),
  adminRejectRequestController,
);
adminRequestRouter.patch(
  '/:id/reassign',
  validate({ params: requestIdParamsSchema, body: reassignRequestBodySchema }),
  adminReassignRequestController,
);
adminRequestRouter.patch(
  '/:id/cancel',
  validate({ params: requestIdParamsSchema, body: cancelRequestBodySchema }),
  adminCancelRequestController,
);
adminRequestRouter.delete('/:id', validate({ params: requestIdParamsSchema }), adminDeleteRequestController);

export type { ClientSession };
