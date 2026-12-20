import { Router } from 'express';
import { authenticate, requireActiveUser, requirePasswordChanged, requireResourceOwnership, requireRole } from '../../auth/middleware.js';
import { validate } from '../../common/middleware/validate.js';
import { globalApiLimiter, paymentSessionLimiter } from '../../common/middleware/rateLimiters.js';
import { PaymentModel } from './payment.model.js';
import type { PaymentDoc } from './payment.service.js';
import {
  createPaymentSessionController,
  getCustomerPaymentController,
  listCustomerPaymentsController,
  sslcommerzCancelController,
  sslcommerzFailController,
  sslcommerzIpnController,
  sslcommerzSuccessController,
} from './payment.controller.js';
import {
  createPaymentSessionBodySchema,
  customerListPaymentsQuerySchema,
  paymentIdParamsSchema,
  paymentRequestIdParamsSchema,
} from './payment.validation.js';

/** Base path: /api/payments — customer payment session creation. */
export const paymentSessionRouter = Router();
paymentSessionRouter.post(
  '/:requestId/session',
  paymentSessionLimiter,
  authenticate,
  requireActiveUser,
  requirePasswordChanged,
  requireRole('CUSTOMER'),
  validate({ params: paymentRequestIdParamsSchema, body: createPaymentSessionBodySchema }),
  createPaymentSessionController,
);

/** Base path: /api/payments/sslcommerz — public gateway callback/IPN endpoints. */
export const paymentCallbackRouter = Router();
const callbackLimiter = globalApiLimiter;
paymentCallbackRouter.post('/success', callbackLimiter, sslcommerzSuccessController);
paymentCallbackRouter.post('/fail', callbackLimiter, sslcommerzFailController);
paymentCallbackRouter.post('/cancel', callbackLimiter, sslcommerzCancelController);
paymentCallbackRouter.post('/ipn', callbackLimiter, sslcommerzIpnController);

/** Base path: /api/customer/payments — customer-owned payment history. */
export const customerPaymentsRouter = Router();
customerPaymentsRouter.use(authenticate, requireActiveUser, requirePasswordChanged, requireRole('CUSTOMER'));
customerPaymentsRouter.get(
  '/',
  validate({ query: customerListPaymentsQuerySchema }),
  listCustomerPaymentsController,
);
customerPaymentsRouter.get(
  '/:id',
  validate({ params: paymentIdParamsSchema }),
  requireResourceOwnership<PaymentDoc>(
    (req) => PaymentModel.findById(String(req.validated?.params?.id ?? '')) as Promise<PaymentDoc | null>,
    (payment, req) => Boolean(req.user) && String(payment.customerId) === req.user!.id,
  ),
  getCustomerPaymentController,
);
