import type { Request, Response } from 'express';
import { sendSuccess } from '../../common/utils/response.js';
import {
  createOperator,
  deleteOperator,
  getOperatorDetail,
  listOperators,
  updateOperator,
} from './user.service.js';
import type {
  AdminListOperatorsQuery,
  CreateOperatorBody,
  UpdateOperatorBody,
} from './user.validation.js';

export async function adminListOperatorsController(req: Request, res: Response): Promise<void> {
  const query = req.validated?.query as AdminListOperatorsQuery;
  sendSuccess(res, await listOperators(query), 'Operators retrieved successfully');
}

export async function adminGetOperatorController(req: Request, res: Response): Promise<void> {
  const { id } = req.validated?.params as { id: string };
  sendSuccess(res, await getOperatorDetail(id), 'Operator retrieved successfully');
}

export async function adminCreateOperatorController(req: Request, res: Response): Promise<void> {
  const body = req.validated?.body as CreateOperatorBody;
  const operator = await createOperator(body);
  sendSuccess(res, { operator }, 'Operator account created successfully', 201);
}

export async function adminUpdateOperatorController(req: Request, res: Response): Promise<void> {
  const { id } = req.validated?.params as { id: string };
  const body = req.validated?.body as UpdateOperatorBody;
  const operator = await updateOperator(id, body);
  sendSuccess(res, { operator }, 'Operator updated successfully');
}

export async function adminDeleteOperatorController(req: Request, res: Response): Promise<void> {
  const { id } = req.validated?.params as { id: string };
  sendSuccess(res, await deleteOperator(id), 'Operator deleted successfully');
}
