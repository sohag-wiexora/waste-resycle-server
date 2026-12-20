import type { Request, Response } from 'express';
import { sendSuccess } from '../../common/utils/response.js';
import {
  approveRequest,
  cancelRequestByAdmin,
  deleteRequest,
  getAdminRequestDetail,
  listAdminRequests,
  reassignRequest,
  rejectRequest,
} from './admin-request.service.js';
import type {
  AdminListRequestsQuery,
  ApproveRequestBody,
  CancelRequestBody,
  ReassignRequestBody,
  RejectRequestBody,
} from './request.validation.js';

export async function adminListRequestsController(req: Request, res: Response): Promise<void> {
  const query = req.validated?.query as AdminListRequestsQuery;
  sendSuccess(res, await listAdminRequests(query), 'Collection requests retrieved successfully');
}

export async function adminGetRequestController(req: Request, res: Response): Promise<void> {
  const { id } = req.validated?.params as { id: string };
  const request = await getAdminRequestDetail(id, req.user!.id);
  sendSuccess(res, { request }, 'Collection request retrieved successfully');
}

export async function adminApproveRequestController(req: Request, res: Response): Promise<void> {
  const { id } = req.validated?.params as { id: string };
  const body = req.validated?.body as ApproveRequestBody;
  const request = await approveRequest(id, req.user!.id, body.operatorId);
  sendSuccess(res, { request }, 'Collection request approved and assigned');
}

export async function adminRejectRequestController(req: Request, res: Response): Promise<void> {
  const { id } = req.validated?.params as { id: string };
  const body = req.validated?.body as RejectRequestBody;
  const request = await rejectRequest(id, req.user!.id, body);
  sendSuccess(res, { request }, 'Collection request rejected');
}

export async function adminReassignRequestController(req: Request, res: Response): Promise<void> {
  const { id } = req.validated?.params as { id: string };
  const body = req.validated?.body as ReassignRequestBody;
  const request = await reassignRequest(id, req.user!.id, body);
  sendSuccess(res, { request }, 'Collection request reassigned');
}

export async function adminCancelRequestController(req: Request, res: Response): Promise<void> {
  const { id } = req.validated?.params as { id: string };
  const body = req.validated?.body as CancelRequestBody;
  const request = await cancelRequestByAdmin(id, req.user!.id, body);
  sendSuccess(res, { request }, 'Collection request cancelled');
}

export async function adminDeleteRequestController(req: Request, res: Response): Promise<void> {
  const { id } = req.validated?.params as { id: string };
  sendSuccess(res, await deleteRequest(id), 'Collection request deleted');
}
