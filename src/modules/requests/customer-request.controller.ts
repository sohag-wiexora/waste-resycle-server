import type { Request, Response } from 'express';
import { sendSuccess } from '../../common/utils/response.js';
import { buildRequestDetail, type RequestDoc } from './request.serializer.js';
import {
  cancelCustomerRequest,
  createRequest,
  listCustomerRequests,
} from './request.service.js';
import type {
  CancelRequestBody,
  CreateRequestBody,
  CustomerListRequestsQuery,
} from './request.validation.js';

export async function createRequestController(req: Request, res: Response): Promise<void> {
  const body = req.validated?.body as CreateRequestBody;
  const request = await createRequest(req.user!.id, body);
  sendSuccess(res, { request }, 'Collection request created successfully', 201);
}

export async function listCustomerRequestsController(req: Request, res: Response): Promise<void> {
  const query = req.validated?.query as CustomerListRequestsQuery;
  sendSuccess(res, await listCustomerRequests(req.user!.id, query), 'Collection requests retrieved successfully');
}

export async function getCustomerRequestController(req: Request, res: Response): Promise<void> {
  const doc = req.resource as RequestDoc;
  const request = await buildRequestDetail(doc, { id: req.user!.id, role: 'CUSTOMER' });
  sendSuccess(res, { request }, 'Collection request retrieved successfully');
}

export async function cancelCustomerRequestController(req: Request, res: Response): Promise<void> {
  const { id } = req.validated?.params as { id: string };
  const body = req.validated?.body as CancelRequestBody;
  const request = await cancelCustomerRequest(id, req.user!.id, body.reason);
  sendSuccess(res, { request }, 'Collection request cancelled successfully');
}
