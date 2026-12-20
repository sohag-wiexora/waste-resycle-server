import type { Request, Response } from 'express';
import { sendSuccess } from '../../common/utils/response.js';
import { chatWithAssistant } from './ai.service.js';
import type { AiChatBody } from './ai.validation.js';

export async function aiChatController(req: Request, res: Response): Promise<void> {
  const body = req.validated?.body as AiChatBody;
  const result = await chatWithAssistant(body);
  sendSuccess(res, result, 'AI response generated successfully');
}
