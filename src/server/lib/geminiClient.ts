import { GoogleGenAI } from '@google/genai';

let cachedAi: GoogleGenAI | null = null;

export function getGeminiClient(): GoogleGenAI {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is not configured in the server environment.');
  }
  if (!cachedAi) {
    cachedAi = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedAi;
}

export const GEMINI_TEXT_MODEL = process.env.GEMINI_TEXT_MODEL || 'gemini-4-hydrogen';
export const GEMINI_FAST_MODEL = process.env.GEMINI_FAST_MODEL || 'gemini-3.5-flash-lite';
export const GEMINI_EMBEDDING_MODEL = process.env.GEMINI_EMBEDDING_MODEL || 'gemini-embedding-2';

const RATE_LIMIT_COOLDOWN_MS = 15 * 60 * 1000;
const PRIMARY_MODEL_TIMEOUT_MS = 9000;
const FAST_MODEL_TIMEOUT_MS = 15000;
const EMBEDDING_TIMEOUT_MS = 10000;
const rateLimitedUntilByModel = new Map<string, number>();

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    promise.then(
      (val) => {
        if (timer) clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        if (timer) clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function getErrorDetails(error: unknown): { status?: number; code?: string; message: string } {
  if (error && typeof error === 'object') {
    const obj = error as Record<string, unknown>;
    const dataDollar = obj['data$'] as Record<string, unknown> | undefined;
    const nestedErr = (dataDollar?.error ?? obj.error) as Record<string, unknown> | undefined;
    const httpMeta = dataDollar?.httpMeta as { response?: { status?: number } } | undefined;

    const status =
      (typeof obj.statusCode === 'number' ? obj.statusCode : undefined) ??
      (typeof obj.status === 'number' ? obj.status : undefined) ??
      (typeof nestedErr?.code === 'number' ? nestedErr.code : undefined) ??
      httpMeta?.response?.status;

    const code =
      (typeof nestedErr?.status === 'string' ? nestedErr.status : undefined) ??
      (typeof obj.code === 'string' ? obj.code : undefined);

    const message =
      (typeof nestedErr?.message === 'string' && nestedErr.message.trim()) ||
      (typeof obj.message === 'string' && obj.message.trim()) ||
      'Gemini API request failed.';

    return { status, code, message };
  }
  return { message: String(error || 'Gemini API request failed.') };
}

function isRateLimitError(error: unknown): boolean {
  const { status, code, message } = getErrorDetails(error);
  return (
    status === 429 ||
    code === 'RESOURCE_EXHAUSTED' ||
    /\b429\b|rate limit|quota|resource_exhausted/i.test(message)
  );
}

function isTimeoutOrTransientError(error: unknown): boolean {
  const { status, code, message } = getErrorDetails(error);
  return (
    status === 503 ||
    status === 504 ||
    code === 'DEADLINE_EXCEEDED' ||
    code === 'UNAVAILABLE' ||
    /timed out|timeout|deadline_exceeded|econnreset|etimedout/i.test(message)
  );
}

export function extractFriendlyGeminiError(error: unknown): Error {
  const { status, code, message } = getErrorDetails(error);

  if (
    status === 429 ||
    code === 'RESOURCE_EXHAUSTED' ||
    /\b429\b|rate limit|quota|resource_exhausted/i.test(message)
  ) {
    return new Error(
      'Gemini API quota limit reached. Please wait a moment or attach a billing-enabled API key to the server .env file.'
    );
  }

  if (
    status === 403 ||
    code === 'PERMISSION_DENIED' ||
    /api_key_invalid|permission_denied|invalid api key/i.test(message)
  ) {
    return new Error(
      'Gemini API authentication failed. Please check GEMINI_API_KEY in the server .env file.'
    );
  }

  if (isTimeoutOrTransientError(error)) {
    return new Error('Gemini API request timed out. Please try again in a moment.');
  }

  // Strip verbose SDK body wrappers while preserving the meaningful summary
  const cleanMessage = message.replace(/\s+/g, ' ').trim().slice(0, 320);
  return new Error(cleanMessage || 'Gemini API request failed.');
}

function resolveModelAndThinking(
  requestedModel: string,
  requestedThinking?: 'minimal' | 'low' | 'medium' | 'high'
): { model: string; thinkingLevel: 'minimal' | 'low' | 'medium' | 'high' } {
  const cooldownUntil = rateLimitedUntilByModel.get(requestedModel) ?? 0;
  const effectiveModel =
    requestedModel === GEMINI_TEXT_MODEL && cooldownUntil > Date.now()
      ? GEMINI_FAST_MODEL
      : requestedModel;

  let thinkingLevel =
    requestedThinking ?? (effectiveModel === GEMINI_FAST_MODEL ? 'minimal' : 'low');

  // gemini-4-hydrogen does not support "minimal" thinking_level
  if (effectiveModel === GEMINI_TEXT_MODEL && thinkingLevel === 'minimal') {
    thinkingLevel = 'low';
  }
  // When automatically routing to flash-lite after rate-limiting/timeout, keep latency low
  if (effectiveModel === GEMINI_FAST_MODEL && requestedModel === GEMINI_TEXT_MODEL) {
    thinkingLevel = 'minimal';
  }

  return { model: effectiveModel, thinkingLevel };
}

export async function generateStructuredJson<T>(options: {
  input: string;
  systemInstruction: string;
  schema: Record<string, unknown>;
  model?: string;
  thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
}): Promise<T> {
  const ai = getGeminiClient();
  const requestedModel = options.model ?? GEMINI_TEXT_MODEL;
  const { model, thinkingLevel } = resolveModelAndThinking(requestedModel, options.thinkingLevel);

  const runCall = async (
    targetModel: string,
    targetThinking: 'minimal' | 'low' | 'medium' | 'high'
  ): Promise<T> => {
    const timeoutMs =
      targetModel === GEMINI_TEXT_MODEL ? PRIMARY_MODEL_TIMEOUT_MS : FAST_MODEL_TIMEOUT_MS;
    const interaction = await withTimeout(
      ai.interactions.create({
        model: targetModel,
        input: options.input,
        system_instruction: options.systemInstruction,
        generation_config: { thinking_level: targetThinking },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: options.schema,
        },
        store: false,
      }),
      timeoutMs,
      `Gemini ${targetModel} structured request`
    );

    const text = interaction.output_text?.trim();
    if (!text) {
      throw new Error('Gemini returned an empty structured response.');
    }
    return JSON.parse(text) as T;
  };

  try {
    return await runCall(model, thinkingLevel);
  } catch (error) {
    if ((isRateLimitError(error) || isTimeoutOrTransientError(error)) && model !== GEMINI_FAST_MODEL) {
      rateLimitedUntilByModel.set(model, Date.now() + RATE_LIMIT_COOLDOWN_MS);
      console.info(
        `[Gemini] ${model} unavailable (${isRateLimitError(error) ? 'quota' : 'timeout'}); routing structured reasoning to ${GEMINI_FAST_MODEL} for 15m.`
      );
      try {
        return await runCall(GEMINI_FAST_MODEL, 'minimal');
      } catch (fallbackErr) {
        throw extractFriendlyGeminiError(fallbackErr);
      }
    }
    throw extractFriendlyGeminiError(error);
  }
}

export async function generateTextInteraction(options: {
  input: string;
  systemInstruction: string;
  model?: string;
  thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
}): Promise<string> {
  const ai = getGeminiClient();
  const requestedModel = options.model ?? GEMINI_TEXT_MODEL;
  const { model, thinkingLevel } = resolveModelAndThinking(requestedModel, options.thinkingLevel);

  const runCall = async (
    targetModel: string,
    targetThinking: 'minimal' | 'low' | 'medium' | 'high'
  ): Promise<string> => {
    const timeoutMs =
      targetModel === GEMINI_TEXT_MODEL ? PRIMARY_MODEL_TIMEOUT_MS : FAST_MODEL_TIMEOUT_MS;
    const interaction = await withTimeout(
      ai.interactions.create({
        model: targetModel,
        input: options.input,
        system_instruction: options.systemInstruction,
        generation_config: { thinking_level: targetThinking },
        store: false,
      }),
      timeoutMs,
      `Gemini ${targetModel} text request`
    );
    return interaction.output_text?.trim() ?? '';
  };

  try {
    return await runCall(model, thinkingLevel);
  } catch (error) {
    if ((isRateLimitError(error) || isTimeoutOrTransientError(error)) && model !== GEMINI_FAST_MODEL) {
      rateLimitedUntilByModel.set(model, Date.now() + RATE_LIMIT_COOLDOWN_MS);
      console.info(
        `[Gemini] ${model} unavailable (${isRateLimitError(error) ? 'quota' : 'timeout'}); routing text generation to ${GEMINI_FAST_MODEL} for 15m.`
      );
      try {
        return await runCall(GEMINI_FAST_MODEL, 'minimal');
      } catch (fallbackErr) {
        throw extractFriendlyGeminiError(fallbackErr);
      }
    }
    throw extractFriendlyGeminiError(error);
  }
}

export async function* streamTextInteraction(options: {
  input: string;
  systemInstruction: string;
  model?: string;
  thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
}): AsyncGenerator<string, void, unknown> {
  const ai = getGeminiClient();
  const requestedModel = options.model ?? GEMINI_FAST_MODEL;
  const { model, thinkingLevel } = resolveModelAndThinking(requestedModel, options.thinkingLevel);

  const createStream = (
    targetModel: string,
    targetThinking: 'minimal' | 'low' | 'medium' | 'high'
  ) =>
    withTimeout(
      ai.interactions.create({
        model: targetModel,
        input: options.input,
        system_instruction: options.systemInstruction,
        generation_config: { thinking_level: targetThinking },
        stream: true,
        store: false,
      }),
      targetModel === GEMINI_TEXT_MODEL ? PRIMARY_MODEL_TIMEOUT_MS : FAST_MODEL_TIMEOUT_MS,
      `Gemini ${targetModel} stream request`
    );

  try {
    const stream = await createStream(model, thinkingLevel);
    for await (const event of stream) {
      if (event.event_type === 'step.delta' && event.delta.type === 'text' && event.delta.text) {
        yield event.delta.text;
      }
    }
  } catch (error) {
    if ((isRateLimitError(error) || isTimeoutOrTransientError(error)) && model !== GEMINI_FAST_MODEL) {
      rateLimitedUntilByModel.set(model, Date.now() + RATE_LIMIT_COOLDOWN_MS);
      console.info(
        `[Gemini] ${model} unavailable (${isRateLimitError(error) ? 'quota' : 'timeout'}); routing streaming reply to ${GEMINI_FAST_MODEL} for 15m.`
      );
      try {
        const fallbackStream = await createStream(GEMINI_FAST_MODEL, 'minimal');
        for await (const event of fallbackStream) {
          if (
            event.event_type === 'step.delta' &&
            event.delta.type === 'text' &&
            event.delta.text
          ) {
            yield event.delta.text;
          }
        }
        return;
      } catch (fallbackErr) {
        throw extractFriendlyGeminiError(fallbackErr);
      }
    }
    throw extractFriendlyGeminiError(error);
  }
}

export async function embedTexts(texts: string[]): Promise<number[][]> {
  const ai = getGeminiClient();
  try {
    const result = await withTimeout(
      ai.models.embedContent({
        model: GEMINI_EMBEDDING_MODEL,
        // One Content per text: a bare string array is aggregated into a single vector.
        contents: texts.map((text) => ({ parts: [{ text }] })),
      }),
      EMBEDDING_TIMEOUT_MS,
      'Gemini embedding request'
    );
    return (result.embeddings ?? []).map((e) => e.values ?? []);
  } catch (error) {
    throw extractFriendlyGeminiError(error);
  }
}
