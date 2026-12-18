import { createOpenAI } from '@ai-sdk/openai';
import {
  experimental_streamTextLowMemory as streamTextLowMemory,
  tool,
  Output,
  jsonSchema,
  zodSchema,
  type JSONSchema7,
  type UserContent,
  type LanguageModelUsage,
} from 'ai';
import type { z } from 'zod';
import { MAX_BODY } from '../runs/scheduler';
import {
  registration,
  searchResults,
  type SearchItems,
} from './search-results';
import { Problem } from '../runs/state';

export const MODEL = 'subq-savant-1.4';

export const STREAM_IDLE_MS = 30 * 60_000;

export const MAX_BLANK_RUN = 10_000;
export type ImagePart = {
  label: string;
  data: Uint8Array;
  mediaType: 'image/jpeg' | 'image/png';
};
export type ProviderRequest = {
  key?: string;
  instructions: string;
  content: string;
  corpusLength?: number;
  images?: ImagePart[];
  schema?: z.ZodType;
  effort: 'low' | 'high';
  maxOutputTokens?: number;
  web?: 'register' | 'plain';
  runId: string;
  signal: AbortSignal;
  delta?: (text: string) => void;
  searched?: () => void;
  sent: () => void;
};
export type ProviderUsage = {
  input: number | null;
  cached: number | null;
  output: number | null;
  reasoning: number | null;
  estimatedNanoUsd: number | null;
};
export type ProviderResult = {
  value?: unknown;
  usage: ProviderUsage;
  status: 'stop' | 'length' | 'error' | 'unknown' | 'cancelled';
  firstTextAt?: number;
  firstSignalAt?: number;
  reason: string;
  error?: Problem;
};
export interface Provider {
  respond(request: ProviderRequest): Promise<ProviderResult>;
}

function responseSchema(schema: z.ZodType) {
  const local = zodSchema(schema);
  function shape(node: JSONSchema7 | boolean) {
    if (typeof node === 'boolean') return;
    delete node.pattern;
    delete node.minLength;
    delete node.maxLength;
    delete node.minItems;
    delete node.maxItems;
    if (node.type === 'number') {
      delete node.minimum;
      delete node.maximum;
    }
    for (const child of Object.values(node.properties ?? {})) shape(child);
    if (Array.isArray(node.items)) node.items.forEach(shape);
    else if (node.items) shape(node.items);
  }
  return jsonSchema(
    async () => {
      const result = structuredClone(await local.jsonSchema);
      shape(result);
      return result;
    },
    { validate: local.validate },
  );
}

function streamFailure(error: unknown) {
  const message = error instanceof Error ? error.message : '';
  if (/json.schema|structured output|grammar|regex/i.test(message))
    return 'STREAM_FORMAT';
  if (/timed? out|timeout/i.test(message)) return 'STREAM_TIMEOUT';
  if (/rate.limit|overloaded/i.test(message)) return 'STREAM_CAPACITY';
  return 'STREAM';
}

function integer(value: number | undefined, max = Number.MAX_SAFE_INTEGER) {
  return value !== undefined &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= max
    ? value
    : null;
}
export function usageFields(usage?: LanguageModelUsage): ProviderUsage {
  const input = integer(usage?.inputTokens),
    output = integer(usage?.outputTokens);
  const cached = integer(
    usage?.inputTokenDetails?.cacheReadTokens,
    input ?? -1,
  );
  const reasoning = integer(
    usage?.outputTokenDetails?.reasoningTokens,
    output ?? -1,
  );
  const estimatedNanoUsd =
    input !== null && output !== null && cached !== null
      ? (input - cached) * 100 + cached * 10 + output * 500
      : null;
  return { input, output, cached, reasoning, estimatedNanoUsd };
}
export function apiProblem(error: unknown, sent: boolean) {
  if (error instanceof Problem) return error;
  const status = (error as { statusCode?: number })?.statusCode;
  if (status === 401 || status === 403)
    return new Problem(
      'KEY_REQUIRED',
      'SubQ rejected the key. Check your SubQ access in Settings.',
    );
  if (status === 429)
    return new Problem(
      'RATE_LIMIT',
      'SubQ is busy. Waiting for the next rate limit window.',
    );
  if (
    status === 413 ||
    (status === 400 &&
      /context|tokens? limit|too (?:large|long)/i.test(
        String((error as { responseBody?: string })?.responseBody),
      ))
  )
    return new Problem(
      'BUDGET_EXCEEDED',
      'The selected inputs exceeded the model’s context limit.',
    );
  if (status && status >= 400 && status < 500)
    return new Problem(
      'INVALID_REQUEST',
      'SubQ could not accept this research request.',
    );
  if (sent)
    return new Problem(
      'CALL_UNCERTAIN',
      'The connection ended before SubQ confirmed the result. Retrying may use additional tokens.',
    );
  return new Problem(
    'INCOMPLETE',
    'The request could not be sent to SubQ. Check your connection.',
  );
}

