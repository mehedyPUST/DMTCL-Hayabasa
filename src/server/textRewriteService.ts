import type {
  AiRewriteContext,
  AiRewriteResult,
  AiRewriteTone,
} from '../types/cooperative.ts';

const GROQ_API_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';
export const DEFAULT_GROQ_MODEL = 'llama-3.3-70b-versatile';

export function getGroqApiKey(): string {
  return process.env.GROQ_API_KEY?.trim() || '';
}

export function getGroqModel(): string {
  return process.env.GROQ_MODEL?.trim() || DEFAULT_GROQ_MODEL;
}

export function isGroqConfigured(): boolean {
  return getGroqApiKey().length > 0;
}

interface GroqMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

function stripJsonCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

export function extractJsonObjectFromText<T>(raw: string): T {
  const clean = stripJsonCodeFences(raw);
  try {
    return JSON.parse(clean) as T;
  } catch {
    const startIdx = clean.indexOf('{');
    const endIdx = clean.lastIndexOf('}');
    if (startIdx !== -1 && endIdx > startIdx) {
      const candidate = clean.slice(startIdx, endIdx + 1);
      try {
        return JSON.parse(candidate) as T;
      } catch {
        // Fallback: sanitize literal control newlines inside quoted strings if present
        const sanitized = candidate.replace(/[\u0000-\u0019]+/g, ' ');
        return JSON.parse(sanitized) as T;
      }
    }
    throw new Error('Groq API returned invalid JSON output.');
  }
}

function extractMessageContentText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object' && 'text' in part) {
          return String((part as { text?: unknown }).text || '');
        }
        return '';
      })
      .join('');
  }
  return '';
}

function stripThinkTags(raw: string): string {
  return raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/gi, '')
    .trim();
}

function applyReasoningModelDefaults(body: Record<string, unknown>, model: string): void {
  const maxTokens = Number(body.max_tokens || 2400);
  if (/^openai\/gpt-oss/i.test(model)) {
    body.reasoning_effort = 'low';
    body.max_tokens = Math.max(maxTokens, 4096);
  } else if (/qwen3/i.test(model)) {
    body.reasoning_effort = 'none';
    body.max_tokens = Math.max(maxTokens, 3200);
  } else if (/deepseek-r1/i.test(model)) {
    body.reasoning_format = 'hidden';
    body.max_tokens = Math.max(maxTokens, 4096);
  }
}

class GroqHttpError extends Error {
  status: number;
  code?: string;
  failedGeneration?: string;

  constructor(message: string, status: number, code?: string, failedGeneration?: string) {
    super(message);
    this.name = 'GroqHttpError';
    this.status = status;
    this.code = code;
    this.failedGeneration = failedGeneration;
  }
}

interface GroqChatChoice {
  finish_reason?: string | null;
  message?: {
    content?: unknown;
    reasoning?: string;
    reasoning_content?: string;
  };
}

