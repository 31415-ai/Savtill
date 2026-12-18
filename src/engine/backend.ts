import type {
  InstallAck,
  InstallPlan,
  PlanRequest,
  ToolCommand,
  ToolsView,
} from './media';
import type {
  Start,
  Created,
  RunId,
  RunView,
  RunSignal,
  ReviewControl,
  ReviewAck,
  EditSelection,
  Confirm,
  Control,
  Ack,
  SourceQuery,
  Source,
  PartRef,
  ArticleExport,
  ArticlePart,
  ArticleRef,
  CitationRef,
  Evidence,
  Session,
  SessionsQuery,
  SessionRow,
  Position,
} from './types';

type Result<T> = T | Promise<T>;
type Page<T> = { items: T[]; nextCursor: string | null };

export interface EngineBackend {
  tools: {
    status(): Result<ToolsView>;
    plan(request: PlanRequest): Result<InstallPlan>;
    manage(input: ToolCommand): Result<InstallAck>;
    watch(afterSeq: number, signal?: AbortSignal): AsyncIterable<ToolsView>;
  };
  create(input: Start): Result<Created>;
  snapshot(runId: RunId): Result<RunView>;
  watch(
    runId: RunId,
    afterSeq: number,
    signal?: AbortSignal,
  ): AsyncIterable<RunSignal>;
  sources(input: SourceQuery): Result<Page<Source>>;
  review(action: 'hold' | 'resume', input: ReviewControl): Result<ReviewAck>;
  select(input: EditSelection): Result<ReviewAck>;
  confirm(input: Confirm): Result<Ack>;
  control(action: 'pause' | 'resume' | 'cancel', input: Control): Result<Ack>;
  read(ref: PartRef): Result<ArticlePart>;
  evidence(ref: CitationRef): Result<Evidence>;
  exportPage(ref: ArticleRef): Result<ArticleExport>;
  savePosition(position: Position): Result<{ ok: true }>;
  list(input: SessionsQuery): Result<Page<SessionRow>>;
  open(sessionId: string): Result<Session>;
  dispose(): void;
}
