import type { Start } from './inputs';

export type Id = string;
export type RunId = `run-${string}`;
export type RunRef = { runId: RunId };
export type Command = { commandId: Id };
export type Control = RunRef & Command;
export type Ack = RunRef & { seq: number };

export type Mode = 'live' | 'demo';
export type SourceKind =
  | 'paper'
  | 'web'
  | 'video'
  | 'document'
  | 'audio'
  | 'image';
export type Intent = 'research' | 'research_more' | 'answer' | 'edit' | 'chat';
export type Stage =
  | 'queued'
  | 'searching'
  | 'review'
  | 'reading'
  | 'listening'
  | 'checking'
  | 'writing'
  | 'finishing'
  | 'ready';
export type RunStatus =
  | 'queued'
  | 'running'
  | 'review'
  | 'needs_input'
  | 'pausing'
  | 'paused'
  | 'interrupted'
  | 'failed'
  | 'cancelling'
  | 'cancelled'
  | 'completed';
export type Operation =
  | 'routing'
  | 'discovering'
  | 'selecting'
  | 'reviewing'
  | 'fetching'
  | 'indexing'
  | 'captions'
  | 'transcription'
  | 'slides'
  | 'planning'
  | 'drafting'
  | 'verifying'
  | 'citations'
  | 'framing'
  | 'widget'
  | 'excluded'
  | 'waiting_slot'
  | 'retry_wait'
  | 'done';
export interface Estimate {
  asOf: number;
  elapsedMs: number;
  percent: number;
  remainingMs: number;
  basis: 'prototype' | 'history' | 'mixed' | 'final';
  timing: 'running' | 'held' | 'overrun' | 'finished';
}
export interface Activity {
  taskId: Id;
  operation: Operation;
  sourceId?: Id;
  label?: string;
  part?: number;
  parts?: number;
  observed?: {
    done: number;
    total: number | null;
    unit: 'sources' | 'seconds' | 'parts' | 'frames' | 'bytes';
  };
}
export type Countdown =
  | { state: 'ticking'; deadlineAt: number }
  | { state: 'held'; remainingMs: number };
export interface Review {
  rev: number;
  durationMs: number;
  timer: Countdown;
  selected: number;
  total: number;
}
export interface Issue {
  extractorVersion?: string;
  code:
    | 'KEY_REQUIRED'
    | 'RATE_LIMIT'
    | 'SOURCE_UNAVAILABLE'
    | 'MEDIA_TIMEOUT'
    | 'TOOL_REQUIRED'
    | 'TOOL_OUTDATED'
    | 'CALL_UNCERTAIN'
    | 'DISK_FULL'
    | 'BUDGET_EXCEEDED'
    | 'INCOMPLETE'
    | 'ENGINE_OFFLINE'
    | 'NO_SOURCES'
    | 'REVIEW_STALE'
    | 'INVALID_REQUEST'
    | 'FORBIDDEN'
    | 'INTERNAL';
  safeMessage: string;
  retryable: boolean;
  taskId?: Id;
  sourceId?: Id;
  retryAt?: number;
  automatic?: {
    action: 'retry' | 'skip_one' | 'skip_video_group';
    timer: Countdown;
  };
}
export type Allowed =
  | 'refine_search'
  | 'hold_review'
  | 'resume_review'
  | 'update_selection'
  | 'confirm'
  | 'pause'
  | 'resume'
  | 'cancel'
  | 'retry'
  | 'skip_one'
  | 'skip_video_group'
  | 'update_tool'
  | 'hold_auto_action'
  | 'resume_auto_action';
