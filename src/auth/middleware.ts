import type { Request, RequestHandler } from 'express';
import { AppError, accountInactive, forbidden, notFound, unauthenticated } from '../common/errors/AppError.js';
import type { Role } from '../common/constants/index.js';
import { verifyAccessToken } from './jwt.js';
import { findAuthUserById } from './user.repository.js';

/**
 * Verifies the `Authorization: Bearer <jwt>` header using the Better Auth JWKS,
 * loads the current user from the database and attaches it to `req.user`.
 */
export const authenticate: RequestHandler = async (req, _res, next) => {
  try {
    const header = req.headers.authorization;
    if (!header || !/^Bearer\s+\S+$/.test(header)) {
      throw unauthenticated('Missing or malformed Authorization header');
    }
    const token = header.replace(/^Bearer\s+/i, '').trim();
    const payload = await verifyAccessToken(token);
    const user = await findAuthUserById(String(payload.sub));
    if (!user) throw unauthenticated('Account no longer exists');
    req.user = user;
    req.auth = { payload };
    next();
  } catch (err) {
    next(err);
  }
};

/** Rejects inactive/deactivated accounts. Always applied after `authenticate`. */
export const requireActiveUser: RequestHandler = (req, _res, next) => {
  if (!req.user) return next(unauthenticated());
  if (!req.user.isActive) return next(accountInactive());
  next();
};

/** Role-based authorization using the database role (never trusts request input). */
export const requireRole = (...roles: Role[]): RequestHandler => {
  return (req, _res, next) => {
    if (!req.user) return next(unauthenticated());
    if (!roles.includes(req.user.role)) return next(forbidden());
    next();
  };
};

/**
 * Blocks Operator accounts that still use a temporary password from business APIs.
 * `/api/auth/me` and Better Auth's change-password endpoint remain accessible.
 */
export const requirePasswordChanged: RequestHandler = (req, _res, next) => {
  if (req.user?.role === 'OPERATOR' && req.user.mustChangePassword) {
    return next(
      new AppError(
        403,
        'FORBIDDEN',
        'You must change your temporary password before accessing this resource',
        [{ reason: 'PASSWORD_CHANGE_REQUIRED' }],
      ),
    );
  }
  next();
};

/**
 * Generic resource ownership/assignment guard.
 * `loader` fetches the resource; `isOwned` checks the authenticated user's relationship to it.
 * Cross-user access returns the same 404 as a missing resource (no existence leak).
 */
export function requireResourceOwnership<T>(
  loader: (req: Request) => Promise<T | null>,
  isOwned: (resource: T, req: Request) => boolean,
): RequestHandler {
  return async (req, _res, next) => {
    try {
      const resource = await loader(req);
      if (!resource || !isOwned(resource, req)) {
        return next(notFound());
      }
      req.resource = resource;
      next();
    } catch (err) {
      next(err);
    }
  };
}
