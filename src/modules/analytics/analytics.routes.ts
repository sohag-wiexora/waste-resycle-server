import { Router } from 'express';
import {
  authenticate,
  requireActiveUser,
  requirePasswordChanged,
  requireRole,
} from '../../auth/middleware.js';
import {
  adminAnalyticsController,
  adminDashboardController,
  customerAnalyticsController,
  customerDashboardController,
  operatorAnalyticsController,
  operatorDashboardController,
} from './analytics.controller.js';

/** Base path: /api/admin (dashboard + analytics) — ADMIN only. */
export const adminAnalyticsRouter = Router();
adminAnalyticsRouter.use(authenticate, requireActiveUser, requireRole('ADMIN'));
adminAnalyticsRouter.get('/dashboard', adminDashboardController);
adminAnalyticsRouter.get('/analytics', adminAnalyticsController);

/** Base path: /api/operator (dashboard + analytics) — OPERATOR only, assigned work. */
export const operatorAnalyticsRouter = Router();
operatorAnalyticsRouter.use(
  authenticate,
  requireActiveUser,
  requirePasswordChanged,
  requireRole('OPERATOR'),
);
operatorAnalyticsRouter.get('/dashboard', operatorDashboardController);
operatorAnalyticsRouter.get('/analytics', operatorAnalyticsController);

/** Base path: /api/customer (dashboard + analytics) — CUSTOMER only, own records. */
export const customerAnalyticsRouter = Router();
customerAnalyticsRouter.use(
  authenticate,
  requireActiveUser,
  requirePasswordChanged,
  requireRole('CUSTOMER'),
);
customerAnalyticsRouter.get('/dashboard', customerDashboardController);
customerAnalyticsRouter.get('/analytics', customerAnalyticsController);
