import { extractorUpdated } from '../media';
import { and, or, eq, inArray, desc, sql } from 'drizzle-orm';
import type { EngineBackend } from '../backend';
import type { SessionEvent } from '../desktop';
import type {
  Confirm,
  EditSelection,
  RunId,
  RunSignal,
  Start,
  Control,
  ReviewControl,
  PartRef,
  Position,
  ArticleRef,
  CitationRef,
  SessionsQuery,
  SourceQuery,
  Issue,
  Created,
} from '../types';
import type {
  Refine,
  RemoveSession,
  RenameSession,
  Retry,
  ResolveTask,
} from '../inputs';
import { type Capability, type ToolsView } from '../media';
import type { Library } from '../db/library';
import * as t from '../db/schema';
import { Articles } from '../artifacts/articles';
import { Attachments } from '../artifacts/attachments';
import { ReplayProgram } from '../replay/player';
import { usage } from './usage';
import { Updates } from './updates';
import { Reviews } from './review';
import {
  EngineShutdown,
  Halt,
  RunContext,
  type ResearchProgram,
} from './context';
import {
  createWork,
  estimate,
  found,
  problem,
  outOfSpace,
  requireState,
  skippableMedia,
  terminal,
  uuid,
  type Work,
  type Draft,
  type IndependentTopic,
} from './state';

type ToolsBackend = EngineBackend['tools'];
export interface MediaService extends ToolsBackend {
  status(): ToolsView;
  subscribe(listener: (view: ToolsView) => void): () => void;
  dispose(): void;
  settled?(): Promise<void>;
}
type Active = {
  controller: AbortController;
  pause: AbortController;
  sessionId: string;
  finished: Promise<void>;
};
const uncertain = (taskId: string): Issue => ({
  code: 'CALL_UNCERTAIN',
  retryable: true,
  taskId,
  safeMessage:
    'One or more requests may have reached SubQ. Retrying could use additional tokens.',
});

export class Engine implements EngineBackend {
  readonly library: Library;
  readonly articles: Articles;
  readonly attachments: Attachments;
  readonly tools: MediaService;
  private readonly program: ResearchProgram;
  private readonly replay: ReplayProgram;
  private readonly reviews: Reviews;
  private readonly jobs = new Map<RunId, Active>();
  private readonly auto = new Map<RunId, ReturnType<typeof setTimeout>>();
  private readonly feeds = new Map<RunId, Updates>();
  private readonly drafts = new Map<RunId, Draft>();
  private readonly sessionFeed = new Updates();
  private readonly sessionEvents: Array<{ seq: number; event: SessionEvent }> =
    [];
  private readonly detach: Array<() => void> = [];
  private closed = false;
  private sessionSeq = 0;
  private drainQueued = false;
  private heartbeat?: ReturnType<typeof setInterval>;

  constructor(
    library: Library,
    tools: MediaService,
    program: ResearchProgram,
    replay = new ReplayProgram(),
  ) {
    this.library = library;
    this.replay = replay;
    this.articles = new Articles(library);
    this.attachments = new Attachments(library);
    this.reviews = new Reviews(library, this.attachments, () => tools.status());
    this.tools = tools;
    this.program = program;
    this.recover();
    this.detach.push(
      library.subscribe((event) => {
        if (this.closed) return;
        if ('reason' in event) {
          this.sessionEvents.push({ event, seq: ++this.sessionSeq });
          if (this.sessionEvents.length > 128) this.sessionEvents.shift();
          this.sessionFeed.notify();
          return;
        }
        const v = event.view,
          id = v.runId;
        const draft = this.drafts.get(id);
        if (draft && draft.partId === v.reader?.draftPartId)
          draft.baseSeq = v.seq;
        else this.drafts.delete(id);
        this.feeds.get(id)?.notify();
        if (v.review) this.reviews.sync(id);
        else this.reviews.clear(id);
        this.syncAuto(id, v.issue);
        if (v.status === 'queued') this.schedule();
      }),
    );
    let last = tools.status();
    this.detach.push(
      tools.subscribe((view) => {
        if (this.closed) return;
        if (
          view.job?.state === last.job?.state &&
          view.installed['yt-dlp'] === last.installed['yt-dlp'] &&
          (Object.keys(view.capabilities) as Capability[]).every(
            (c) => view.capabilities[c].ready === last.capabilities[c].ready,
          )
        )
          return;
        last = view;
        this.resumeTools(view);
      }),
    );
    this.resumeTools(last);
    this.heartbeat = setInterval(() => {
      for (const id of this.jobs.keys()) this.feeds.get(id)?.notify();
    }, 3000);
    this.heartbeat.unref();
  }

