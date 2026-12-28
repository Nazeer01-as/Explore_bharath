export const GROQ_TEXT_MODEL = process.env.GROQ_TEXT_MODEL || 'openai/gpt-oss-120b';
export const GROQ_FAST_MODEL = process.env.GROQ_FAST_MODEL || 'openai/gpt-oss-20b';

const RATE_LIMIT_COOLDOWN_MS = 15 * 60 * 1000;
const PRIMARY_MODEL_TIMEOUT_MS = 15000;
const FAST_MODEL_TIMEOUT_MS = 15000;
const rateLimitedUntilByModel = new Map<string, number>();

export function isGroqConfigured(): boolean {
  return Boolean(process.env.GROQ_API_KEY?.trim());
}

function getBaseUrl(): string {
  return (process.env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1').replace(/\/+$/, '');
}

function getApiKey(): string {
  const key = process.env.GROQ_API_KEY?.trim();
  if (!key) {
    throw new Error('GROQ_API_KEY is not configured in the server environment.');
  }
  return key;
}

class GroqHttpError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'GroqHttpError';
    this.status = status;
    this.code = code;
  }
}

function isRateLimitError(error: unknown): boolean {
  if (error instanceof GroqHttpError && error.status === 429) return true;
  const msg = error instanceof Error ? error.message : String(error);
  return /\b429\b|rate[ _-]?limit|quota/i.test(msg);
}

function isTimeoutOrTransientError(error: unknown): boolean {
  if (error instanceof GroqHttpError && (error.status === 502 || error.status === 503 || error.status === 504)) {
    return true;
  }
  const msg = error instanceof Error ? error.message : String(error);
  return /timed out|timeout|aborted|econnreset|etimedout|fetch failed/i.test(msg);
}

export function extractFriendlyGroqError(error: unknown): Error {
  const status = error instanceof GroqHttpError ? error.status : undefined;
  const message = error instanceof Error ? error.message : String(error || 'Groq API request failed.');

  if (isRateLimitError(error)) {
    return new Error(
      'Groq API rate limit reached. Please wait a moment and try again.'
    );
  }

  if (status === 401 || status === 403 || /invalid api key|authentication/i.test(message)) {
    return new Error(
      'Groq API authentication failed. Please check GROQ_API_KEY in the server .env file.'
    );
  }

  if (isTimeoutOrTransientError(error)) {
    return new Error('Groq API request timed out. Please try again in a moment.');
  }

  const cleanMessage = message.replace(/\s+/g, ' ').trim().slice(0, 320);
  return new Error(cleanMessage || 'Groq API request failed.');
}

function resolveModel(requestedModel: string): string {
  const cooldownUntil = rateLimitedUntilByModel.get(requestedModel) ?? 0;
  if (requestedModel === GROQ_TEXT_MODEL && cooldownUntil > Date.now()) {
    return GROQ_FAST_MODEL;
  }
  return requestedModel;
}

function extractJsonObject(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('```')) {
    const unfenced = trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    return unfenced;
  }
  return trimmed;
}

async function parseErrorResponse(res: Response): Promise<GroqHttpError> {
  let message = `Groq API request failed with status ${res.status}.`;
  let code: string | undefined;
  try {
    const data = (await res.json()) as { error?: { message?: string; code?: string } };
    if (data?.error?.message) message = data.error.message;
    if (data?.error?.code) code = data.error.code;
  } catch {
    // Keep status fallback message
  }
  return new GroqHttpError(res.status, message, code);
}

