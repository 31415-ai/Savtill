import { and, desc, eq, gte, lte } from 'drizzle-orm';
import { z } from 'zod';
import { digest, sha256 } from '../artifacts/files';
import type { Activity, Operation } from '../types';
import { EngineShutdown, type RunContext } from '../runs/context';
import { Problem, outOfSpace, uuid } from '../runs/state';
import {
  Scheduler,
  estimateTokens,
  nextMinute,
  until,
} from '../runs/scheduler';
import { inputLimit, requestSize } from './request-size';
import { calls, tasks, runs } from '../db/schema';
import {
  apiProblem,
  usageFields,
  type Provider,
  type ImagePart,
  type ProviderResult,
  MODEL,
} from './subq';

export interface Ask<T> {
  key: string;
  operation: Operation;
  instructions: string;
  content: string;
  corpusLength?: number;
  images?: ImagePart[];
  effort?: 'low' | 'high';
  maxOutputTokens?: number;
  web?: 'register' | 'plain';
  sourceCount?: number;
  schema?: z.ZodType<T>;
  delta?: (delta: string, generation: number) => void;
  validate?: (value: T) => void;
  rejectRetry?: boolean;
  deadline?: number;
  queue?: {
    signal: AbortSignal;
    onWait: (report?: () => void) => void;
  };
}
const revision = 'research-1';

