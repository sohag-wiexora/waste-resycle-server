import type { Request, Response } from 'express';
import { sendSuccess } from '../../common/utils/response.js';
import { buildRequestDetail, type RequestDoc } from './request.serializer.js';
import {
  completeRequest,
  getOperatorRequestDetail,
  listOperatorRequests,
  recordCollection,
  schedulePickup,
} from './operator-request.service.js';
import { listOperatorRecycling, upsertRecyclingRecords } from '../recycling/recycling.service.js';
import type {
  OperatorRecyclingListQuery,
  UpdateRecyclingBody,
} from '../recycling/recycling.validation.js';
import type {
  CollectionRequestBody,
  OperatorListRequestsQuery,
  ScheduleRequestBody,
} from './request.validation.js';

export async function listOperatorRequestsController(req: Request, res: Response): Promise<void> {
  const query = req.validated?.query as OperatorListRequestsQuery;
  sendSuccess(res, await listOperatorRequests(req.user!.id, query), 'Assigned requests retrieved successfully');
}

export async function getOperatorRequestController(req: Request, res: Response): Promise<void> {
  const doc = req.resource as RequestDoc;
  const request = await buildRequestDetail(doc, { id: req.user!.id, role: 'OPERATOR' });
  sendSuccess(res, { request }, 'Collection request retrieved successfully');
}

export async function schedulePickupController(req: Request, res: Response): Promise<void> {
  const { id } = req.validated?.params as { id: string };
  const body = req.validated?.body as ScheduleRequestBody;
  const request = await schedulePickup(id, req.user!.id, body);
  sendSuccess(res, { request }, 'Pickup scheduled successfully');
}

export async function recordCollectionController(req: Request, res: Response): Promise<void> {
  const { id } = req.validated?.params as { id: string };
  const body = req.validated?.body as CollectionRequestBody;
  const request = await recordCollection(id, req.user!.id, body);
  sendSuccess(res, { request }, 'Collection recorded successfully');
}

export async function listOperatorRecyclingController(req: Request, res: Response): Promise<void> {
  const query = req.validated?.query as OperatorRecyclingListQuery;
  sendSuccess(res, await listOperatorRecycling(req.user!.id, query), 'Paid requests requiring processing retrieved successfully');
}

export async function updateRecyclingController(req: Request, res: Response): Promise<void> {
  const { id } = req.validated?.params as { id: string };
  const body = req.validated?.body as UpdateRecyclingBody;
  const request = await upsertRecyclingRecords(id, req.user!.id, body);
  sendSuccess(res, { request }, 'Recycling records saved successfully');
}

export async function completeRequestController(req: Request, res: Response): Promise<void> {
  const { id } = req.validated?.params as { id: string };
  const request = await completeRequest(id, req.user!.id);
  sendSuccess(res, { request }, 'Request completed successfully');
}

export { getOperatorRequestDetail };
