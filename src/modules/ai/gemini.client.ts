import { GoogleGenAI } from '@google/genai';
import { env } from '../../config/env.js';
import { serviceUnavailable } from '../../common/errors/AppError.js';

export interface GeminiGenerateParams {
  systemInstruction: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  signal?: AbortSignal;
}

export interface GeminiGenerateResult {
  text: string;
  model: string;
}

let genAiClient: GoogleGenAI | null = null;

/**
 * Official Google Gen AI SDK wrapper. Exported as a mutable object so tests can
 * stub `generateReply` and verify error handling without a real API key.
 */
export const geminiClient = {
  isConfigured(): boolean {
    return env.geminiEnabled;
  },

  async generateReply(params: GeminiGenerateParams): Promise<GeminiGenerateResult> {
    if (!env.GEMINI_API_KEY) {
      throw serviceUnavailable('AI assistant is not configured on the server');
    }
    if (!genAiClient) {
      genAiClient = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
    }
    const contents = params.messages.map((message) => ({
      role: message.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: message.content }],
    }));
    const response = await genAiClient.models.generateContent({
      model: env.GEMINI_MODEL,
      contents,
      config: {
        systemInstruction: params.systemInstruction,
        temperature: 0.4,
        maxOutputTokens: 1024,
        ...(params.signal ? { abortSignal: params.signal } : {}),
      },
    });
    const text = typeof response.text === 'string' ? response.text : '';
    return { text, model: env.GEMINI_MODEL };
  },
};

/** Test helper: forget the underlying SDK instance. */
export function resetGeminiClient(): void {
  genAiClient = null;
}
