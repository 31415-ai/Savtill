import { z } from 'zod';
import { extension } from './artifacts/formats';
import * as input from './inputs';
import { maxFiles } from './limits';
import type { Engine } from './runs/engine';
import type { StorageOptions } from './db/library';
import type { LocalMedia } from './media/process';
import type { StudyInspection, StudyProposal } from '../widget/spec';
import { Conflict, Problem, outOfSpace } from './runs/state';
import { checkFile } from './media/download';

function endpoint<T, R>(schema: z.ZodType<T>, fn: (data: T) => R) {
  return (raw: T) => fn(schema.parse(raw));
}

export function endpoints(engine: Engine) {
  return {
    busy: () => engine.busy(),
    demos: () => engine.demos(),
    create: endpoint(input.start, (i) => engine.create(i)),
    snapshot: endpoint(input.runRef, (i) => engine.snapshot(i.runId)),
    sources: endpoint(input.sourceQuery, (i) => engine.sources(i)),
    hold: endpoint(input.reviewChange, (i) => engine.review('hold', i)),
    resumeReview: endpoint(input.reviewChange, (i) =>
      engine.review('resume', i),
    ),
    select: endpoint(input.editSelection, (i) => engine.select(i)),
    confirm: endpoint(input.confirm, (i) => engine.confirm(i)),
    pause: endpoint(input.change, (i) => engine.control('pause', i)),
    resume: endpoint(input.change, (i) => engine.control('resume', i)),
    cancel: endpoint(input.change, (i) => engine.control('cancel', i)),
    read: endpoint(input.partRef, (i) => engine.read(i)),
    evidence: endpoint(input.citationRef, (i) => engine.evidence(i)),
    exportPage: endpoint(input.articleRef, (i) => engine.exportPage(i)),
    savePosition: endpoint(input.position, (i) => engine.savePosition(i)),
    list: endpoint(input.sessionsQuery, (i) => engine.list(i)),
    open: endpoint(input.sessionRef, (i) => engine.open(i.sessionId)),
    rename: endpoint(input.rename, (i) => engine.rename(i)),
    remove: endpoint(input.remove, (i) => engine.remove(i)),
    regenerate: endpoint(input.change, (i) => engine.regenerate(i)),
    usage: endpoint(input.runRef, (i) => engine.usage(i.runId)),
    refine: endpoint(input.refine, (i) => engine.refine(i)),
    retry: endpoint(input.retry, (i) => engine.retry(i)),
    resolve: endpoint(input.resolveTask, (i) => engine.resolveTask(i)),
    plan: endpoint(input.planRequest, (i) => engine.tools.plan(i)),
    manage: endpoint(input.toolCommand, (i) => engine.tools.manage(i)),
    status: () => engine.tools.status(),
    stage: endpoint(
      z.array(z.string().min(1).max(8192)).max(maxFiles),
      (paths) => engine.attachments.stage(paths),
    ),
    fileStatus: endpoint(input.files, (i) =>
      engine.attachments.status(i.fileIds),
    ),
    release: endpoint(input.files, (i) =>
      engine.attachments.release(i.fileIds),
    ),
    widget: endpoint(input.widget, (i) => engine.articles.widget(i)),
    image: endpoint(z.string().regex(/^[a-f0-9]{64}$/), (id) =>
      engine.articles.image(id),
    ),
    exportArticle: endpoint(input.exportArticle, (i) =>
      engine.articles.exportArticle(i),
    ),
    openSource: endpoint(input.openSource, async (i) => {
      const result = engine.articles.openSource(i);
      if (result.fileId) {
        const row = engine.attachments.row(result.fileId);
        const path = engine.library.files.attachment(result.fileId);
        if (extension(path) !== extension(row.details.name))
          throw new Error('NO_ORIGINAL');
        await checkFile(
          path,
          { bytes: row.details.bytes, sha256: row.digest },
          AbortSignal.timeout(60_000),
        );
        return { path } as const;
      }
      return { url: result.url } as const;
    }),
  };
}

export function streams(engine: Engine, signal: AbortSignal) {
  return {
    runs: endpoint(input.runWatch, (i) =>
      engine.watch(i.runId, i.afterSeq, signal),
    ),
    tools: endpoint(input.watchInput, (i) =>
      engine.tools.watch(i.afterSeq, signal),
    ),
    sessions: () => engine.watchSessions(signal),
  };
}

export function errorCode(error: unknown) {
  if (error instanceof Conflict && /^[A-Z0-9_]{1,64}$/.test(error.message))
    return error.message;
  if (error instanceof Problem) return error.issue.code;
  if (error instanceof z.ZodError) return 'INVALID_REQUEST';
  if (outOfSpace(error)) return 'DISK_FULL';
  return 'INTERNAL';
}
export type Endpoints = ReturnType<typeof endpoints>;
export type Streams = ReturnType<typeof streams>;
export type EventOf<K extends keyof Streams> =
  ReturnType<Streams[K]> extends AsyncIterable<infer T> ? T : never;
export type Bootstrap = StorageOptions & {
  overrides: LocalMedia;
  record?: { level: 'view' | 'full'; dir: string };
};
export type ParentMessage =
  | { kind: 'init'; version: 1; config: Bootstrap }
  | { kind: 'request'; id: number; method: keyof Endpoints; value?: unknown }
  | { kind: 'subscribe'; id: number; stream: keyof Streams; value?: unknown }
  | { kind: 'pull' | 'close'; id: number }
  | { kind: 'key'; id: number; key?: string }
  | { kind: 'inspected'; id: number; result: StudyInspection }
  | { kind: 'image-port'; id: number }
  | { kind: 'shutdown' };
export type WorkerMessage =
  | { kind: 'ready'; version: 1 }
  | { kind: 'unavailable'; code: string }
  | { kind: 'result'; id: number; value?: unknown }
  | { kind: 'event'; id: number; done?: boolean; value?: unknown }
  | { kind: 'error'; id: number; code: string }
  | { kind: 'need-image-port'; id: number }
  | { kind: 'need-key'; id: number }
  | { kind: 'inspect'; id: number; spec: StudyProposal }
  | { kind: 'stopped' };
