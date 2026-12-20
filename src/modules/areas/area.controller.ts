import type { Request, Response } from 'express';
import { sendSuccess } from '../../common/utils/response.js';
import {
  createArea,
  deleteArea,
  getAdminArea,
  listAdminAreas,
  listPublicAreas,
  updateArea,
} from './area.service.js';
import type {
  AdminListAreasQuery,
  CreateAreaBody,
  PublicListAreasQuery,
  UpdateAreaBody,
} from './area.validation.js';

export async function adminListAreasController(req: Request, res: Response): Promise<void> {
  const query = req.validated?.query as AdminListAreasQuery;
  sendSuccess(res, await listAdminAreas(query), 'Service areas retrieved successfully');
}

export async function adminGetAreaController(req: Request, res: Response): Promise<void> {
  const { id } = req.validated?.params as { id: string };
  sendSuccess(res, await getAdminArea(id), 'Service area retrieved successfully');
}

export async function adminCreateAreaController(req: Request, res: Response): Promise<void> {
  const body = req.validated?.body as CreateAreaBody;
  sendSuccess(res, { area: await createArea(body) }, 'Service area created successfully', 201);
}

export async function adminUpdateAreaController(req: Request, res: Response): Promise<void> {
  const { id } = req.validated?.params as { id: string };
  const body = req.validated?.body as UpdateAreaBody;
  sendSuccess(res, { area: await updateArea(id, body) }, 'Service area updated successfully');
}

export async function adminDeleteAreaController(req: Request, res: Response): Promise<void> {
  const { id } = req.validated?.params as { id: string };
  sendSuccess(res, await deleteArea(id), 'Service area deleted successfully');
}

export async function publicListAreasController(req: Request, res: Response): Promise<void> {
  const query = req.validated?.query as PublicListAreasQuery;
  sendSuccess(res, await listPublicAreas(query), 'Service areas retrieved successfully');
}
