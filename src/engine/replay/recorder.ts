import { mkdirSync, writeFileSync, appendFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { and, asc, eq, ne } from 'drizzle-orm';
import { z } from 'zod';
import type { Library } from '../db/library';
import type { Engine } from '../runs/engine';
import type { Provider, ProviderRequest } from '../providers/subq';
import * as t from '../db/schema';
import { digest } from '../artifacts/files';
import type { Fragment } from '../artifacts/documents';
import type { ArticlePart, Location, RunId, RunSignal } from '../types';
import {
  serializeReplay,
  withSkips,
  type Replay,
  type ReplayCall,
  type ReplayCommit,
  type ReplayEvent,
  type ReplayPart,
  type ReplaySource,
  type ReplayView,
} from './format';

type Committed = Extract<RunSignal, { kind: 'committed' }>;

export class Recording {
  private readonly library: Library;
  private readonly runId: RunId;
  private readonly events: ReplayEvent[] = [];
  private readonly sources = new Map<string, string>();
  private readonly calls = new Set<string>();
  private readonly parts = new Map<string, string>();
  private readonly studies = new Set<string>();
  private readonly cited = new Map<string, Map<string, Location>>();
  private start?: number;
  private last = 0;
  constructor(library: Library, runId: RunId) {
    this.library = library;
    this.runId = runId;
  }
  get size() {
    return this.events.length;
  }
  signal(signal: RunSignal, now: number) {
    if (signal.kind !== 'committed' && signal.kind !== 'draft') return;
    this.start ??= now;
    const at = Math.max(this.last, now - this.start);
    this.last = at;
    if (signal.kind === 'committed')
      this.events.push({ at, commit: this.commit(signal) });
    else
      this.events.push({
        at,
        draft: {
          partId: signal.partId,
          generation: signal.generation,
          position: signal.position,
          markdown: signal.markdown,
        },
      });
  }
  private commit({ view: v, changed }: Committed): ReplayCommit {
    const out = new Set(changed);
    const commit: ReplayCommit = { view: replayView(v), changed: [] };
    const sources = this.library.candidates(this.runId).flatMap((c) => {
      const { cited: _, ...row } = c.public;
      const source: ReplaySource = {
        ...row,
        rank: c.rank,
        ...(c.url ? { url: c.url } : {}),
      };
      const json = JSON.stringify(source);
      if (this.sources.get(row.sourceId) === json) return [];
      this.sources.set(row.sourceId, json);
      return [source];
    });
    if (sources.length) {
      commit.sources = sources;
      out.add('sources');
    }
    const calls = this.finishedCalls(v.asOf);
    if (calls.length) {
      commit.calls = calls;
      out.add('usage');
    }
    const parts = this.changedParts(v);
    if (parts.length) {
      commit.parts = parts;
      out.add('article');
    }
    const studies = this.approvedStudies(v);
    if (studies) {
      commit.studies = studies;
      out.add('widgets');
    }
    commit.changed = [...out];
    return commit;
  }
  private finishedCalls(asOf: number): ReplayCall[] {
    return this.library.db
      .select()
      .from(t.calls)
      .where(and(eq(t.calls.runId, this.runId), ne(t.calls.status, 'started')))
      .orderBy(asc(t.calls.startedAt))
      .all()
      .filter((row) => {
        if (this.calls.has(row.id) || (row.endedAt ?? Infinity) > asOf)
          return false;
        this.calls.add(row.id);
        return true;
      })
      .map((row) => ({
        operation: row.operation,
        model: row.model,
        sourceCount: row.sourceCount,
        ms: Math.max(0, (row.endedAt ?? row.startedAt) - row.startedAt),
        status: row.status,
        input: row.input,
        cached: row.cached,
        output: row.output,
        reasoning: row.reasoning,
        estimatedNanoUsd: row.estimatedNanoUsd,
      }));
  }
  private stored(v: Committed['view'], partId: string) {
    const reader = v.reader!;
    const row = this.library.db
      .select()
      .from(t.parts)
      .where(
        and(
          eq(t.parts.articleId, reader.articleId),
          eq(t.parts.revision, reader.revision),
          eq(t.parts.partId, partId),
        ),
      )
      .get();
    return row && this.library.json<ArticlePart>(this.runId, row.artifactId);
  }
  private changedParts(v: Committed['view']): ReplayPart[] {
    if (!v.reader) return [];
    return v.reader.orderedPartIds.flatMap((partId) => {
      const stored = this.stored(v, partId);
      if (!stored) return [];
      const { articleId: _a, revision: _r, ordinal: _o, ...rest } = stored;
      const part: ReplayPart = {
        ...rest,
        blocks: rest.blocks.map(
          ({ imageAssetId: _i, imageAlt: _t, ...block }) => block,
        ),
      };
      for (const block of part.blocks)
        for (const c of block.citations) {
          const list = this.cited.get(c.sourceId) ?? new Map();
          list.set(digest(c.location), c.location);
          this.cited.set(c.sourceId, list);
        }
      const json = JSON.stringify(part);
      if (this.parts.get(partId) === json) return [];
      this.parts.set(partId, json);
      return [part];
    });
  }
  private approvedStudies(v: Committed['view']) {
    if (!v.reader) return;
    const approved = v.reader.orderedPartIds
      .flatMap((id) => this.stored(v, id)?.widgets ?? [])
      .filter((w) => w.state === 'approved' && !this.studies.has(w.widgetId));
    if (!approved.length) return;
    const studies: Record<string, unknown> = {};
    for (const { widgetId } of approved) {
      const row = this.library.db
        .select()
        .from(t.widgets)
        .where(
          and(
            eq(t.widgets.runId, this.runId),
            eq(t.widgets.widgetId, widgetId),
          ),
        )
        .get();
      if (!row?.resultId) continue;
      studies[widgetId] = this.library.json(this.runId, row.resultId);
      this.studies.add(widgetId);
    }
    return Object.keys(studies).length ? studies : undefined;
  }

  private passages() {
    const out: Record<string, Fragment[]> = {};
    for (const [sourceId, cited] of this.cited) {
      const source = this.library.source(this.runId, sourceId);
      if (!source.artifactId) continue;
      const file = this.library.artifact(source.artifactId, this.runId);
      const rows = this.library.db
        .select()
        .from(t.locations)
        .where(
          and(
            eq(t.locations.runId, this.runId),
            eq(t.locations.sourceId, sourceId),
            eq(t.locations.included, true),
          ),
        )
        .orderBy(asc(t.locations.ordinal))
        .all();
      const wanted = new Set<number>();
      for (const row of rows)
        if (cited.has(digest(row.location)))
          for (const n of [row.ordinal - 1, row.ordinal, row.ordinal + 1])
            wanted.add(n);
      out[sourceId] = rows
        .filter((row) => wanted.has(row.ordinal))
        .map((row) => ({
          locator: row.locator,
          location: row.location,
          text: this.library.files.range(file, row.start, row.end, row.digest),
          ...(row.appendix ? { appendix: true } : {}),
        }));
    }
    return out;
  }
  replay(): Replay {
    const work = this.library.work(this.runId);
    const files = this.library.db
      .select({ details: t.attachments.details })
      .from(t.attachments)
      .where(eq(t.attachments.turnId, work.view.turnId))
      .all()
      .map(({ details: { name, kind, bytes } }) => ({ name, kind, bytes }));
    return {
      version: 1,
      title: work.view.reader?.title || work.question.slice(0, 140),
      question: work.question,
      ...(files.length ? { files } : {}),
      passages: this.passages(),
      events: withSkips(this.events),
    };
  }
}

function replayView(v: Committed['view']): ReplayView {
  const {
    v: _v,
    runId: _r,
    sessionId: _s,
    turnId: _t,
    seq: _q,
    asOf,
    mode: _m,
    allowed: _a,
    review,
    ahead: _h,
    waitingForResponse: _f,
    reader,
    estimate: { asOf: _e, ...estimate },
    issue,
    ...rest
  } = v;
  return {
    ...rest,
    estimate,
    issue: issue && {
      ...issue,
      automatic: undefined,
      ...(issue.retryAt ? { retryAt: issue.retryAt - asOf } : {}),
    },
    review: review && {
      ...review,
      timer:
        review.timer.state === 'ticking'
          ? { state: 'ticking', deadlineAt: review.timer.deadlineAt - asOf }
          : review.timer,
    },
    reader: reader && (({ articleId: _id, ...r }) => r)(reader),
  };
}

export function finished(library: Library, signal: RunSignal) {
  if (signal.kind !== 'committed') return;
  const w = library.work(signal.view.runId);
  if (signal.view.seq !== w.view.seq) return;
  if (w.view.status === 'completed' && !w.postPending) return 'completed';
  if (w.view.status === 'cancelled') return 'cancelled';
}

export type RecordLevel = 'view' | 'full';
type Active = { recording: Recording; dir?: string; calls: number };

function slug(text: string) {
  return (
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48) || 'run'
  );
}
function stamp(now = new Date()) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}`;
}
function writeAtomic(path: string, data: string | Buffer) {
  writeFileSync(path + '.writing', data, { mode: 0o600 });
  renameSync(path + '.writing', path);
}

export class Recorder {
  private engine?: Engine;
  private readonly dir: string;
  private readonly level: RecordLevel;
  private readonly active = new Map<RunId, Active>();
  private readonly stop = new AbortController();
  constructor(dir: string, level: RecordLevel) {
    this.dir = dir;
    this.level = level;
  }
  attach(engine: Engine) {
    this.engine = engine;
    engine.library.subscribe((event) => {
      if ('reason' in event) return;
      const v = event.view;
      if (v.seq === 1 && v.mode === 'live' && !this.active.has(v.runId))
        this.observe(v.runId);
    });
  }
  private observe(runId: RunId) {
    const engine = this.engine!;
    const { library } = engine;
    const work = library.work(runId);
    const recording = new Recording(library, runId);
    const name = `savtill-${stamp()}-${slug(work.question)}`;
    const active: Active = { recording, calls: 0 };
    if (this.level === 'full') {
      active.dir = join(this.dir, name);
      mkdirSync(join(active.dir, 'calls'), { recursive: true, mode: 0o700 });
    }
    this.active.set(runId, active);
    const target = active.dir
      ? join(active.dir, 'replay.jsonc')
      : join(this.dir, name + '.jsonc');
    void (async () => {
      for await (const signal of engine.watch(runId, 0, this.stop.signal)) {
        recording.signal(signal, Date.now());
        const end = finished(library, signal);
        if (end === 'completed') {
          writeAtomic(target, serializeReplay(recording.replay()));
          break;
        }
        if (end) break;
      }
    })()
      .catch(() => {})
      .finally(() => this.active.delete(runId));
  }

  provider(inner: Provider): Provider {
    return {
      respond: async (req: ProviderRequest) => {
        const active = this.active.get(req.runId as RunId);
        if (!active?.dir) return inner.respond(req);
        const dir = join(active.dir, 'calls');
        const name = `${String(++active.calls).padStart(3, '0')}-${slug(req.key ?? 'call')}`;
        const started = Date.now();
        writeAtomic(
          join(dir, name + '.request.json.gz'),
          gzipSync(
            JSON.stringify({
              key: req.key,
              instructions: req.instructions,
              content: req.content,
              corpusLength: req.corpusLength,
              effort: req.effort,
              maxOutputTokens: req.maxOutputTokens,
              web: req.web,
              images: req.images?.length ?? 0,
              schema: req.schema && z.toJSONSchema(req.schema, { io: 'input' }),
            }),
          ),
        );
        const stream = join(dir, name + '.stream.jsonl');
        const result = await inner.respond({
          ...req,
          delta: (text) => {
            appendFileSync(
              stream,
              JSON.stringify({ ms: Date.now() - started, text }) + '\n',
            );
            req.delta?.(text);
          },
        });
        const { error, ...rest } = result;
        writeAtomic(
          join(dir, name + '.response.json'),
          JSON.stringify(
            {
              ...rest,
              ms: Date.now() - started,
              error: error && { code: error.issue.code },
            },
            null,
            2,
          ),
        );
        return result;
      },
    };
  }
  close() {
    this.stop.abort();
  }
}
