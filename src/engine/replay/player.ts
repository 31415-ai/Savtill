import { setTimeout as delay } from 'node:timers/promises';
import { and, eq } from 'drizzle-orm';
import * as t from '../db/schema';
import type { ResearchProgram, RunContext } from '../runs/context';
import { found, uuid, type Candidate, type Work } from '../runs/state';
import {
  locate,
  prepareDocument,
  registerDocument,
  setIncluded,
  type Document,
} from '../artifacts/documents';
import type { ArticlePart, Operation, RunStatus } from '../types';
import type { Replay, ReplayCommit, ReplayPart } from './format';
import { demo, demos } from './demos';

export type ReplaySource = {
  list(): { demoId: string; title: string }[];
  load(demoId: string): Replay;
  wait?(ms: number, signal: AbortSignal): Promise<unknown>;
};

const kept: RunStatus[] = ['running', 'completed', 'failed', 'cancelled'];

export class ReplayProgram implements ResearchProgram {
  readonly list: ReplaySource['list'];
  readonly load: ReplaySource['load'];
  private readonly wait: NonNullable<ReplaySource['wait']>;
  constructor(source: Partial<ReplaySource> = {}) {
    this.list = source.list ?? demos;
    this.load = source.load ?? demo;
    this.wait =
      source.wait ?? ((ms, signal) => delay(ms, undefined, { signal }));
  }
  async execute(ctx: RunContext) {
    const state = found(ctx.work().replay);
    const replay = this.load(state.demoId);
    const { events } = replay;
    const parts = new Map<string, ReplayPart>();
    const studies: Record<string, unknown> = {};
    const fold = (c: ReplayCommit) => {
      for (const part of c.parts ?? []) parts.set(part.partId, part);
      Object.assign(studies, c.studies);
    };
    let next = state.next;
    for (const e of events.slice(0, next)) if ('commit' in e) fold(e.commit);
    let previous = events[next - 1]?.at ?? events[0].at;
    let shorten: number | undefined;
    for (; next < events.length; next++) {
      const e = events[next];
      const gap = Math.max(0, e.at - previous);
      const wait = shorten === undefined ? gap : Math.min(gap, shorten);
      if (wait) await this.wait(wait, ctx.signal);
      ctx.signal.throwIfAborted();
      previous = e.at;
      shorten = undefined;
      if ('skip' in e) shorten = e.skip;
      else if ('draft' in e)
        ctx.draft(e.draft.markdown, e.draft.generation, e.draft.position);
      else {
        fold(e.commit);
        const index = next + 1;
        const ahead = events
          .slice(index)
          .find(
            (x): x is Extract<typeof x, { commit: unknown }> => 'commit' in x,
          );
        const following = events.slice(index).find((x) => !('skip' in x));
        const skip = events[index];
        const recorded = following ? following.at - e.at : 0;
        const shown =
          skip && 'skip' in skip ? Math.min(recorded, skip.skip) : recorded;
        ctx.edit(
          (w) =>
            this.apply(ctx, w, replay, e.commit, parts, studies, {
              index,
              target: ahead?.commit.view.estimate.percent,
              pace: recorded ? shown / recorded : 1,
            }),
          e.commit.changed,
        );
      }
    }
    const end = ctx.work();
    if (end.view.status !== 'completed' || end.postPending)
      ctx.edit(
        (w) => {
          w.view.status = 'completed';
          w.view.secondary = [];
          w.postPending = false;
          w.phase = 'done';
        },
        ['sessions'],
      );
  }
  private apply(
    ctx: RunContext,
    w: Work,
    replay: Replay,
    c: ReplayCommit,
    parts: Map<string, ReplayPart>,
    studies: Record<string, unknown>,
    { index, target, pace }: { index: number; target?: number; pace: number },
  ) {
    const { library, runId } = ctx;
    const now = Date.now();
    for (const { rank, url, ...row } of c.sources ?? []) {
      const old = library.db
        .select({ details: t.sources.details })
        .from(t.sources)
        .where(and(eq(t.sources.runId, runId), eq(t.sources.id, row.sourceId)))
        .get()?.details;
      const candidate: Candidate = {
        canonical: 'replay:' + row.sourceId,
        via: ['replay'],
        ...old,
        rank,
        ...(url ? { url } : {}),
        public: { ...row, cited: old?.public.cited ?? false },
      };
      library.saveCandidate(runId, candidate);
    }
    for (const call of c.calls ?? []) {
      const taskId = uuid('task');
      library.db
        .insert(t.tasks)
        .values({
          id: taskId,
          runId,
          key: taskId,
          hash: taskId,
          kind: call.operation as Operation,
          state: 'done',
          startedAt: now - call.ms,
          endedAt: now,
        })
        .run();
      library.db
        .insert(t.calls)
        .values({
          id: uuid('call'),
          taskId,
          runId,
          operation: call.operation as Operation,
          model: call.model,
          effort: 'high',
          sourceCount: call.sourceCount,
          startedAt: now - call.ms,
          endedAt: now,
          status: call.status as 'stop',
          requestHash: taskId,
          inputEstimate: call.input ?? 0,
          input: call.input,
          cached: call.cached,
          output: call.output,
          reasoning: call.reasoning,
          estimatedNanoUsd: call.estimatedNanoUsd,
        })
        .run();
    }
    const reader = c.view.reader && {
      ...c.view.reader,
      articleId: w.articleId,
    };
    if (reader)
      this.publish(
        ctx,
        w,
        replay,
        reader,
        parts,
        studies,
        !!(c.parts || c.studies),
      );
    const status = kept.includes(c.view.status) ? c.view.status : 'running';
    const { issue, review } = c.view;
    w.view = {
      ...w.view,
      ...c.view,
      status,
      review: review && {
        ...review,
        durationMs: Math.max(1, Math.round(review.durationMs * pace)),
        timer:
          review.timer.state === 'ticking'
            ? {
                state: 'ticking',
                deadlineAt: now + review.timer.deadlineAt * pace,
              }
            : review.timer,
      },
      reader,
      estimate: { ...c.view.estimate, asOf: now },
      issue: issue && {
        ...issue,
        ...(issue.retryAt ? { retryAt: now + issue.retryAt } : {}),
      },
    };
    w.operationAt = now;
    w.durationMs = Math.max(1, c.view.estimate.remainingMs);
    w.basePercent = c.view.estimate.percent;
    w.targetPercent = Math.max(w.basePercent, target ?? w.basePercent);
    w.postPending = status === 'completed' && c.view.secondary.length > 0;
    w.phase =
      status === 'completed' ? (w.postPending ? 'post' : 'done') : 'compose';
    w.replay = { ...found(w.replay), next: index };
  }
  private publish(
    ctx: RunContext,
    w: Work,
    replay: Replay,
    reader: NonNullable<Work['view']['reader']>,
    parts: Map<string, ReplayPart>,
    studies: Record<string, unknown>,
    changed: boolean,
  ) {
    const { library, runId, articles } = ctx;
    const old = library.db
      .select()
      .from(t.articles)
      .where(
        and(
          eq(t.articles.id, reader.articleId),
          eq(t.articles.revision, reader.revision),
        ),
      )
      .get();
    const visible = old?.reader.orderedPartIds ?? [];
    if (
      old?.reader.final ||
      (old &&
        !changed &&
        visible.length === reader.orderedPartIds.length &&
        JSON.stringify(old.reader) === JSON.stringify(reader))
    )
      return;
    const fresh = reader.orderedPartIds.slice(visible.length).map(
      (partId, i): ArticlePart => ({
        ...found(parts.get(partId)),
        articleId: reader.articleId,
        revision: reader.revision,
        ordinal: visible.length + i + 1,
      }),
    );
    for (const part of fresh)
      for (const block of part.blocks)
        for (const { sourceId } of block.citations) {
          const row = library.source(runId, sourceId);
          if (row.artifactId) continue;
          const candidate = row.details;
          const status = candidate.public.status;
          registerDocument(
            library,
            prepareDocument(
              library,
              runId,
              candidate,
              found(replay.passages[sourceId]),
            ),
          );
          candidate.public.status = status;
          library.saveCandidate(runId, candidate);
        }
    const docs: Document[] = library.db
      .select()
      .from(t.sources)
      .where(eq(t.sources.runId, runId))
      .all()
      .filter((row) => row.artifactId && replay.passages[row.id])
      .map((row) => ({
        candidate: row.details,
        passages: replay.passages[row.id],
      }));
    const statuses = docs.map((d) => d.candidate.public.status);
    setIncluded(library, runId, docs);
    for (const [i, { candidate }] of docs.entries()) {
      candidate.public.status = statuses[i];
      library.saveCandidate(runId, candidate);
    }
    for (const part of reader.orderedPartIds.map((id) => found(parts.get(id))))
      for (const widget of part.widgets) {
        const spec = studies[widget.widgetId];
        const resultId =
          widget.state === 'approved' && spec
            ? library.saveJson(runId, 'widgets', spec)
            : null;
        const fields = {
          state: widget.state,
          partId: part.partId,
          fallbackText: widget.fallbackText,
          resultId,
        };
        library.db
          .insert(t.widgets)
          .values({
            runId,
            widgetId: widget.widgetId,
            specId: library.saveJson(runId, 'widgets', {
              fallbackText: widget.fallbackText,
            }),
            ...fields,
          })
          .onConflictDoUpdate({
            target: [t.widgets.runId, t.widgets.widgetId],
            set: fields,
          })
          .run();
      }
    const index = locate(docs);
    articles.publish(w, reader, articles.prepare(runId, fresh, index));
  }
}