export class SubQ implements Provider {
  private readonly getKey: () => Promise<string | undefined>;
  private readonly transport: typeof fetch;
  constructor(
    getKey: () => Promise<string | undefined>,
    transport: typeof fetch = fetch,
  ) {
    this.getKey = getKey;
    this.transport = transport;
  }
  async respond(input: ProviderRequest): Promise<ProviderResult> {
    const key = await this.getKey();
    if (!key)
      throw new Problem(
        'KEY_REQUIRED',
        'Add your SubQ API key in Settings, then retry.',
      );
    input.signal.throwIfAborted();
    let sent = false;
    let firstSignalAt: number | undefined, firstTextAt: number | undefined;
    let failure: unknown;
    const registered: SearchItems = [];
    let searches = 0;
    let amount: LanguageModelUsage | undefined;
    let httpStatus: number | undefined;
    let reason = 'unknown';
    let bodyRejected = false;
    const stalled = new AbortController();
    const padded = new AbortController();
    const signal = AbortSignal.any([
      input.signal,
      stalled.signal,
      padded.signal,
    ]);
    let watchdog: NodeJS.Timeout | undefined;
    const subq = createOpenAI({
      apiKey: key,
      baseURL: 'https://api.subq.ai/v1',
      fetch: async (url, init) => {
        if (
          typeof init?.body !== 'string' ||
          Buffer.byteLength(init.body) > MAX_BODY
        ) {
          bodyRejected = true;
          throw new Problem(
            'BUDGET_EXCEEDED',
            'The serialized request exceeded 25 MiB.',
          );
        }
        signal.throwIfAborted();
        input.sent();
        sent = true;
        watchdog = setTimeout(() => stalled.abort(), STREAM_IDLE_MS);
        watchdog.unref();
        const response = await this.transport(url, {
          ...init,
          redirect: 'error',
        });
        httpStatus = response.status;
        return response;
      },
    });
    const split = input.images?.length ? input.corpusLength : undefined;
    const content: UserContent = [
      { type: 'text', text: input.content.slice(0, split) },
    ];
    for (const img of input.images ?? []) {
      content.push(
        { type: 'text', text: img.label },
        { type: 'file', data: img.data, mediaType: img.mediaType },
      );
    }
    if (split) content.push({ type: 'text', text: input.content.slice(split) });
    try {
      const structured =
        input.schema && !input.web
          ? Output.object({ schema: responseSchema(input.schema) })
          : undefined;
      const stream = streamTextLowMemory({
        model: subq.responses(MODEL),
        messages: [{ role: 'user', content }],
        maxRetries: 0,
        maxOutputTokens: input.maxOutputTokens,
        abortSignal: signal,
        onError: ({ error }) => {
          failure = error;
        },
        providerOptions: {
          openai: {
            instructions: input.instructions,
            store: false,
            include: ['reasoning.encrypted_content'],
            forceReasoning: true,
            reasoningEffort: input.effort,
            reasoningSummary: 'auto',
            promptCacheKey: input.runId,
          },
        },
        ...(input.web
          ? {
              tools: {
                web_search_preview: subq.tools.webSearchPreview({}),
                ...(input.web === 'register'
                  ? {
                      register: tool({
                        description:
                          'Submit titles and exact URLs or arXiv IDs from the web search. The app checks each reference before accepting it.',
                        inputSchema: registration,
                        execute: ({ items }) => {
                          registered.push(
                            ...items.slice(0, 100 - registered.length),
                          );
                          return { submitted: registered.length };
                        },
                      }),
                    }
                  : {}),
              },
            }
          : {}),
        output: structured && {
          ...Output.text(),
          responseFormat: structured.responseFormat,
        },
      });
      let text = '';
      let blank = 0;
      let step: Parameters<Output.Output['parseCompleteOutput']>[1] | undefined;
      for await (const part of stream.stream) {
        watchdog?.refresh();
        if (
          !firstSignalAt &&
          part.type !== 'start' &&
          part.type !== 'start-step'
        )
          firstSignalAt = Date.now();
        if (part.type === 'error') failure = part.error;
        if (
          part.type === 'tool-call' &&
          input.web &&
          part.toolName.startsWith('web_search')
        ) {
          searches++;
          input.searched?.();
        }
        if (part.type === 'text-delta') {
          firstTextAt ??= Date.now();
          text += part.text;
          input.delta?.(part.text);
          const kept = part.text.trimEnd().length;
          blank = kept ? part.text.length - kept : blank + part.text.length;
          if (blank > MAX_BLANK_RUN) padded.abort();
        }
        if (part.type === 'finish-step') {
          step = part;
          amount = part.usage;
        }
        if (part.type === 'finish') {
          amount = part.totalUsage;
          reason = part.finishReason;
        }
      }
      if (failure) throw failure;
      signal.throwIfAborted();
      reason = await stream.finishReason;
      amount = await stream.totalUsage;
      if (
        reason !== 'stop' &&
        !(input.web && reason === 'tool-calls' && registered.length)
      ) {
        const error = new Problem(
          'INCOMPLETE',
          reason === 'length'
            ? 'SubQ reached the output limit. This section was not published.'
            : 'SubQ stopped before completing this response.',
        );
        return {
          status: reason === 'length' ? 'length' : 'error',
          reason,
          usage: usageFields(amount),
          firstTextAt,
          firstSignalAt,
          error,
        };
      }
      let value: unknown;
      try {
        if (!step) throw new Error('Missing response metadata');
        value = input.web
          ? searchResults(searches, registered, text)
          : structured
            ? await structured.parseCompleteOutput({ text }, step)
            : text;
      } catch {
        throw new Problem(
          'INCOMPLETE',
          'The model returned an incomplete structured response.',
        );
      }
      return {
        status: 'stop',
        reason,
        value,
        usage: usageFields(amount),
        firstSignalAt,
        firstTextAt,
      };
    } catch (error) {
      if (padded.signal.aborted && !input.signal.aborted)
        return {
          status: 'error',
          reason: 'BLANK',
          usage: usageFields(amount),
          firstSignalAt,
          firstTextAt,
          error: new Problem(
            'INCOMPLETE',
            'SubQ stopped writing and sent only whitespace.',
          ),
        };
      const problem = bodyRejected
        ? new Problem(
            'BUDGET_EXCEEDED',
            'The serialized request exceeded 25 MiB.',
          )
        : apiProblem(failure ?? error, sent);
      const status = input.signal.aborted
        ? 'cancelled'
        : problem.issue.code === 'CALL_UNCERTAIN'
          ? 'unknown'
          : 'error';
      const detail = stalled.signal.aborted
        ? 'IDLE'
        : httpStatus === undefined
          ? 'TRANSPORT'
          : httpStatus >= 400
            ? 'HTTP_' + httpStatus
            : streamFailure(failure ?? error);
      return {
        status,
        usage: usageFields(status === 'unknown' ? undefined : amount),
        reason:
          status === 'unknown'
            ? 'CALL_UNCERTAIN_' + detail
            : input.signal.aborted
              ? 'cancelled'
              : problem.issue.code,
        firstSignalAt,
        firstTextAt,
        error: problem,
      };
    } finally {
      clearTimeout(watchdog);
    }
  }
}