  private recover() {
    const { db } = this.library;
    this.library.transaction(() => {
      db.update(t.calls)
        .set({ status: 'unknown', endedAt: Date.now() })
        .where(eq(t.calls.status, 'started'))
        .run();
      db.update(t.tasks)
        .set({ state: 'unknown' })
        .where(eq(t.tasks.state, 'working'))
        .run();
      const rows = db
        .select()
        .from(t.runs)
        .where(
          or(
            inArray(t.runs.status, [
              'running',
              'pausing',
              'queued',
              'review',
              'cancelling',
              'needs_input',
            ]),
            and(
              inArray(t.runs.status, ['paused', 'failed', 'interrupted']),
              inArray(
                t.runs.id,
                db
                  .select({ id: t.tasks.runId })
                  .from(t.tasks)
                  .where(eq(t.tasks.state, 'unknown')),
              ),
            ),
            and(
              eq(t.runs.status, 'completed'),
              sql`json_extract(${t.runs.state},'$.postPending') = 1`,
            ),
          ),
        )
        .all();
      for (const { state: w } of rows) {
        const v = w.view;
        if (w.replay && v.status !== 'cancelling') {
          if (v.status !== 'completed') v.status = 'queued';
          if (v.reader) delete v.reader.draftPartId;
          this.library.commit(w, ['sessions']);
          continue;
        }
        const unconfirmed = this.library.hasUnconfirmedRequest(v.runId);
        if (unconfirmed && v.issue?.code === 'CALL_UNCERTAIN' && !w.postPending)
          continue;
        if (!unconfirmed && v.status === 'review' && v.review) {
          const prior = w.need;
          this.reviews.checkTools(w);
          if (v.review.timer.state === 'held' && prior === w.need) continue;
          this.reviews.hold(w);
        } else if (!unconfirmed && v.status === 'needs_input') {
          const auto = v.issue?.automatic;
          if (auto?.timer.state !== 'ticking') continue;
          auto.timer = {
            state: 'held',
            remainingMs: Math.max(0, auto.timer.deadlineAt - Date.now()),
          };
        } else if (v.status === 'cancelling') {
          v.status = 'cancelled';
          v.review = null;
          v.issue = null;
        } else {
          if (unconfirmed) {
            v.review = null;
            delete w.need;
            delete w.blockedExtractor;
          }
          if (v.status === 'completed') {
            w.postPending = false;
            v.secondary = [];
            v.issue = unconfirmed
              ? uncertain('post')
              : {
                  code: 'INCOMPLETE',
                  retryable: true,
                  taskId: 'post',
                  safeMessage:
                    'The article is ready. Additional checks were interrupted.',
                };
          } else {
            v.status = 'interrupted';
            v.issue = unconfirmed
              ? uncertain(v.primary.taskId)
              : {
                  code: 'INCOMPLETE',
                  taskId: v.primary.taskId,
                  retryable: true,
                  safeMessage:
                    'This research was interrupted. Resume from the last saved step.',
                };
          }
        }
        if (v.reader) delete v.reader.draftPartId;
        v.estimate.asOf = Date.now();
        w.operationAt = Date.now();
        this.library.commit(w, ['sessions', 'usage']);
      }
    });
  }