export interface ReaderState {
  articleId: Id;
  revision: number;
  title?: string;
  subtitle?: string;
  orderedPartIds: Id[];
  draftPartId?: Id;
  final: boolean;
}
export interface RunView extends RunRef {
  v: 1;
  seq: number;
  asOf: number;
  sessionId: Id;
  turnId: Id;
  mode: Mode;
  demoId?: string;
  intent: Intent | null;
  status: RunStatus;
  stage: Stage;
  ahead?: number;
  waitingForResponse?: boolean;
  primary: Activity;
  secondary: Activity[];
  estimate: Estimate;
  counts: {
    found: number;
    recommended: number;
    selected: number;
    acquired: number;
    included: number;
    cited: number;
    failed: number;
  };
  review: Review | null;
  issue: Issue | null;
  reader: ReaderState | null;
  allowed: Allowed[];
  insights?: string[];
  outline?: PlannedSection[];
}
export interface PlannedSection {
  title: string;
  question: string;
  sources: { sourceId: Id; role: string; what: string }[];
}
export type RunSignal =
  | {
      kind: 'committed';
      view: RunView;
      changed: Array<'sessions' | 'sources' | 'article' | 'usage' | 'widgets'>;
    }
  | { kind: 'estimate'; runId: RunId; baseSeq: number; estimate: Estimate }
  | {
      kind: 'draft';
      runId: RunId;
      baseSeq: number;
      partId: Id;
      generation: number;
      position: number;
      markdown: string;
    }
  | { kind: 'resync'; runId: RunId };
export interface Attachment {
  fileId: Id;
  name: string;
  kind: SourceKind;
  bytes: number;
  state: 'ready' | 'processing' | 'unsupported' | 'failed';
  coverage?: string;
}
export type {
  Start,
  SessionsQuery,
  SourceQuery,
  EditSelection,
  Confirm,
} from './inputs';
export type Selection = NonNullable<Start['selection']>;
export interface SessionRow {
  sessionId: Id;
  title: string;
  mode: Mode;
  updatedAt: number;
  latestRunId: RunId | null;
  status: RunStatus | null;
}
export interface Turn {
  turnId: Id;
  prompt: string;
  selection?: Selection;
  files: Attachment[];
  runIds: RunId[];
}
export interface Source {
  sourceId: Id;
  kind: SourceKind;
  label: string | null;
  title: string;
  selected: boolean;
  recommended: boolean;
  pinned: boolean;
  status:
    | 'candidate'
    | 'fetching'
    | 'available'
    | 'included'
    | 'failed'
    | 'excluded';
  why?: string;
  year?: number;
  cited?: boolean;
  review?: {
    reason: 'overlap' | 'narrow' | 'early' | 'off_topic' | 'missing';
    relatedId?: Id;
    note: string;
  };
}
export type Location =
  | { kind: 'paragraph'; locator: string; page?: number }
  | { kind: 'time'; startMs: number; endMs?: number; frameId?: Id }
  | { kind: 'image'; assetId: Id }
  | { kind: 'rows'; from: number; to: number };
export type ArticleRef = { articleId: Id; revision: number };
export interface Citation {
  occurrence: number;
  sourceId: Id;
  location: Location;
}
export type ArticlePart = ArticleRef & {
  partId: Id;
  ordinal: number;
  title?: string;
  blocks: {
    blockId: Id;
    markdown: string;
    citations: Citation[];
    imageAssetId?: string;
    imageAlt?: string;
  }[];
  widgets: {
    widgetId: Id;
    state: 'pending' | 'approved' | 'omitted';
    fallbackText: string;
  }[];
};
export interface Evidence {
  source: Source;
  location: Location;
  state: 'verified' | 'missing' | 'changed';
  previous?: string;
  text?: string;
  next?: string;
  localAssetId?: Id;
  canOpenOriginal: boolean;
}
export type Position = ArticleRef & {
  partId: Id;
  blockId: Id;
  offsetPx: number;
};
export type Created = Ack & { sessionId: Id; turnId: Id };
export type ReviewControl = Control & { rev: number };
export type ReviewAck = Ack & { rev: number };
export type PartRef = ArticleRef & { partId: Id };
export type CitationRef = ArticleRef & { occurrence: number };
export interface ArticleExport {
  title?: string;
  subtitle?: string;
  parts: ArticlePart[];
  sources: Record<
    Id,
    Pick<Source, 'kind' | 'title' | 'year'> & { url?: string }
  >;
  passages: Record<number, { location: Location; text?: string }>;
  images: Record<Id, string>;
  studies: Record<Id, unknown>;
}
export type Session = SessionRow & { turns: Turn[]; position?: Position };
