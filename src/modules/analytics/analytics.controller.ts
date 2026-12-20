import type { Request, Response } from 'express';
import { sendSuccess } from '../../common/utils/response.js';
import {
  getAdminAnalytics,
  getAdminDashboard,
  getCustomerAnalytics,
  getCustomerDashboard,
  getOperatorAnalytics,
  getOperatorDashboard,
} from './analytics.service.js';

export async function adminDashboardController(_req: Request, res: Response): Promise<void> {
  const dashboard = await getAdminDashboard();
  sendSuccess(res, { dashboard }, 'Admin dashboard retrieved successfully');
}

export async function adminAnalyticsController(_req: Request, res: Response): Promise<void> {
  const analytics = await getAdminAnalytics();
  sendSuccess(res, { analytics }, 'Analytics retrieved successfully');
}

export async function operatorDashboardController(req: Request, res: Response): Promise<void> {
  const dashboard = await getOperatorDashboard(req.user!.id);
  sendSuccess(res, { dashboard }, 'Operator dashboard retrieved successfully');
}

export async function operatorAnalyticsController(req: Request, res: Response): Promise<void> {
  const analytics = await getOperatorAnalytics(req.user!.id);
  sendSuccess(res, { analytics }, 'Analytics retrieved successfully');
}

export async function customerDashboardController(req: Request, res: Response): Promise<void> {
  const dashboard = await getCustomerDashboard(req.user!.id);
  sendSuccess(res, { dashboard }, 'Customer dashboard retrieved successfully');
}

export async function customerAnalyticsController(req: Request, res: Response): Promise<void> {
  const analytics = await getCustomerAnalytics(req.user!.id);
  sendSuccess(res, { analytics }, 'Analytics retrieved successfully');
}