  create(input: Start) {
    requireState(!this.closed, 'ENGINE_CLOSED');
    return this.library.command('runs.create', input, () => this.start(input));
  }
  demos() {
    return this.replay.list();
  }
  private playingDemo(demoId: string): Created | undefined {
    const saved = this.library.db
      .select({ state: t.runs.state })
      .from(t.sessions)
      .innerJoin(t.runs, eq(t.runs.id, t.sessions.latestRunId))
      .where(eq(t.sessions.mode, 'demo'))
      .orderBy(desc(t.sessions.updatedAt))
      .all()
      .map((row) => row.state)
      .find(
        (w) =>
          w.replay?.demoId === demoId &&
          !terminal(w.view.status) &&
          w.view.status !== 'failed',
      );
    if (!saved) return;
    const { sessionId, turnId, runId, seq } = saved.view;
    return { sessionId, turnId, runId, seq };
  }
  private start(
    request: Start,
    regenerate?: Work,
    topic?: IndependentTopic,
  ): Created {
    const { db } = this.library;
    const now = Date.now();
    const isDemo = request.mode === 'demo';
    const demoId = isDemo
      ? (request.demoId ?? this.demos()[0]?.demoId)
      : undefined;
    if (isDemo) {
      requireState(
        !!demoId &&
          this.demos().some((d) => d.demoId === demoId) &&
          !request.fileIds.length &&
          !request.selection,
        'DEMO_NOT_FOUND',
      );
      if (!request.sessionId && !regenerate) {
        const existing = this.playingDemo(demoId!);
        if (existing) return existing;
      }
    } else requireState(!request.demoId, 'INVALID_REQUEST');
    let session = request.sessionId
      ? this.library.open(request.sessionId)
      : undefined;
    if (request.selection) {
      requireState(session, 'SESSION_REQUIRED');
      this.articles.assertSelection(session.sessionId, request.selection);
    }
    if (session && session.mode === 'demo' && !isDemo && !regenerate)
      session = undefined;
    requireState(!session || session.mode === request.mode, 'SESSION_MISMATCH');
    const sessionId = session?.sessionId ?? uuid('session');
    const turnId = regenerate?.view.turnId ?? uuid('turn');
    const title = demoId
      ? this.replay.load(demoId).title
      : (
          request.text.trim() ||
          this.attachments.row(request.fileIds[0]).details.name
        ).slice(0, 140);
    if (!session)
      db.insert(t.sessions)
        .values({
          id: sessionId,
          title,
          mode: request.mode,
          createdAt: now,
          updatedAt: now,
        })
        .run();
    const parent = regenerate
      ? regenerate.parentRunId
      : session?.turns
          .flatMap((x) => x.runIds)
          .reverse()
          .find((id) => {
            const w = this.library.work(id);
            return !!w.view.reader?.final && w.view.intent !== 'chat';
          });
    if (!regenerate) {
      const ordinal = db
        .select({ n: sql<number>`coalesce(max(${t.turns.ordinal}),0) + 1` })
        .from(t.turns)
        .where(eq(t.turns.sessionId, sessionId))
        .get()!.n;
      db.insert(t.turns)
        .values({
          id: turnId,
          sessionId,
          ordinal,
          prompt: demoId ? this.replay.load(demoId).question : request.text,
          selection: request.selection,
          createdAt: now,
        })
        .run();
    }
    this.attachments.claim(request.fileIds, turnId);
    const work = createWork(request, sessionId, turnId, parent);
    if (demoId) {
      const replay = this.replay.load(demoId);
      work.replay = { demoId, next: 0 };
      work.view.demoId = demoId;
      work.question = replay.question;
      for (const file of replay.files ?? []) {
        const fileId = uuid('file');
        db.insert(t.attachments)
          .values({
            id: fileId,
            turnId,
            details: { ...file, fileId, state: 'ready' },
            digest: '',
            createdAt: now,
          })
          .run();
      }
    }
    if (regenerate) {
      work.singleTopic = regenerate.singleTopic;
      work.instructions = regenerate.instructions;
      work.question = regenerate.question;
      work.onlyProvided = regenerate.onlyProvided;
    }
    if (topic) {
      work.singleTopic = true;
      work.view.intent = topic.action;
      work.phase = topic.action === 'chat' ? 'compose' : 'discover';
      work.missing = topic.missing;
    }
    const { runId, status, stage } = work.view;
    const attempt = regenerate
      ? found(session?.turns.find((x) => x.turnId === turnId)).runIds.length + 1
      : 1;
    db.insert(t.runs)
      .values({
        id: runId,
        turnId,
        attempt,
        status,
        stage,
        seq: 0,
        state: work,
        startedAt: now,
      })
      .run();
    db.update(t.sessions)
      .set({ latestRunId: runId, status, updatedAt: now })
      .where(eq(t.sessions.id, sessionId))
      .run();
    return {
      ...this.library.commit(work, ['sessions']),
      sessionId,
      turnId,
    };
  }
  regenerate(input: Control) {
    return this.library.command('runs.regenerate', input, () => {
      const w = this.library.work(input.runId);
      requireState(
        terminal(w.view.status) || w.view.status === 'failed',
        'RUN_ACTIVE',
      );
      return this.start(
        {
          ...w.request,
          sessionId: w.view.sessionId,
          commandId: input.commandId,
        },
        w,
      );
    });
  }

