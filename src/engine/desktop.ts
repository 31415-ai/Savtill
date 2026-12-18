import type {
  Ack,
  Attachment,
  Control,
  Created,
  Operation,
  RunId,
} from './types';
import type {
  ExportArticle,
  OpenSource,
  SaveHtml,
  Refine,
  RemoveSession,
  RenameSession,
  ResolveTask,
  Retry,
  WidgetRequest,
} from './inputs';

type Result<T> = T | Promise<T>;
type Success = { ok: true };
export type KeyStatus = {
  source: 'none' | 'env' | 'session' | 'os';
  canRemember: boolean;
};
export interface AppInfo {
  protocol: 1;
  platform: string;
  ready: boolean;
  firstLaunch: boolean;
  demos: { demoId: string; title: string }[];
}
export interface Tokens {
  input: number | null;
  cached: number | null;
  output: number | null;
  reasoning: number | null;
  estimatedNanoUsd: number | null;
  unknownCalls: number;
}
export interface Context {
  input: number;
  limit: number;
  operation: Operation;
  sourceCount: number;
}
export interface Usage {
  context: Context | null;
  requests: number;
  total: Tokens;
}
export type SessionEvent = { sessionId: string; reason: 'changed' | 'deleted' };
export type WidgetFrame = { frameToken: string; expiresAt: number };

export interface DesktopServices {
  info(): Result<AppInfo>;
  keyStatus(): Result<KeyStatus>;
  setKey(input: { value: string }): Result<KeyStatus>;
  clearKey(): Result<KeyStatus>;
  pick(): Result<Attachment[]>;
  claimDrop(dropId: string): Result<Attachment[]>;
  fileStatus(fileIds: string[]): Result<Attachment[]>;
  release(fileIds: string[]): Result<Success>;
  watchSessions(signal?: AbortSignal): AsyncIterable<SessionEvent>;
  rename(input: RenameSession): Result<Success>;
  remove(input: RemoveSession): Result<Success>;
  refine(input: Refine): Result<Ack>;
  regenerate(input: Control): Result<Created>;
  usage(runId: RunId): Result<Usage>;
  retry(input: Retry): Result<Ack>;
  resolveTask(input: ResolveTask): Result<Ack>;
  widget(input: WidgetRequest): Result<WidgetFrame>;
  exportArticle(input: ExportArticle): Result<{ ok: boolean }>;
  saveHtml(input: SaveHtml): Result<{ ok: boolean }>;
  openSource(input: OpenSource): Result<Success>;
}