async function groqChatCompletion(options: {
  model: string;
  systemInstruction: string;
  input: string;
  jsonMode?: boolean;
  maxTokens?: number;
  temperature?: number;
  timeoutMs: number;
}): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);

  try {
    const res = await fetch(`${getBaseUrl()}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${getApiKey()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: options.model,
        messages: [
          { role: 'system', content: options.systemInstruction },
          { role: 'user', content: options.input },
        ],
        ...(options.jsonMode ? { response_format: { type: 'json_object' } } : {}),
        max_tokens: options.maxTokens ?? 2048,
        temperature: options.temperature ?? 0.3,
        stream: false,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      throw await parseErrorResponse(res);
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string | null } }>;
    };
    return data.choices?.[0]?.message?.content?.trim() ?? '';
  } finally {
    clearTimeout(timer);
  }
}

export async function generateStructuredJson<T>(options: {
  input: string;
  systemInstruction: string;
  schema: Record<string, unknown>;
  model?: string;
  thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
}): Promise<T> {
  getApiKey();
  const requestedModel = options.model ?? GROQ_TEXT_MODEL;
  const model = resolveModel(requestedModel);

  const systemWithSchema = `${options.systemInstruction}\n\nYou MUST respond with a single valid JSON object ONLY (no markdown fences, no extra text) strictly matching this JSON Schema:\n${JSON.stringify(options.schema)}`;

  const runCall = async (targetModel: string): Promise<T> => {
    const timeoutMs =
      targetModel === GROQ_TEXT_MODEL ? PRIMARY_MODEL_TIMEOUT_MS : FAST_MODEL_TIMEOUT_MS;
    const raw = await groqChatCompletion({
      model: targetModel,
      systemInstruction: systemWithSchema,
      input: options.input,
      jsonMode: true,
      maxTokens: 3072,
      temperature: 0.2,
      timeoutMs,
    });
    if (!raw) {
      throw new Error('Groq returned an empty structured response.');
    }
    return JSON.parse(extractJsonObject(raw)) as T;
  };

  try {
    return await runCall(model);
  } catch (error) {
    if ((isRateLimitError(error) || isTimeoutOrTransientError(error)) && model !== GROQ_FAST_MODEL) {
      rateLimitedUntilByModel.set(model, Date.now() + RATE_LIMIT_COOLDOWN_MS);
      console.info(
        `[Groq] ${model} unavailable (${isRateLimitError(error) ? 'rate limit' : 'timeout'}); routing structured reasoning to ${GROQ_FAST_MODEL} for 15m.`
      );
      try {
        return await runCall(GROQ_FAST_MODEL);
      } catch (fallbackErr) {
        throw extractFriendlyGroqError(fallbackErr);
      }
    }
    throw extractFriendlyGroqError(error);
  }
}

export async function generateTextInteraction(options: {
  input: string;
  systemInstruction: string;
  model?: string;
  thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
}): Promise<string> {
  getApiKey();
  const requestedModel = options.model ?? GROQ_TEXT_MODEL;
  const model = resolveModel(requestedModel);

  const runCall = async (targetModel: string): Promise<string> => {
    const timeoutMs =
      targetModel === GROQ_TEXT_MODEL ? PRIMARY_MODEL_TIMEOUT_MS : FAST_MODEL_TIMEOUT_MS;
    return groqChatCompletion({
      model: targetModel,
      systemInstruction: options.systemInstruction,
      input: options.input,
      maxTokens: 2048,
      temperature: 0.4,
      timeoutMs,
    });
  };

  try {
    return await runCall(model);
  } catch (error) {
    if ((isRateLimitError(error) || isTimeoutOrTransientError(error)) && model !== GROQ_FAST_MODEL) {
      rateLimitedUntilByModel.set(model, Date.now() + RATE_LIMIT_COOLDOWN_MS);
      console.info(
        `[Groq] ${model} unavailable (${isRateLimitError(error) ? 'rate limit' : 'timeout'}); routing text generation to ${GROQ_FAST_MODEL} for 15m.`
      );
      try {
        return await runCall(GROQ_FAST_MODEL);
      } catch (fallbackErr) {
        throw extractFriendlyGroqError(fallbackErr);
      }
    }
    throw extractFriendlyGroqError(error);
  }
}

async function* openGroqStream(options: {
  model: string;
  systemInstruction: string;
  input: string;
  timeoutMs: number;
}): AsyncGenerator<string, void, unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);

  let res: Response;
  try {
    res = await fetch(`${getBaseUrl()}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${getApiKey()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: options.model,
        messages: [
          { role: 'system', content: options.systemInstruction },
          { role: 'user', content: options.input },
        ],
        max_tokens: 2048,
        temperature: 0.4,
        stream: true,
      }),
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }

  if (!res.ok) {
    clearTimeout(timer);
    throw await parseErrorResponse(res);
  }

  if (!res.body) {
    clearTimeout(timer);
    throw new Error('Groq returned an empty stream.');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      clearTimeout(timer);

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        try {
          const parsed = JSON.parse(payload) as {
            choices?: Array<{ delta?: { content?: string | null } }>;
          };
          const delta = parsed.choices?.[0]?.delta?.content;
          if (delta) yield delta;
        } catch {
          // Ignore malformed keepalive chunk
        }
      }
    }
  } finally {
    clearTimeout(timer);
    reader.releaseLock();
  }
}

export async function* streamTextInteraction(options: {
  input: string;
  systemInstruction: string;
  model?: string;
  thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
}): AsyncGenerator<string, void, unknown> {
  getApiKey();
  const requestedModel = options.model ?? GROQ_FAST_MODEL;
  const model = resolveModel(requestedModel);

  const timeoutFor = (targetModel: string) =>
    targetModel === GROQ_TEXT_MODEL ? PRIMARY_MODEL_TIMEOUT_MS : FAST_MODEL_TIMEOUT_MS;

  try {
    yield* openGroqStream({
      model,
      systemInstruction: options.systemInstruction,
      input: options.input,
      timeoutMs: timeoutFor(model),
    });
  } catch (error) {
    if ((isRateLimitError(error) || isTimeoutOrTransientError(error)) && model !== GROQ_FAST_MODEL) {
      rateLimitedUntilByModel.set(model, Date.now() + RATE_LIMIT_COOLDOWN_MS);
      console.info(
        `[Groq] ${model} unavailable (${isRateLimitError(error) ? 'rate limit' : 'timeout'}); routing streaming reply to ${GROQ_FAST_MODEL} for 15m.`
      );
      try {
        yield* openGroqStream({
          model: GROQ_FAST_MODEL,
          systemInstruction: options.systemInstruction,
          input: options.input,
          timeoutMs: FAST_MODEL_TIMEOUT_MS,
        });
        return;
      } catch (fallbackErr) {
        throw extractFriendlyGroqError(fallbackErr);
      }
    }
    throw extractFriendlyGroqError(error);
  }
}