  private route(
    runId: RunId,
    question: string,
    other: IndependentTopic[],
    newSession: boolean,
  ) {
    const { db } = this.library;
    this.library.edit(
      runId,
      (w) => {
        const v = w.view;
        w.question = question;
        if (w.parentRunId && newSession && !w.request.selection) {
          const previous = v.sessionId;
          const sessionId = uuid('session');
          const now = Date.now();
          db.insert(t.sessions)
            .values({
              id: sessionId,
              mode: 'live',
              title: question.slice(0, 140),
              createdAt: now,
              updatedAt: now,
              latestRunId: runId,
              status: v.status,
            })
            .run();
          db.update(t.turns)
            .set({ sessionId, ordinal: 1 })
            .where(eq(t.turns.id, v.turnId))
            .run();
          const latest = db
            .select({ id: t.runs.id, status: t.runs.status })
            .from(t.runs)
            .innerJoin(t.turns, eq(t.runs.turnId, t.turns.id))
            .where(eq(t.turns.sessionId, previous))
            .orderBy(desc(t.runs.startedAt))
            .get();
          db.update(t.sessions)
            .set({
              latestRunId: latest?.id ?? null,
              status: latest?.status ?? null,
            })
            .where(
              and(
                eq(t.sessions.id, previous),
                eq(t.sessions.latestRunId, runId),
              ),
            )
            .run();
          v.sessionId = sessionId;
          delete w.request.sessionId;
          delete w.parentRunId;
          this.library.sessionEvent({ sessionId: previous, reason: 'changed' });
          const job = this.jobs.get(runId);
          if (job) job.sessionId = sessionId;
        }
        if (other.length) {
          w.singleTopic = true;
          if (!w.parentRunId && !w.request.sessionId)
            db.update(t.sessions)
              .set({ title: question.slice(0, 140) })
              .where(
                and(
                  eq(t.sessions.id, v.sessionId),
                  eq(t.sessions.title, w.request.text.trim().slice(0, 140)),
                ),
              )
              .run();
        }
        for (const topic of other) {
          this.start(
            {
              text: topic.question,
              commandId: uuid('split'),
              mode: 'live',
              fileIds: [],
              includeVideo: w.request.includeVideo,
            },
            undefined,
            topic,
          );
        }
      },
      ['sessions'],
    );
  }

  snapshot(id: RunId) {
    return this.library.snapshot(id);
  }
  sources(input: SourceQuery) {
    this.library.work(input.runId);
    return this.library.sources(input);
  }
  read(input: PartRef) {
    return this.articles.read(input);
  }
  evidence(input: CitationRef) {
    return this.articles.evidence(input);
  }
  exportPage(input: ArticleRef) {
    return this.articles.exportPage(input);
  }
  savePosition(input: Position) {
    return this.articles.savePosition(input);
  }
  open(sessionId: string) {
    return this.library.open(sessionId);
  }
  list(input: SessionsQuery) {
    return this.library.list(input);
  }
  usage(runId: RunId) {
    return usage(this.library, runId);
  }
  review(action: 'hold' | 'resume', input: ReviewControl) {
    return this.reviews.control(action, input);
  }
  select(input: EditSelection) {
    return this.reviews.select(input);
  }
  confirm(input: Confirm) {
    return this.reviews.confirm(input);
  }
  refine(input: Refine) {
    return this.reviews.refine(input);
  }

