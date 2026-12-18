import type { PlanRequest } from './inputs';
export type { PlanRequest, ToolCommand } from './inputs';

export type ToolId =
  | 'yt-dlp'
  | 'js-runtime'
  | 'ffmpeg'
  | 'stt-runtime'
  | 'stt-model';
export type Capability = 'youtube' | 'decode' | 'transcribe';
export type Platform =
  | 'linux-x64'
  | 'darwin-x64'
  | 'darwin-arm64'
  | 'win32-x64';
type InstallId = `install-${string}`;
type PlanId = `plan-${string}`;
type Control = 'pause' | 'resume' | 'retry' | 'cancel';
type Failure = {
  code:
    | 'NETWORK'
    | 'DISK_FULL'
    | 'INTEGRITY'
    | 'PROBE_FAILED'
    | 'UNSUPPORTED_PLATFORM';
  toolId?: ToolId;
  retryable: boolean;
  safeMessage: string;
};
type PackageInfo = {
  toolId: ToolId;
  name: string;
  version: string;
  downloadBytes: number | null;
  installedBytes: number | null;
  choice: 'download' | 'reuse' | 'resume';
  retainedBytes: number;
};
type Transfer = { downloadedBytes: number; totalBytes: number | null };
export type InstallPlan =
  | { state: 'blocked'; issue: Failure }
  | { state: 'current'; target: PlanRequest['target']; platform: Platform }
  | (PlanRequest & {
      state: 'offered';
      planId: PlanId;
      platform: Platform;
      items: PackageInfo[];
      remainingBytes: number | null;
      requiredFreeBytes: number | null;
      freeBytes: number | null;
    });
export type InstallAck = {
  installId: InstallId;
  revision: number;
  seq: number;
};
type JobState =
  | 'downloading'
  | 'paused'
  | 'verifying'
  | 'ready'
  | 'failed'
  | 'cancelled';
export type InstallJob = PlanRequest &
  Transfer & {
    installId: InstallId;
    revision: number;
    state: JobState;
    items: (PackageInfo & Transfer & { state: JobState | 'queued' })[];
    allowed: Control[];
    issue: Failure | null;
  };
export interface ToolsView {
  seq: number;
  platform: Platform | 'unsupported';
  mode: 'demo' | 'live';
  installed: Record<ToolId, string | null>;
  capabilities: Record<
    Capability,
    { ready: true } | { ready: false; missing: ToolId[] }
  >;
  job: InstallJob | null;
}

export function extractorUpdated(
  failed: string | undefined,
  tools?: ToolsView,
) {
  if (!failed || !tools?.capabilities.youtube.ready) return false;
  const current = tools.installed['yt-dlp'];
  return !!current && failed !== current;
}
