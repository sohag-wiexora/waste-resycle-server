import { z } from 'zod';
import { LIMITS } from '../../common/constants/index.js';

export const chatMessageSchema = z.strictObject({
  role: z.enum(['user', 'assistant']),
  content: z
    .string()
    .trim()
    .min(1, 'Message content cannot be empty')
    .max(LIMITS.MAX_MESSAGE_CHARS, `Each message must be at most ${LIMITS.MAX_MESSAGE_CHARS} characters`),
});

export const aiChatBodySchema = z.strictObject({
  messages: z
    .array(chatMessageSchema)
    .min(1, 'At least one message is required')
    .max(LIMITS.MAX_AI_MESSAGES, `At most ${LIMITS.MAX_AI_MESSAGES} messages are allowed`)
    .refine(
      (messages) => messages.reduce((sum, m) => sum + m.content.length, 0) <= LIMITS.MAX_TOTAL_AI_CHARS,
      { message: `Conversation exceeds the maximum of ${LIMITS.MAX_TOTAL_AI_CHARS} characters` },
    )
    .refine((messages) => messages[messages.length - 1]?.role === 'user', {
      message: 'The last message must be from the user',
    }),
});

export type AiChatBody = z.infer<typeof aiChatBodySchema>;
export type AiChatMessage = z.infer<typeof chatMessageSchema>;