  async *watch(id: RunId, afterSeq: number, signal?: AbortSignal) {
    this.library.work(id);
    const feed = this.feeds.get(id) ?? new Updates();
    this.feeds.set(id, feed);
    let cursor = afterSeq;
    let lastDraft = '',
      lastEstimate = Date.now();
    try {
      yield* feed.watch<RunSignal>(() => {
        const work = this.library.work(id);
        const { seq, status } = work.view;
        const queue: RunSignal[] = [];
        if (cursor > seq || seq - cursor > 128) {
          cursor = seq;
          return [{ kind: 'resync', runId: id }];
        }
        if (cursor < seq) {
          for (const event of this.library.replaySince(id, cursor)) {
            if (!event || event.view.seq !== cursor + 1) {
              cursor = seq;
              return [{ kind: 'resync', runId: id }];
            }
            cursor = event.view.seq;
            queue.push(event);
          }
        }
        const draft = this.drafts.get(id);
        if (draft) {
          const version = [
            draft.baseSeq,
            draft.generation,
            draft.position,
          ].join('-');
          if (lastDraft !== version) {
            queue.push({ ...draft });
            lastDraft = version;
          }
        }
        if (
          !queue.length &&
          status === 'running' &&
          Date.now() - lastEstimate >= 2000
        ) {
          lastEstimate = Date.now();
          queue.push({
            kind: 'estimate',
            runId: id,
            baseSeq: seq,
            estimate: estimate(work),
          });
        }
        return queue;
      }, signal);
    } finally {
      if (!feed.observed && this.feeds.get(id) === feed) this.feeds.delete(id);
    }
  }
  watchSessions(signal?: AbortSignal) {
    let cursor = this.sessionSeq;
    return this.sessionFeed.watch(() => {
      const next = this.sessionEvents.filter((e) => e.seq > cursor);
      cursor = this.sessionSeq;
      return next.map((x) => x.event);
    }, signal);
  }

