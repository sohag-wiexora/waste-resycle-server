import type { AuthUser } from '../auth/types.js';
import type { JWTPayload } from 'jose';

declare global {
  namespace Express {
    interface Request {
      id: string;
      user?: AuthUser;
      auth?: { payload: JWTPayload };
      validated?: {
        body?: any;
        query?: any;
        params?: any;
      };
      resource?: any;
    }
  }
}

export {};
