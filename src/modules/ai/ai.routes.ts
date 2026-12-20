import { Router } from 'express';
import { authenticate, requireActiveUser, requirePasswordChanged } from '../../auth/middleware.js';
import { aiLimiter } from '../../common/middleware/rateLimiters.js';
import { validate } from '../../common/middleware/validate.js';
import { aiChatController } from './ai.controller.js';
import { aiChatBodySchema } from './ai.validation.js';

/** Base path: /api/ai */
export const aiRouter = Router();
aiRouter.post(
  '/chat',
  authenticate,
  requireActiveUser,
  requirePasswordChanged,
  aiLimiter,
  validate({ body: aiChatBodySchema }),
  aiChatController,
);
