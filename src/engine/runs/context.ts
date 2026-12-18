import type { Library } from '../db/library';
import type { Articles } from '../artifacts/articles';
import type { Attachments } from '../artifacts/attachments';
import type { EngineBackend } from '../backend';
import type { Issue, RunId } from '../types';
import {
  type Changed,
  type Work,
  type Draft,
  type Progress,
  type IndependentTopic,
  progress,
} from './state';

export class Halt extends Error {}
export class EngineShutdown extends Error {}
export type Environment = {
  library: Library;
  articles: Articles;
  attachments: Attachments;
  tools: EngineBackend['tools'];
};
export interface ResearchProgram {
  execute(ctx: RunContext): Promise<void>;
}
export type ContextHooks = {
  draft: (event: Draft | undefined) => void;
  review: (held: boolean) => void;
  route: (
    question: string,
    other: IndependentTopic[],
    newSession: boolean,
  ) => void;
};

export class RunContext {
  readonly runId: RunId;
  readonly signal: AbortSignal;
  readonly cancelSignal: AbortSignal;
  readonly library: Library;
  readonly articles: Articles;
  readonly attachments: Attachments;
  private readonly hooks: ContextHooks;
  constructor(
    runId: RunId,
    cancelSignal: AbortSignal,
    pauseSignal: AbortSignal,
    env: Environment,
    hooks: ContextHooks,
  ) {
    this.runId = runId;
    this.cancelSignal = cancelSignal;
    this.signal = AbortSignal.any([cancelSignal, pauseSignal]);
    this.library = env.library;
    this.articles = env.articles;
    this.attachments = env.attachments;
    this.hooks = hooks;
  }
  work() {
    this.cancelSignal.throwIfAborted();
    return this.library.work(this.runId);
  }
  check() {
    const work = this.work();
    const { status } = work.view;
    if (status === 'pausing' && work.phase === 'compose')
      this.finishPause(work);
    if (status !== 'running' && !(status === 'completed' && work.postPending))
      throw new Halt();
    return work;
  }
  finishPause(work = this.work()) {
    if (work.view.status !== 'pausing') return;
    work.view.status = 'paused';
    this.library.commit(work, ['sessions']);
  }
  edit(fn: (work: Work) => void, changed: Changed = []) {
    this.check();
    return this.library.edit(this.runId, fn, changed);
  }
  progress(p: Progress, history?: number) {
    this.edit((w) => progress(w, p, history));
  }
  draft(text: string, generation: number, position: number) {
    const { view } = this.check();
    if (!view.reader?.draftPartId) return;
    this.hooks.draft({
      kind: 'draft',
      runId: this.runId,
      baseSeq: view.seq,
      partId: view.reader.draftPartId,
      generation,
      position,
      markdown: text,
    });
  }
  clearDraft() {
    this.hooks.draft(undefined);
  }
  review(held = false): never {
    this.check();
    this.hooks.review(held);
    throw new Halt();
  }
  route(question: string, other: IndependentTopic[], newSession: boolean) {
    this.check();
    this.hooks.route(question, other, newSession);
  }
  wait(issue: Issue, fn?: (work: Work) => void): never {
    this.edit(
      (w) => {
        w.view.status = 'needs_input';
        w.view.issue = {
          ...issue,
          taskId: issue.taskId ?? w.view.primary.taskId,
        };
        fn?.(w);
      },
      ['sessions', 'sources'],
    );
    throw new Halt();
  }
}