  rename(input: RenameSession) {
    return this.library.command('sessions.rename', input, () => {
      const result = this.library.db
        .update(t.sessions)
        .set({ title: input.title, customTitle: true, updatedAt: Date.now() })
        .where(eq(t.sessions.id, input.sessionId))
        .run();
      requireState(result.changes === 1, 'NOT_FOUND');
      this.library.sessionEvent({
        sessionId: input.sessionId,
        reason: 'changed',
      });
      return { ok: true as const };
    });
  }
  remove(input: RemoveSession) {
    return this.library.command('sessions.remove', input, () => {
      const { sessionId } = input;
      const session = this.open(sessionId);
      const ids = session.turns.flatMap((turn) => turn.runIds);
      const files = session.turns.flatMap((turn) => turn.files);
      for (const id of ids) {
        const w = this.library.work(id);
        requireState(
          input.stopActive || (terminal(w.view.status) && !w.postPending),
          'STOP_REQUIRED',
        );
      }
      const { db } = this.library;
      for (const id of ids)
        db.insert(t.cleanup).values({ kind: 'run', id }).run();
      for (const file of files)
        db.insert(t.cleanup).values({ kind: 'file', id: file.fileId }).run();
      db.delete(t.sessions).where(eq(t.sessions.id, sessionId)).run();
      this.library.after(() => {
        for (const id of ids) {
          this.jobs.get(id)?.controller.abort();
          this.reviews.clear(id);
          this.clearAuto(id);
          this.feeds.get(id)?.close();
          this.feeds.delete(id);
          this.drafts.delete(id);
        }
        this.library.clean();
      });
      this.library.sessionEvent({ sessionId, reason: 'deleted' });
      return { ok: true as const };
    });
  }
  control(action: 'pause' | 'resume' | 'cancel', input: Control) {
    const id = input.runId;
    return this.library.command('runs.' + action, input, () =>
      this.library.edit(
        id,
        (w) => {
          const v = w.view;
          requireState(v.allowed.includes(action), 'ACTION_NOT_ALLOWED');
          if (action === 'pause') {
            const job = v.status === 'running' ? this.jobs.get(id) : undefined;
            v.status = job ? 'pausing' : 'paused';
            if (v.issue?.code === 'RATE_LIMIT') v.issue = null;
            if (job) {
              if (this.hasStartedCall(id)) v.waitingForResponse = true;
              this.library.after(() => job.pause.abort(new Halt()));
            }
          } else if (action === 'resume') {
            v.status = 'queued';
            v.issue = null;
            w.operationAt = Date.now();
          } else if (v.status === 'completed') {
            const sent = this.hasStartedCall(id);
            v.secondary = [];
            w.postPending = false;
            v.issue = sent
              ? uncertain('post')
              : {
                  code: 'INCOMPLETE',
                  retryable: true,
                  taskId: 'post',
                  safeMessage:
                    'The article is ready. Additional checks were stopped.',
                };
            this.library.after(() => this.jobs.get(id)?.controller.abort());
          } else {
            v.status = 'cancelled';
            v.review = null;
            v.issue = null;
            v.secondary = [];
            w.postPending = false;
            if (v.reader) delete v.reader.draftPartId;
            this.library.after(() => this.jobs.get(id)?.controller.abort());
          }
        },
        ['sessions'],
      ),
    );
  }
  private hasStartedCall(id: RunId) {
    return !!this.library.db
      .select({ id: t.calls.id })
      .from(t.calls)
      .where(and(eq(t.calls.runId, id), eq(t.calls.status, 'started')))
      .get();
  }
  retry(input: Retry) {
    return this.library.command('tasks.retry', input, () =>
      this.library.edit(
        input.runId,
        (w) => {
          const v = w.view;
          requireState(
            v.issue?.taskId === input.taskId && v.issue.retryable,
            'TASK_STALE',
          );
          requireState(
            v.issue.code !== 'CALL_UNCERTAIN' || input.acceptUncertain,
            'CONFIRM_UNCERTAIN',
          );
          if (v.issue.code === 'CALL_UNCERTAIN')
            this.library.authorizeRetry(input.runId);
          if (v.status === 'completed') {
            requireState(input.taskId === 'post', 'TASK_STALE');
            w.postPending = true;
            w.phase = 'post';
            this.library.after(() => this.schedule());
          } else {
            requireState(v.allowed.includes('retry'), 'ACTION_NOT_ALLOWED');
            v.status = 'queued';
          }
          v.issue = null;
          delete w.need;
          delete w.blockedExtractor;
          w.operationAt = Date.now();
        },
        ['sessions'],
      ),
    );
  }
  resolveTask(input: ResolveTask) {
    const { taskId, runId, action } = input;
    if (action === 'cancel') return this.control('cancel', input);
    return this.library.command('tasks.resolve', input, () =>
      this.library.edit(
        runId,
        (w) => {
          const v = w.view;
          requireState(
            v.issue?.taskId === taskId && v.allowed.includes(action),
            'TASK_STALE',
          );
          if (
            action === 'hold_auto_action' ||
            action === 'resume_auto_action'
          ) {
            const auto = found(v.issue.automatic);
            auto.timer =
              auto.timer.state === 'ticking'
                ? {
                    state: 'held',
                    remainingMs: Math.max(
                      0,
                      auto.timer.deadlineAt - Date.now(),
                    ),
                  }
                : {
                    state: 'ticking',
                    deadlineAt: Date.now() + auto.timer.remainingMs,
                  };
            return;
          }
          if (action === 'update_tool') {
            requireState(
              extractorUpdated(v.issue.extractorVersion, this.tools.status()),
              'TASK_STALE',
            );
            v.status = 'queued';
            v.issue = null;
            delete w.need;
            delete w.blockedExtractor;
            w.operationAt = Date.now();
            return;
          }
          const selected = this.library.candidates(runId, true);
          const skip = selected.filter((c) =>
            action === 'skip_one'
              ? c.public.sourceId === v.issue?.sourceId
              : skippableMedia(c),
          );
          requireState(
            skip.length > 0 && skip.length < selected.length,
            'NO_SOURCES',
          );
          for (const c of skip) {
            c.skip = true;
            c.public.selected = false;
            c.public.status = 'excluded';
            c.public.why = 'Skipped after a reading error.';
            this.library.saveCandidate(runId, c);
          }
          this.library.counts(w);
          v.issue = null;
          delete w.need;
          delete w.blockedExtractor;
          v.status = 'queued';
        },
        ['sessions', 'sources'],
      ),
    );
  }
  private clearAuto(runId: RunId) {
    clearTimeout(this.auto.get(runId));
    this.auto.delete(runId);
  }
  private syncAuto(runId: RunId, issue: Issue | null) {
    this.clearAuto(runId);
    const action = issue?.automatic,
      taskId = issue?.taskId;
    if (!taskId || !action || action.timer.state === 'held') return;
    const delay = Math.max(0, action.timer.deadlineAt - Date.now());
    this.auto.set(
      runId,
      setTimeout(() => {
        const input = { commandId: uuid('auto'), taskId, runId };
        if (action.action === 'retry') this.retry(input);
        else this.resolveTask({ ...input, action: action.action });
      }, delay),
    );
  }
  private resumeTools(view: ToolsView) {
    const waiting = this.library.db
      .select()
      .from(t.runs)
      .where(inArray(t.runs.status, ['review', 'needs_input']))
      .all();
    for (const { state: w } of waiting) {
      if (
        w.view.issue?.code !== 'TOOL_REQUIRED' ||
        !w.need ||
        !view.capabilities[w.need].ready
      )
        continue;
      if (w.view.status === 'review') {
        this.reviews.checkTools(w);
        this.library.commit(w, ['sessions']);
        continue;
      }
      if (w.blockedExtractor && w.blockedExtractor === view.installed['yt-dlp'])
        continue;
      w.view.status = 'queued';
      w.view.issue = null;
      delete w.need;
      delete w.blockedExtractor;
      this.library.commit(w, ['sessions']);
    }
  }
  private schedule() {
    if (this.closed || this.drainQueued) return;
    this.drainQueued = true;
    queueMicrotask(() => {
      this.drainQueued = false;
      if (this.closed) return;
      const rows = this.library.db
        .select()
        .from(t.runs)
        .where(
          or(
            eq(t.runs.status, 'queued'),
            and(
              eq(t.runs.status, 'completed'),
              sql`json_extract(${t.runs.state},'$.postPending') = 1`,
            ),
          ),
        )
        .orderBy(t.runs.startedAt)
        .all();
      const active = new Set([...this.jobs.values()].map((x) => x.sessionId));
      let ahead = active.size;
      for (const { id, state: w } of rows) {
        const { sessionId } = w.view;
        if (this.jobs.has(id)) continue;
        if (active.has(sessionId) || active.size >= 2) {
          if (w.view.status === 'queued' && w.view.ahead !== ahead) {
            w.view.ahead = ahead;
            this.library.commit(w);
          }
          ahead++;
          continue;
        }
        active.add(sessionId);
        ahead++;
        const controller = new AbortController();
        const pause = new AbortController();
        const job = {
          controller,
          pause,
          sessionId,
          finished: Promise.resolve(),
        };
        this.jobs.set(id, job);
        job.finished = this.run(id, controller.signal, pause.signal).finally(
          () => {
            this.jobs.delete(id);
            this.schedule();
          },
        );
      }
    });
  }
  private async run(id: RunId, signal: AbortSignal, pause: AbortSignal) {
    const ctx = new RunContext(id, signal, pause, this, {
      draft: (event) => {
        if (event) this.drafts.set(id, event);
        else this.drafts.delete(id);
        this.feeds.get(id)?.notify();
      },
      review: (held) => this.reviews.open(id, undefined, held),
      route: (question, others, newSession) =>
        this.route(id, question, others, newSession),
    });
    try {
      this.library.edit(
        id,
        (w) => {
          if (w.view.status === 'queued') {
            w.view.status = 'running';
            w.operationAt = Date.now();
            delete w.view.ahead;
            w.view.issue = null;
          }
        },
        ['sessions'],
      );
      const program = this.library.work(id).replay ? this.replay : this.program;
      await program.execute(ctx);
    } catch (error) {
      if (signal.aborted || this.closed) return;
      if (outOfSpace(error)) this.library.files.releaseLedgerSpace();
      const unconfirmed = this.library.hasUnconfirmedRequest(id, true);
      if (
        !unconfirmed &&
        (error instanceof Halt ||
          (pause.aborted &&
            error instanceof Error &&
            error.name === 'AbortError'))
      ) {
        if (pause.aborted) ctx.finishPause();
        return;
      }
      const issue = unconfirmed
        ? uncertain(this.library.work(id).view.primary.taskId)
        : problem(error);
      if (issue.code === 'BUDGET_EXCEEDED' || issue.code === 'NO_SOURCES') {
        const { phase, view } = this.library.work(id);
        if (
          (phase === 'compose' || phase === 'read') &&
          !view.reader?.orderedPartIds.length &&
          view.status === 'running' &&
          !issue.sourceId
        ) {
          const selected = this.library.candidates(id, true);
          if (
            issue.code === 'NO_SOURCES' ||
            selected.some((c) => !c.public.pinned)
          ) {
            this.reviews.open(id, {
              ...issue,
              safeMessage:
                issue.code === 'BUDGET_EXCEEDED'
                  ? 'The full input exceeded the model limit. Remove a large source or narrow the search to continue.'
                  : issue.safeMessage,
            });
            return;
          }
          if (selected.length > 1) {
            issue.sourceId = selected.at(-1)!.public.sourceId;
            issue.safeMessage =
              'This collection exceeds the single-request limit. You can skip the last pinned source or start with a shorter version.';
          }
        }
      }
      this.library.edit(
        id,
        (w) => {
          const v = w.view;
          if (v.status === 'completed') {
            w.postPending = false;
            v.secondary = [];
            v.issue = { ...issue, taskId: 'post' };
            return;
          }
          if (v.status === 'cancelled') return;
          if (unconfirmed) {
            v.review = null;
            delete w.need;
            delete w.blockedExtractor;
          }
          if (
            issue.code === 'BUDGET_EXCEEDED' &&
            issue.sourceId &&
            w.phase === 'compose'
          )
            w.phase = 'read';
          v.status = [
            'KEY_REQUIRED',
            'CALL_UNCERTAIN',
            'TOOL_REQUIRED',
            'BUDGET_EXCEEDED',
            'SOURCE_UNAVAILABLE',
          ].includes(issue.code)
            ? 'needs_input'
            : 'failed';
          v.issue = { ...issue, taskId: issue.taskId ?? v.primary.taskId };
          if (v.reader && (w.phase !== 'compose' || !this.drafts.has(id)))
            delete v.reader.draftPartId;
        },
        ['sessions', 'usage'],
      );
    }
  }
  busy() {
    return (
      this.jobs.size > 0 ||
      !!this.library.db
        .select({ id: t.runs.id })
        .from(t.runs)
        .where(
          inArray(t.runs.status, [
            'queued',
            'running',
            'review',
            'pausing',
            'cancelling',
          ]),
        )
        .get() ||
      ['downloading', 'verifying'].includes(
        this.tools.status().job?.state ?? '',
      )
    );
  }
  private stop() {
    this.closed = true;
    clearInterval(this.heartbeat);
    for (const off of this.detach) off();
    for (const { state: w } of this.library.db
      .select()
      .from(t.runs)
      .where(inArray(t.runs.status, ['review', 'needs_input']))
      .all()) {
      const { view: v } = w;
      const automatic = v.issue?.automatic;
      if (v.review?.timer.state === 'ticking') this.reviews.hold(w);
      else if (automatic?.timer.state === 'ticking')
        automatic.timer = {
          state: 'held',
          remainingMs: Math.max(0, automatic.timer.deadlineAt - Date.now()),
        };
      else continue;
      this.library.commit(w, ['sessions']);
    }
    for (const job of this.jobs.values())
      job.controller.abort(new EngineShutdown());
    this.tools.dispose();
    this.reviews.close();
    for (const id of this.auto.keys()) this.clearAuto(id);
    this.sessionFeed.close();
    for (const feed of this.feeds.values()) feed.close();
  }
  async shutdown() {
    if (this.closed) return;
    this.stop();
    await Promise.allSettled(
      [...this.jobs.values()].map((job) => job.finished),
    );
    await this.tools.settled?.();
    this.library.close();
  }
  dispose() {
    void this.shutdown();
  }
}
