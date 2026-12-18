import { randomUUID } from 'node:crypto';
import type { Capability } from '../media';
import type {
  RunView,
  RunId,
  Start,
  Source,
  Issue,
  RunSignal,
  RunStatus,
  Activity,
  Estimate,
  Operation,
} from '../types';

export type Commit = Extract<RunSignal, { kind: 'committed' }>;
export type Draft = Extract<RunSignal, { kind: 'draft' }>;
export type Changed = Commit['changed'];
export type SourceRecord = {
  canonical: string;
  url?: string;
  arxiv?: string;
  doi?: string;
  fileId?: string;
  videoId?: string;
  version?: string;
  abstract?: string;
  date?: string;
  duration?: number;
  via: string[];
};
export type Candidate = SourceRecord & {
  public: Source;
  rank: number;
  previous?: { runId: RunId; sourceId: string };
  manual?: boolean;
  skip?: boolean;
  attempts?: number;
};

export interface IndependentTopic {
  question: string;
  missing: string[];
  action: 'chat' | 'research';
}
export interface Work {
  view: RunView;
  request: Start;
  parentRunId?: RunId;
  singleTopic?: boolean;
  question: string;
  onlyProvided: boolean;
  missing: string[];
  instructions: string;
  phase: 'route' | 'discover' | 'read' | 'compose' | 'post' | 'done';
  round: number;
  searchCheckpointId?: string;
  reviewRev: number;
  articleId: string;
  need?: Capability;
  blockedExtractor?: string;
  inputEstimate?: number;
  prepared?: boolean;
  publicationId?: string;
  postPending?: boolean;
  operationAt: number;
  durationMs: number;
  basePercent: number;
  targetPercent: number;
  replay?: { demoId: string; next: number };
}

export const uuid = (key: string) => key + '-' + randomUUID();

export function createWork(
  request: Start,
  sessionId: string,
  turnId: string,
  parentRunId?: RunId,
): Work {
  const now = Date.now();
  const runId: RunId = `run-${randomUUID()}`;
  const includeVideo =
    request.includeVideo || /(?:youtube\.com|youtu\.be)\//i.test(request.text);
  const remainingMs = parentRunId ? 150000 : includeVideo ? 3300000 : 1980000;
  const view: RunView = {
    v: 1,
    runId,
    sessionId,
    turnId,
    seq: 0,
    asOf: now,
    mode: request.mode,
    intent: null,
    stage: 'queued',
    status: 'queued',
    primary: { taskId: 'queue', operation: 'waiting_slot' },
    secondary: [],
    counts: {
      found: 0,
      recommended: 0,
      selected: 0,
      acquired: 0,
      included: 0,
      cited: 0,
      failed: 0,
    },
    estimate: {
      asOf: now,
      elapsedMs: 0,
      remainingMs,
      percent: 0,
      basis: 'prototype',
      timing: 'running',
    },
    allowed: ['pause', 'cancel'],
    issue: null,
    review: null,
    reader: null,
  };
  return {
    view,
    request,
    parentRunId,
    question: request.text,
    missing: [],
    onlyProvided: request.onlyProvided === true,
    instructions: '',
    phase: 'route',
    round: 0,
    reviewRev: 0,
    articleId: uuid('article'),
    operationAt: now,
    durationMs: remainingMs,
    basePercent: 0,
    targetPercent: 0,
  };
}

export class Problem extends Error {
  readonly issue: Issue;
  constructor(
    code: Issue['code'],
    safeMessage: string,
    extra: Partial<Issue> = {},
  ) {
    super(code);
    this.issue = { code, safeMessage, retryable: true, ...extra };
  }
}
export class Conflict extends Error {
  constructor(message: string) {
    super(message);
  }
}
export function requireState(value: unknown, code: string): asserts value {
  if (!value) throw new Conflict(code);
}
export function found<T>(value: T | undefined | null, code = 'NOT_FOUND'): T {
  if (value === undefined || value === null) throw new Conflict(code);
  return value;
}
export function outOfSpace(error: unknown) {
  for (let depth = 0; depth < 8 && error instanceof Error; depth++) {
    const e = error as NodeJS.ErrnoException & { errcode?: number };
    if (
      e.code === 'EDQUOT' ||
      e.code === 'ENOSPC' ||
      e.code === 'SQLITE_FULL' ||
      (e.code === 'ERR_SQLITE_ERROR' && e.errcode === 13) ||
      (error instanceof Problem && error.issue.code === 'DISK_FULL')
    )
      return true;
    error = error.cause;
  }
  return false;
}
export const diskFull = () =>
  new Problem('DISK_FULL', 'Free up disk space, then retry this step.');
export function problem(error: unknown): Issue {
  if (error instanceof Problem) return error.issue;
  if (outOfSpace(error)) return diskFull().issue;
  return new Problem(
    'INTERNAL',
    'The current step failed. Your saved work is available.',
  ).issue;
}

export const terminal = (status: RunStatus) =>
  status === 'completed' || status === 'cancelled';
