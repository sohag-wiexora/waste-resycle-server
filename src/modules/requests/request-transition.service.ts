import type { ClientSession, Types } from 'mongoose';
import type { RequestStatus, Role } from '../../common/constants/index.js';
import { invalidTransition, notFound } from '../../common/errors/AppError.js';
import { CollectionRequestModel, type CollectionRequestAttrs } from './collection-request.model.js';

export interface TransitionActor {
  id: string;
  role: Role;
}

export interface TransitionRequestParams {
  requestId: string | Types.ObjectId;
  /** Allowed current statuses for this transition. */
  from: RequestStatus | readonly RequestStatus[];
  /** Target status. */
  to: RequestStatus;
  /** Actor performing the transition; `null` for trusted system transitions (e.g. verified payment). */
  actor: TransitionActor | null;
  /** Extra fields to set atomically with the status change. */
  set?: Record<string, unknown>;
  /** Optional timeline note. */
  note?: string;
  /** Extra filter conditions that must hold atomically (e.g. operator assignment). */
  match?: Record<string, unknown>;
  session?: ClientSession;
}

/**
 * Central workflow transition guard.
 *
 * Every request status change in the application goes through this function.
 * It performs a single conditional atomic update (`_id` + `status in from`) so
 * concurrent or stale transitions cannot overwrite each other, and records a
 * timeline entry for every transition.
 */
export async function transitionRequest(params: TransitionRequestParams): Promise<any> {
  const fromStatuses = Array.isArray(params.from) ? [...params.from] : [params.from as RequestStatus];
  const now = new Date();
  const update: Record<string, unknown> = {
    $set: {
      ...(params.set ?? {}),
      status: params.to,
      updatedAt: now,
    },
    $push: {
      timeline: {
        status: params.to,
        at: now,
        actorId: params.actor?.id,
        actorRole: params.actor?.role ?? 'SYSTEM',
        ...(params.note ? { note: params.note } : {}),
      },
    },
  };

  const updated = await CollectionRequestModel.findOneAndUpdate(
    { _id: params.requestId, status: { $in: fromStatuses }, ...(params.match ?? {}) },
    update,
    { returnDocument: 'after', session: params.session ?? null },
  );

  if (updated) return updated;

  const current = await CollectionRequestModel.findById(params.requestId).session(params.session ?? null);
  if (!current) throw notFound('Collection request not found');
  if (params.match?.assignedOperatorId !== undefined) {
    const matchOperator = String(params.match.assignedOperatorId);
    if (String(current.assignedOperatorId ?? '') !== matchOperator) {
      // The actor is no longer assigned to this request; do not reveal its state.
      throw notFound('Collection request not found');
    }
  }
  throw invalidTransition(
    `This action is not allowed while the request status is ${current.status}`,
    [
      {
        currentStatus: current.status,
        requestedStatus: params.to,
        allowedFrom: fromStatuses,
      },
    ],
  );
}

export type { CollectionRequestAttrs };