export class Model {
  private readonly provider: Provider;
  private readonly scheduler: Scheduler;
  constructor(provider: Provider, scheduler = new Scheduler()) {
    this.provider = provider;
    this.scheduler = scheduler;
  }
  duration(
    ctx: RunContext,
    operation: Operation,
    input: number,
    effort: 'low' | 'high',
  ) {
    const rows = ctx.library.db
      .select({ start: calls.startedAt, end: calls.endedAt })
      .from(calls)
      .where(
        and(
          eq(calls.operation, operation),
          eq(calls.status, 'stop'),
          eq(calls.effort, effort),
          gte(calls.input, Math.floor(input / 2)),
          lte(calls.input, Math.max(12000, input * 2)),
        ),
      )
      .orderBy(desc(calls.endedAt))
      .limit(15)
      .all();
    const durations = rows
      .map((r) => (r.end ?? r.start) - r.start)
      .filter((v) => v > 1000)
      .sort((a, b) => a - b);
    return durations.length >= 3
      ? durations[Math.floor(durations.length / 2)]
      : undefined;
  }
  async ask<T = string>(ctx: RunContext, input: Ask<T>): Promise<T> {
    const { runId, library } = ctx;
    const { db } = library;
    const effort = input.effort ?? 'high';
    const images = input.images ?? [];
    const work = ctx.check();
    if (input.web && (work.onlyProvided || work.phase !== 'discover'))
      throw new Problem('FORBIDDEN', 'Search is disabled for this request.', {
        retryable: false,
      });
    const schema = input.schema
      ? z.toJSONSchema(input.schema, { io: 'input' })
      : undefined;
    const hash = digest({
      revision,
      model: MODEL,
      effort,
      maxOutputTokens: input.maxOutputTokens,
      content: sha256(input.content),
      imagesAfter: images.length ? input.corpusLength : undefined,
      instructions: input.instructions,
      schema,
      images: images.map((i) => [i.label, sha256(i.data)]),
      web: input.web,
    });
    const prior = db
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.runId, runId),
          eq(tasks.key, input.key),
          eq(tasks.hash, hash),
        ),
      )
      .get();
    if (prior?.state === 'done' && prior.outputId) {
      try {
        const stored = library.json<T>(runId, prior.outputId);
        const checked = input.schema ? input.schema.parse(stored) : stored;
        input.validate?.(checked);
        return checked;
      } catch {
        db.update(tasks)
          .set({ state: 'error' })
          .where(eq(tasks.id, prior.id))
          .run();
      }
    }
    const taskId = prior?.id ?? uuid('task');
    const { tokens: baseSize, bytes } = requestSize(
      input.content,
      input.instructions,
      schema,
      images,
    );
    if (bytes > inputLimit.bytes)
      throw new Problem(
        'BUDGET_EXCEEDED',
        'The request exceeds 25 MiB including its images.',
      );
    let correction = '',
      attempt = 0,
      rateRetries = 0;
    let interrupted: Activity | undefined;
    const deadline = input.deadline
      ? AbortSignal.timeout(Math.max(1, Math.ceil(input.deadline - Date.now())))
      : undefined;
    const signal = deadline
      ? AbortSignal.any([ctx.cancelSignal, deadline])
      : ctx.cancelSignal;
    const queueSignal = AbortSignal.any([
      ctx.signal,
      ...(deadline ? [deadline] : []),
      ...(input.queue ? [input.queue.signal] : []),
    ]);
    const waiting = (time: number) => {
      if (input.deadline && time > input.deadline)
        throw new Problem('RATE_LIMIT', 'Search paused at the service limit.');
      const report = () =>
        ctx.edit((w) => {
          interrupted ??= w.view.primary;
          const { taskId } = interrupted;
          w.view.primary = { taskId, operation: 'retry_wait' };
          w.view.issue = {
            code: 'RATE_LIMIT',
            safeMessage: 'Waiting for model capacity.',
            retryable: false,
            retryAt: time,
            taskId,
          };
        });
      if (input.queue) input.queue.onWait(report);
      else report();
    };
    while (true) {
      queueSignal.throwIfAborted();
      ctx.check();
      const inputEstimate = baseSize + estimateTokens(correction);
      const release = await this.scheduler.acquire(
        inputEstimate,
        queueSignal,
        waiting,
      );
      let sent: string | undefined;
      let blocked: unknown;
      let response: ProviderResult | undefined;

      const withdrawn = Promise.withResolvers<never>();
      const withdraw = () => {
        if (!sent) withdrawn.reject(queueSignal.reason);
      };
      const startedAt = Date.now();
      const generation = startedAt;
      try {
        const work = ctx.check();
        input.queue?.onWait();
        const current = interrupted;
        if (
          current &&
          work.view.primary.operation === 'retry_wait' &&
          work.view.primary.taskId === current.taskId
        )
          ctx.edit((w) => {
            w.view.issue = null;
            w.view.primary = current;
          });
        interrupted = undefined;
        queueSignal.throwIfAborted();
        queueSignal.addEventListener('abort', withdraw, { once: true });
        const request = this.provider.respond({
          key: input.key,
          instructions: input.instructions,
          content: input.content + correction,
          corpusLength: input.corpusLength,
          maxOutputTokens: input.maxOutputTokens,
          images,
          signal,
          effort,
          web: input.web,
          schema: input.schema,
          runId,
          delta: input.delta
            ? (text) => input.delta!(text, generation)
            : undefined,
          sent: () => {
            try {
              queueSignal.throwIfAborted();
              ctx.check();
              if (library.hasUnconfirmedRequest(runId))
                throw new Problem(
                  'CALL_UNCERTAIN',
                  'Confirm the outstanding request before retrying.',
                );
              const id = uuid('call');
              library.files.reserveLedgerSpace();
              library.transaction(() => {
                db.insert(tasks)
                  .values({
                    id: taskId,
                    runId,
                    key: input.key,
                    hash,
                    kind: input.operation,
                    state: 'working',
                    startedAt,
                  })
                  .onConflictDoUpdate({
                    target: tasks.id,
                    set: { state: 'working', startedAt, endedAt: null },
                  })
                  .run();
                db.insert(calls)
                  .values({
                    id,
                    taskId,
                    runId,
                    model: MODEL,
                    operation: input.operation,
                    effort,
                    requestHash: hash,
                    sourceCount: input.sourceCount ?? 0,
                    startedAt,
                    status: 'started',
                    inputEstimate,
                  })
                  .run();
              });
              sent = id;
            } catch (error) {
              blocked = error;
              throw error;
            }
          },
        });
        response = await Promise.race([request, withdrawn.promise]);
      } catch (error) {
        if (!sent) throw blocked ?? error;
        const problem = apiProblem(error, true);
        const status = ctx.cancelSignal.aborted
          ? 'cancelled'
          : problem.issue.code === 'CALL_UNCERTAIN'
            ? 'unknown'
            : 'error';
        response = {
          status,
          usage: usageFields(),
          reason: problem.issue.code,
          error: problem,
        };
      } finally {
        queueSignal.removeEventListener('abort', withdraw);
        if (
          response?.status === 'cancelled' &&
          sent &&
          (ctx.cancelSignal.reason instanceof EngineShutdown ||
            (!ctx.cancelSignal.aborted && deadline?.aborted))
        ) {
          response = {
            ...response,
            status: 'unknown',
            reason: 'CALL_UNCERTAIN',
            error: new Problem(
              'CALL_UNCERTAIN',
              'The request ended before SubQ confirmed the result.',
            ),
          };
        }
        release(sent ? response?.usage : null);
      }
      if (
        sent &&
        db.select({ id: runs.id }).from(runs).where(eq(runs.id, runId)).get()
      ) {
        const id = sent;
        const record = () =>
          library.transaction(() => {
            db.update(calls)
              .set({
                status: response.status,
                finishReason: response.reason,
                endedAt: Date.now(),
                firstSignalAt: response.firstSignalAt,
                firstTextAt: response.firstTextAt,
                ...response.usage,
              })
              .where(eq(calls.id, id))
              .run();
            db.update(tasks)
              .set({
                state: response.status === 'unknown' ? 'unknown' : 'error',
                endedAt: Date.now(),
              })
              .where(eq(tasks.id, taskId))
              .run();
            library.edit(runId, () => {}, ['usage']);
          });
        try {
          record();
        } catch (error) {
          if (!outOfSpace(error)) throw error;
          try {
            record();
          } catch (again) {
            if (!outOfSpace(again)) throw again;
            library.transaction(() => {
              db.update(calls)
                .set({ status: 'unknown', endedAt: Date.now() })
                .where(eq(calls.id, id))
                .run();
              db.update(tasks)
                .set({ state: 'unknown', endedAt: Date.now() })
                .where(eq(tasks.id, taskId))
                .run();
            });
            throw error;
          }
        }
      }
      ctx.cancelSignal.throwIfAborted();
      if (blocked) throw blocked;
      if (!sent && response.error) throw response.error;
      if (!sent)
        throw new Problem('INCOMPLETE', 'The model request did not start.');
      const limited = response.error?.issue.code === 'RATE_LIMIT';
      if (limited && rateRetries++ < 3) {
        const time = nextMinute();
        this.scheduler.block(time);
        waiting(time);
        await until(time, queueSignal);
        continue;
      }
      let value: T;
      try {
        if (response.status !== 'stop' || response.error)
          throw (
            response.error ??
            new Problem('INCOMPLETE', 'The model response was interrupted.')
          );
        const checked = (input.schema ?? z.string().trim().min(1)).safeParse(
          response.value,
        );
        if (!checked.success)
          throw new Problem(
            'INCOMPLETE',
            'The response did not follow the requested format.',
          );
        value = checked.data as T;
        input.validate?.(value);
      } catch (error) {
        if (
          !(error instanceof Problem) ||
          error.issue.code !== 'INCOMPLETE' ||
          response.status === 'length' ||
          input.rejectRetry ||
          attempt++ >= 2
        )
          throw error;
        correction =
          '\n\nRegenerate the complete result. The previous result failed validation. ' +
          error.issue.safeMessage;
        continue;
      }
      const artifact = library.files.prepare(
        runId,
        'research',
        JSON.stringify(value),
      );
      library.transaction(() => {
        const outputId = library.register(artifact);
        db.update(tasks)
          .set({ state: 'done', outputId, endedAt: Date.now() })
          .where(eq(tasks.id, taskId))
          .run();
      });
      ctx.check();
      return value;
    }
  }
}
