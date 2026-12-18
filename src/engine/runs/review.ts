import type {
  RunId,
  ReviewControl,
  EditSelection,
  Confirm,
  Issue,
} from '../types';
import type { Refine } from '../inputs';
import type { Library } from '../db/library';
import type { Attachments } from '../artifacts/attachments';
import { associated } from '../media/captions';
import type { Capability, ToolsView } from '../media';
import { found, requireState, type Work, progress } from './state';
import { maxFiles } from '../limits';

export class Reviews {
  private readonly library: Library;
  private readonly attachments: Attachments;
  private readonly tools: () => ToolsView;
  private readonly timers = new Map<
    RunId,
    { rev: number; at: number; timer: ReturnType<typeof setTimeout> }
  >();
  constructor(
    library: Library,
    attachments: Attachments,
    tools: () => ToolsView,
  ) {
    this.library = library;
    this.attachments = attachments;
    this.tools = tools;
  }
  checkTools(w: Work) {
    const v = w.view;
    const { capabilities } = this.tools();
    const selected = this.library.candidates(v.runId, true);
    if (v.issue?.code === 'TOOL_REQUIRED') {
      v.issue = null;
      delete w.need;
    }
    if (v.issue) return;
    for (const source of selected) {
      if (
        source.previous ||
        ['available', 'included'].includes(source.public.status) ||
        !['video', 'audio'].includes(source.public.kind)
      )
        continue;
      const need: Capability | undefined =
        source.videoId && !capabilities.youtube.ready
          ? 'youtube'
          : !capabilities.decode.ready
            ? 'decode'
            : source.public.kind === 'audio' &&
                !associated(source, selected) &&
                !capabilities.transcribe.ready
              ? 'transcribe'
              : undefined;
      if (!need) continue;
      w.need = need;
      v.issue = {
        code: 'TOOL_REQUIRED',
        sourceId: source.public.sourceId,
        retryable: false,
        safeMessage:
          need === 'youtube'
            ? 'Set up YouTube tools to read the selected video.'
            : need === 'transcribe'
              ? 'Set up speech recognition or add matching captions.'
              : 'Set up FFmpeg to read the selected media.',
      };
      break;
    }
  }
  open(runId: RunId, revise?: Issue, held = false) {
    this.library.edit(
      runId,
      (w) => {
        const v = w.view;
        if (revise) {
          requireState(!v.reader?.orderedPartIds.length, 'ARTICLE_STARTED');
          v.reader = null;
          v.issue = { ...revise, retryable: false };
          w.phase = 'read';
          delete w.prepared;
          delete w.inputEstimate;
        }
        this.library.counts(w);
        this.checkTools(w);
        const { found: total, selected } = v.counts;
        const durationMs = v.intent === 'research_more' ? 15000 : 30000;
        const ready = !held && selected > 0 && !v.issue;
        v.review = {
          rev: ++w.reviewRev,
          durationMs,
          selected,
          total,
          timer: ready
            ? { state: 'ticking', deadlineAt: Date.now() + durationMs }
            : { state: 'held', remainingMs: durationMs },
        };
        v.status = 'review';
        progress(w, {
          stage: 'review',
          operation: 'reviewing',
          taskId: 'review',
          from: 12,
          to: 13,
          duration: durationMs,
        });
        if (!selected && !v.issue)
          v.issue = {
            code: 'NO_SOURCES',
            retryable: false,
            safeMessage: total
              ? 'Select a source or refine the search to continue.'
              : 'No suitable sources were found. Change the search or add a file.',
          };
      },
      ['sessions', 'sources'],
    );
  }
  sync(runId: RunId) {
    const r = this.library.work(runId).view.review,
      old = this.timers.get(runId);
    if (old && old.rev === r?.rev && r.timer.state === 'ticking') return;
    this.clear(runId);
    if (!r || r.timer.state !== 'ticking') return;
    const left = Math.max(0, r.timer.deadlineAt - Date.now());
    const timer = setTimeout(() => {
      const entry = this.timers.get(runId);
      if (entry?.rev !== r.rev) return;
      this.timers.delete(runId);
      const current = this.library.work(runId).view;
      if (
        current.status === 'review' &&
        current.review?.rev === r.rev &&
        current.review.timer.state === 'ticking'
      )
        this.confirm({
          commandId: 'auto-' + runId + '-' + r.rev,
          runId,
          rev: r.rev,
        });
    }, left);
    this.timers.set(runId, { timer, rev: r.rev, at: performance.now() + left });
  }
  clear(id: RunId) {
    clearTimeout(this.timers.get(id)?.timer);
    this.timers.delete(id);
  }
  close() {
    for (const key of this.timers.keys()) this.clear(key);
  }
  remaining(w: Work) {
    const timer = found(w.view.review).timer;
    const entry = this.timers.get(w.view.runId);
    return timer.state === 'held'
      ? timer.remainingMs
      : Math.max(
          0,
          Math.round(
            entry
              ? entry.at - performance.now()
              : timer.deadlineAt - Date.now(),
          ),
        );
  }
  hold(w: Work) {
    const r = found(w.view.review);
    const remainingMs = this.remaining(w);
    r.timer = { state: 'held', remainingMs };
    r.rev = ++w.reviewRev;
  }
  private current(input: Pick<ReviewControl, 'runId' | 'rev'>) {
    const w = this.library.work(input.runId);
    requireState(
      w.view.status === 'review' && w.view.review?.rev === input.rev,
      'REVIEW_STALE',
    );
    return { w, r: w.view.review };
  }
  control(action: 'hold' | 'resume', input: ReviewControl) {
    return this.library.command('review.' + action, input, () => {
      const { w, r } = this.current(input);
      if (action === 'hold') {
        requireState(r.timer.state === 'ticking', 'ALREADY_HELD');
        this.hold(w);
      } else {
        requireState(
          r.timer.state === 'held' && r.selected > 0 && !w.view.issue,
          'REVIEW_NOT_READY',
        );
        r.timer = {
          state: 'ticking',
          deadlineAt: Date.now() + r.timer.remainingMs,
        };
        r.rev = ++w.reviewRev;
      }
      return { ...this.library.commit(w), rev: r.rev };
    });
  }
  select(input: EditSelection) {
    return this.library.command('runs.updateSelection', input, () => {
      const { w, r } = this.current(input);
      requireState(r.timer.state === 'held', 'HOLD_REVIEW_FIRST');
      const ids = new Set<string>();
      for (const { sourceId, selected } of input.changes) {
        requireState(!ids.has(sourceId), 'DUPLICATE_SOURCE');
        ids.add(sourceId);
        const c = this.library.source(input.runId, sourceId).details;
        requireState(selected || !c.public.pinned, 'SOURCE_NOT_EDITABLE');
        c.public.selected = selected;
        c.manual = true;
        this.library.saveCandidate(input.runId, c);
      }
      this.library.counts(w);
      if (r.selected) w.view.issue = null;
      delete w.need;
      this.checkTools(w);
      r.rev = ++w.reviewRev;
      return { ...this.library.commit(w, ['sources']), rev: r.rev };
    });
  }
  private addFiles(w: Work, fileIds: string[]) {
    const v = w.view;
    requireState(
      w.request.fileIds.length + fileIds.length <= maxFiles,
      'TOO_MANY_FILES',
    );
    this.attachments.claim(fileIds, v.turnId);
    for (const id of fileIds) {
      requireState(!w.request.fileIds.includes(id), 'DUPLICATE_FILE');
      w.request.fileIds.push(id);
      this.library.saveCandidate(
        v.runId,
        this.attachments.candidate(id, -w.request.fileIds.length),
      );
    }
    this.library.counts(w);
  }
  confirm(input: Confirm) {
    return this.library.command('runs.confirm', input, () => {
      const { w, r } = this.current(input);
      if (input.fileIds?.length) this.addFiles(w, input.fileIds);
      requireState(r.selected > 0, 'NO_SOURCES');
      requireState(
        w.view.issue?.code !== 'BUDGET_EXCEEDED',
        'REDUCE_SELECTION',
      );
      const extra = input.instructions?.trim();
      if (extra)
        w.instructions = [w.instructions, extra].filter(Boolean).join('\n');
      for (const c of this.library.candidates(input.runId)) {
        if (!c.public.selected) c.public.status = 'excluded';
        else if (!['available', 'included'].includes(c.public.status))
          c.public.status = 'candidate';
        this.library.saveCandidate(input.runId, c);
      }
      w.view.review = null;
      w.view.issue = null;
      delete w.need;
      w.view.status = 'queued';
      w.phase = 'read';
      progress(w, {
        stage: 'reading',
        operation: 'fetching',
        taskId: 'read',
        from: 13,
        to: 22,
        duration: Math.max(1000, r.selected * 1500),
        details: { observed: { done: 0, total: r.selected, unit: 'sources' } },
      });
      return this.library.commit(w, ['sources', 'sessions']);
    });
  }
  refine(input: Refine) {
    return this.library.command('runs.refineSearch', input, () => {
      const { w, r } = this.current(input);
      requireState(r.timer.state === 'held', 'HOLD_REVIEW_FIRST');
      requireState(
        !!input.instructions.trim() || input.fileIds.length > 0,
        'EMPTY_REFINEMENT',
      );
      this.addFiles(w, input.fileIds);
      return this.searchAgain(w, input.instructions.trim());
    });
  }
  private searchAgain(w: Work, instructions: string) {
    w.question += '\n' + instructions;
    w.round++;
    delete w.searchCheckpointId;
    w.view.review = null;
    w.view.issue = null;
    w.view.status = 'queued';
    delete w.need;
    w.phase = 'discover';
    progress(w, {
      stage: 'searching',
      operation: 'discovering',
      taskId: 'refine-' + w.round,
      from: 12,
      to: 14,
      duration: 120000,
    });
    return this.library.commit(w, ['sources', 'sessions']);
  }
}