async function executeGroqChatOnce(params: {
  messages: GroqMessage[];
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
  includeReasoningHints?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<{
  content: string;
  reasoningFallback: string;
  finishReason: string;
  model: string;
}> {
  const apiKey = getGroqApiKey();
  if (!apiKey) {
    throw new Error('GROQ_API_KEY is not configured in the server environment.');
  }

  const fetchFn = params.fetchImpl || fetch;
  const model = getGroqModel();
  const body: Record<string, unknown> = {
    model,
    messages: params.messages,
    temperature: params.temperature ?? 0.35,
    max_tokens: params.maxTokens ?? 2400,
  };

  if (params.jsonMode) {
    body.response_format = { type: 'json_object' };
  }

  if (params.includeReasoningHints !== false) {
    applyReasoningModelDefaults(body, model);
  }

  const response = await fetchFn(GROQ_API_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(35000),
  });

  if (!response.ok) {
    let errorMessage = `Groq API request failed (${response.status}).`;
    let errorCode: string | undefined;
    let failedGeneration: string | undefined;
    try {
      const errJson = (await response.json()) as {
        error?: { message?: string; code?: string; failed_generation?: string };
      };
      if (errJson?.error?.message) {
        errorMessage = `Groq API error (${response.status}): ${errJson.error.message}`;
      }
      errorCode = errJson?.error?.code;
      failedGeneration = errJson?.error?.failed_generation;
    } catch {
      // Ignore parse failures on upstream error bodies
    }
    throw new GroqHttpError(errorMessage, response.status, errorCode, failedGeneration);
  }

  const data = (await response.json()) as {
    model?: string;
    choices?: GroqChatChoice[];
  };

  const choice = data?.choices?.[0];
  const rawContent = extractMessageContentText(choice?.message?.content);
  const cleanedContent = stripThinkTags(rawContent);
  const reasoningFallback = String(
    choice?.message?.reasoning_content || choice?.message?.reasoning || ''
  ).trim();

  return {
    content: cleanedContent,
    reasoningFallback,
    finishReason: String(choice?.finish_reason || '').trim(),
    model: data?.model || model,
  };
}

function extractRecoverableReasoningText(reasoning: string): string {
  if (!reasoning) return '';
  const startIdx = reasoning.indexOf('{');
  const endIdx = reasoning.lastIndexOf('}');
  if (startIdx !== -1 && endIdx > startIdx) {
    return reasoning.slice(startIdx, endIdx + 1).trim();
  }
  return '';
}

async function callGroqChat(params: {
  messages: GroqMessage[];
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<{ content: string; model: string }> {
  let firstAttempt;
  let supportsReasoningHints = true;
  try {
    firstAttempt = await executeGroqChatOnce({
      ...params,
      includeReasoningHints: true,
    });
  } catch (err) {
    const isUnsupportedReasoningHint =
      err instanceof GroqHttpError &&
      err.status === 400 &&
      /reasoning_effort|reasoning_format/i.test(err.message);
    if (!isUnsupportedReasoningHint) {
      throw err;
    }
    supportsReasoningHints = false;
    firstAttempt = await executeGroqChatOnce({
      ...params,
      includeReasoningHints: false,
    });
  }

  if (firstAttempt.content) {
    return {
      content: firstAttempt.content,
      model: firstAttempt.model,
    };
  }

  const recoveredFromFirst = extractRecoverableReasoningText(firstAttempt.reasoningFallback);
  if (recoveredFromFirst) {
    return {
      content: recoveredFromFirst,
      model: firstAttempt.model,
    };
  }

  // Automatic single retry when Groq returns HTTP 200 with an empty completion
  // (e.g. reasoning-token exhaustion, strict json_object stall, or transient upstream blank reply).
  const retryMaxTokens = Math.min(8192, Math.max(params.maxTokens ?? 2400, 4096));
  const retryTemp = Math.max(params.temperature ?? 0.35, 0.25);

  const retryAttempt = await executeGroqChatOnce({
    messages: params.messages,
    temperature: retryTemp,
    maxTokens: retryMaxTokens,
    jsonMode: false,
    includeReasoningHints: supportsReasoningHints,
    fetchImpl: params.fetchImpl,
  });

  if (retryAttempt.content) {
    return {
      content: retryAttempt.content,
      model: retryAttempt.model,
    };
  }

  const recoveredFromRetry = extractRecoverableReasoningText(retryAttempt.reasoningFallback);
  if (recoveredFromRetry) {
    return {
      content: recoveredFromRetry,
      model: retryAttempt.model,
    };
  }

  const reasonTag = retryAttempt.finishReason || firstAttempt.finishReason || 'empty';
  throw new Error(
    `Groq API returned an empty completion (model: ${retryAttempt.model}, finish_reason: ${reasonTag}). Please retry or verify GROQ_MODEL.`
  );
}

export async function callGroqJson<T>(params: {
  messages: GroqMessage[];
  temperature?: number;
  maxTokens?: number;
  fetchImpl?: typeof fetch;
}): Promise<{ parsed: T; model: string }> {
  try {
    const result = await callGroqChat({
      ...params,
      jsonMode: true,
    });
    return {
      parsed: extractJsonObjectFromText<T>(result.content),
      model: result.model,
    };
  } catch (err) {
    const isJsonValidationError =
      err instanceof GroqHttpError &&
      err.status === 400 &&
      (err.code === 'json_validate_failed' || /validate json/i.test(err.message));

    const isRecoverableOutputFailure =
      isJsonValidationError ||
      (err instanceof Error &&
        !(err instanceof GroqHttpError) &&
        (/empty completion/i.test(err.message) || /invalid JSON output/i.test(err.message)));

    if (!isRecoverableOutputFailure) {
      throw err;
    }

    // Attempt to recover if Groq returned a nearly-valid JSON snippet in failed_generation
    if (err instanceof GroqHttpError && err.failedGeneration) {
      try {
        return {
          parsed: extractJsonObjectFromText<T>(err.failedGeneration),
          model: getGroqModel(),
        };
      } catch {
        // Fall through to non-strict JSON-mode retry
      }
    }

    // Retry cleanly without response_format=json_object so Groq's strict validator does not abort
    const fallbackMessages: GroqMessage[] = [
      ...params.messages,
      {
        role: 'system',
        content:
          'Output ONLY a single valid JSON object starting with { and ending with }. Escape any quotes or newlines inside JSON strings properly. Do not include markdown fences or extra commentary.',
      },
    ];

    const retryResult = await callGroqChat({
      messages: fallbackMessages,
      temperature: Math.max(params.temperature ?? 0.35, 0.25),
      maxTokens: Math.max(params.maxTokens ?? 2400, 3200),
      jsonMode: false,
      fetchImpl: params.fetchImpl,
    });

    return {
      parsed: extractJsonObjectFromText<T>(retryResult.content),
      model: retryResult.model,
    };
  }
}

const CONTEXT_GUIDANCE: Record<AiRewriteContext, string> = {
  meeting_schedule:
    'an official cooperative meeting title and agenda scheduled by a Fund Manager for all cooperative members. Make the title clear and format the agenda as crisp, actionable points.',
  notice:
    'an official Cooperative Notice Board announcement published by governance leadership. Ensure clarity, trustworthiness, and clear dates/obligations.',
  loan_purpose:
    'a Qard Hasan (interest-free cooperative loan) application purpose and supporting review note. Keep it dignified, transparent, factual, and respectful for peer review and supermajority member voting without inventing financial claims.',
  poll:
    'a cooperative Decision Opinion Poll title and background description so voting members clearly understand the choice, charter impact, and decision scope.',
  investment_thesis:
    'a post-maturity Shariah-compliant Halal project investment mandate statement for a cooperative fund charter.',
  faq:
    'a cooperative Knowledge Base FAQ question and charter-aligned answer that is clear, concise, and helpful for members.',
  general:
    'a cooperative member communication within Amanah Co-op Treasury. Keep it clear, respectful, and accurate.',
};

const TONE_GUIDANCE: Record<AiRewriteTone, string> = {
  clear: 'Improve grammar, readability, and structure while keeping the original intent and warmth.',
  concise: 'Tighten wording so it is brief, scannable, and direct without losing key facts or dates.',
  formal: 'Use polished, official cooperative governance phrasing suitable for formal announcements or records.',
};

export async function rewriteCooperativeText(params: {
  text: string;
  title?: string;
  context: AiRewriteContext;
  tone?: AiRewriteTone;
}): Promise<AiRewriteResult> {
  const cleanText = String(params.text || '').trim();
  const cleanTitle = params.title !== undefined ? String(params.title).trim() : undefined;

  if (!cleanText && !cleanTitle) {
    throw new Error('Provide text or a title to rewrite.');
  }

  const tone: AiRewriteTone =
    params.tone === 'concise' || params.tone === 'formal' ? params.tone : 'clear';

  const { parsed, model } = await callGroqJson<{
    rewrittenTitle?: string;
    rewrittenText?: string;
    improvements?: string[];
  }>({
    temperature: 0.35,
    maxTokens: 2400,
    messages: [
      {
        role: 'system',
        content:
          `You are an editorial writing assistant for Amanah Co-op Treasury (an encrypted Islamic cooperative savings, Qard Hasan interest-free loan, and Halal investment fund). ` +
          `You are rewriting ${CONTEXT_GUIDANCE[params.context] || CONTEXT_GUIDANCE.general} ` +
          `${TONE_GUIDANCE[tone]} ` +
          `CRITICAL RULES:\n` +
          `1. Keep the SAME language as the user's input (if Bengali/বাংলা, rewrite in natural Bangla; if English, rewrite in natural English; if mixed, preserve key Bengali terms naturally).\n` +
          `2. Never invent numbers, dates, amounts, interest/riba terms, or fake facts.\n` +
          `3. Preserve any @Name mentions, URLs, member codes (e.g. AMN-001), and emojis naturally.\n` +
          `4. Return a single JSON object with keys: "rewrittenTitle" (string, include if title was provided), "rewrittenText" (string with escaped \\n for line breaks), and "improvements" (array of 1-3 short strings).`,
      },
      {
        role: 'user',
        content: JSON.stringify({
          context: params.context,
          tone,
          title: cleanTitle ?? null,
          text: cleanText,
        }),
      },
    ],
  });

  const rewrittenText = String(parsed.rewrittenText || cleanText).trim();
  const rewrittenTitle =
    cleanTitle !== undefined ? String(parsed.rewrittenTitle || cleanTitle).trim() : undefined;
  const improvements = Array.isArray(parsed.improvements)
    ? parsed.improvements
        .map((item) => String(item || '').trim())
        .filter(Boolean)
        .slice(0, 3)
    : ['Clarity and grammar refined'];

  return {
    ...(rewrittenTitle !== undefined ? { rewrittenTitle } : {}),
    rewrittenText: rewrittenText || cleanText,
    improvements,
    model,
  };
}