export function skippableMedia(source: Candidate) {
  const s = source.public;
  return (
    (s.kind === 'video' || s.kind === 'audio') &&
    s.selected &&
    !s.pinned &&
    !source.manual &&
    s.status !== 'available' &&
    s.status !== 'included'
  );
}
export function refreshAllowed(work: Work, selected: () => Candidate[]) {
  const v = work.view;
  if (v.status !== 'pausing') delete v.waitingForResponse;
  switch (v.status) {
    case 'completed':
      v.allowed = work.postPending
        ? ['cancel']
        : v.issue?.retryable
          ? ['retry']
          : [];
      break;
    case 'cancelled':
      v.allowed = [];
      break;
    case 'cancelling':
      v.allowed = [];
      break;
    case 'review': {
      const timer = found(v.review);
      v.allowed =
        timer.timer.state === 'ticking'
          ? ['hold_review', 'confirm', 'cancel']
          : ['update_selection', 'refine_search', 'cancel'];
      if (timer.timer.state === 'held' && timer.selected) {
        if (!v.issue) v.allowed.push('resume_review');
        if (v.issue?.code !== 'BUDGET_EXCEEDED') v.allowed.push('confirm');
      }
      break;
    }
    case 'queued':
    case 'running':
      v.allowed = ['pause', 'cancel'];
      break;
    case 'pausing':
      v.allowed = ['cancel'];
      break;
    case 'paused':
    case 'interrupted':
      v.allowed =
        v.issue?.code === 'CALL_UNCERTAIN'
          ? ['retry', 'cancel']
          : ['resume', 'cancel'];
      break;
    default:
      v.allowed = ['cancel'];
      if (v.issue?.retryable) v.allowed.push('retry');
      if (v.issue?.sourceId && v.counts.selected > 1)
        v.allowed.push('skip_one');
      if (v.issue?.automatic)
        v.allowed.push(
          v.issue.automatic.timer.state === 'held'
            ? 'resume_auto_action'
            : 'hold_auto_action',
        );
      if (v.issue?.code === 'TOOL_OUTDATED') v.allowed.push('update_tool');
      if (
        v.issue?.code === 'MEDIA_TIMEOUT' ||
        v.issue?.code === 'TOOL_REQUIRED' ||
        v.issue?.code === 'TOOL_OUTDATED'
      ) {
        if (v.counts.selected > 1 && v.issue.sourceId) {
          const group = selected().filter(skippableMedia);
          if (
            group.length < v.counts.selected &&
            group.some((c) => c.public.sourceId === v.issue?.sourceId)
          )
            v.allowed.push('skip_video_group');
        }
      }
  }
}

export function estimate(work: Work, now = Date.now()): Estimate {
  const { view: v } = work,
    previous = v.estimate;
  const held =
    !['queued', 'review', 'running', 'pausing'].includes(v.status) ||
    v.review?.timer.state === 'held';
  const done = v.status === 'completed';
  const elapsed = Math.max(0, now - work.operationAt);
  const duration = Math.max(1, work.durationMs);
  const fraction = Math.min(0.95, elapsed / (elapsed + duration / 3));
  const percent = done
    ? 100
    : Math.min(
        99,
        Math.max(
          previous.percent,
          held
            ? 0
            : Math.floor(
                work.basePercent +
                  (work.targetPercent - work.basePercent) * fraction,
              ),
        ),
      );
  const late = elapsed > duration && v.status === 'running';
  const elapsedMs =
    previous.elapsedMs +
    (previous.timing === 'held' || previous.timing === 'finished'
      ? 0
      : Math.max(0, now - previous.asOf));
  const delta = elapsedMs - previous.elapsedMs;
  let remainingMs = Math.max(1000, previous.remainingMs - delta);
  if (late)
    remainingMs = Math.max(
      remainingMs,
      30000,
      Math.round(duration * 0.25),
      Math.round(elapsed * 0.1),
    );
  if (v.issue?.retryAt)
    remainingMs = Math.max(remainingMs, v.issue.retryAt - now);
  return {
    asOf: now,
    elapsedMs,
    percent,
    remainingMs: done ? 0 : remainingMs,
    basis: done ? 'final' : previous.basis,
    timing: done ? 'finished' : held ? 'held' : late ? 'overrun' : 'running',
  };
}

export type Progress = {
  stage: RunView['stage'];
  operation: Operation;
  taskId: string;
  from: number;
  to: number;
  duration: number;
  remaining?: number;
  details?: Partial<Activity>;
};
export function progress(work: Work, p: Progress, history?: number) {
  const now = Date.now();
  const v = work.view;
  v.estimate = estimate(work, now);
  v.stage = p.stage;
  v.primary = { taskId: p.taskId, operation: p.operation, ...p.details };
  v.estimate.percent = Math.max(v.estimate.percent, Math.min(99, p.from));
  work.basePercent = v.estimate.percent;
  work.targetPercent = p.to;
  work.durationMs = history ?? p.duration;
  work.operationAt = now;
  if (history || (p.operation === 'fetching' && p.remaining !== undefined))
    v.estimate.basis = 'mixed';
  if (p.remaining !== undefined)
    v.estimate.remainingMs = Math.max(
      1000,
      p.remaining + (history ? history - p.duration : 0),
    );
}
