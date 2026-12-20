import { Router } from 'express';
import { aiRouter } from '../modules/ai/ai.routes.js';
import {
  adminAnalyticsRouter,
  customerAnalyticsRouter,
  operatorAnalyticsRouter,
} from '../modules/analytics/analytics.routes.js';
import { adminAreaRouter, publicAreaRouter } from '../modules/areas/area.routes.js';
import { adminCategoryRouter, publicCategoryRouter } from '../modules/categories/category.routes.js';
import { notificationRouter } from '../modules/notifications/notification.routes.js';
import {
  customerPaymentsRouter,
  paymentCallbackRouter,
  paymentSessionRouter,
} from '../modules/payments/payment.routes.js';
import { recyclingCenterRouter } from '../modules/recycling-centers/recycling-center.routes.js';
import {
  adminRequestRouter,
  customerRequestRouter,
  operatorRecyclingRouter,
  operatorRequestRouter,
} from '../modules/requests/request.routes.js';
import { uploadRouter } from '../modules/uploads/uploads.routes.js';
import { adminOperatorRouter, customerProfileRouter } from '../modules/users/user.routes.js';

/** Aggregates every versioned API router under `/api`. */
export const apiRouter = Router();

// Public catalog & service data
apiRouter.use('/categories', publicCategoryRouter);
apiRouter.use('/areas', publicAreaRouter);
apiRouter.use('/recycling-centers', recyclingCenterRouter);

// Authenticated shared services
apiRouter.use('/notifications', notificationRouter);
apiRouter.use('/uploads', uploadRouter);
apiRouter.use('/ai', aiRouter);

// SSLCommerz gateway callbacks/IPN must stay public and are mounted before session routes.
apiRouter.use('/payments/sslcommerz', paymentCallbackRouter);
apiRouter.use('/payments', paymentSessionRouter);

// Customer area (CUSTOMER only; ownership derived from the verified token)
apiRouter.use('/customer/profile', customerProfileRouter);
apiRouter.use('/customer/requests', customerRequestRouter);
apiRouter.use('/customer/payments', customerPaymentsRouter);
apiRouter.use('/customer', customerAnalyticsRouter);

// Operator area (OPERATOR only; assigned work only)
apiRouter.use('/operator/requests', operatorRequestRouter);
apiRouter.use('/operator/recycling', operatorRecyclingRouter);
apiRouter.use('/operator', operatorAnalyticsRouter);

// Admin area (ADMIN only)
apiRouter.use('/admin/categories', adminCategoryRouter);
apiRouter.use('/admin/areas', adminAreaRouter);
apiRouter.use('/admin/operators', adminOperatorRouter);
apiRouter.use('/admin/requests', adminRequestRouter);
apiRouter.use('/admin', adminAnalyticsRouter);
