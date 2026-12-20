import { Router, type Request, type Response } from 'express';
import { authenticate, requireActiveUser, requirePasswordChanged } from '../../auth/middleware.js';
import { sendSuccess } from '../../common/utils/response.js';
import { RecyclingCenterModel } from './recycling-center.model.js';

/**
 * Minimal active recycling-center data source (seeded/configured demo records),
 * used by Operators when recording recycling. No CRUD/management module.
 */
export const recyclingCenterRouter = Router();

recyclingCenterRouter.get(
  '/',
  authenticate,
  requireActiveUser,
  requirePasswordChanged,
  async (_req: Request, res: Response) => {
    const centers = await RecyclingCenterModel.find({ status: 'ACTIVE' }).sort({ name: 1, _id: 1 });
    sendSuccess(
      res,
      {
        items: centers.map((c) => {
          return {
            id: c._id.toString(),
            name: c.name,
            location: c.location,
            description: c.description,
            status: c.status,
            isDemoData: c.isDemoData,
          };
        }),
      },
      'Active recycling centers retrieved successfully',
    );
  },
);
