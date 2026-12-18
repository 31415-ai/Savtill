import { randomUUID } from 'node:crypto';
import { statfsSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import { type Library } from '../db/library';
import { tools } from '../db/schema';
import type {
  Capability,
  InstallJob,
  InstallPlan,
  PlanRequest,
  ToolCommand,
  ToolsView,
  InstallAck,
} from '../media';
import type { MediaService } from '../runs/engine';
import { Updates } from '../runs/updates';
import { Problem, requireState } from '../runs/state';
import { privateRoot, safePath } from '../artifacts/files';
import {
  catalogue,
  ids,
  requirements,
  targetIds,
  detectPlatform,
  previousRelease,
  type Catalogue,
  type Package,
} from './catalog';
import type { LocalMedia, Executables } from './process';
import { Installer, type Installations, type Installation } from './installer';
import {
  failure,
  githubTransfer,
  InstallationError,
  type TransferSource,
} from './download';
import { ExtractorReleases } from './releases';

type Offered = Extract<InstallPlan, { state: 'offered' }>;
type JobItem = InstallJob['items'][number];
type Options = {
  overrides?: LocalMedia;
  packages?: Catalogue;
  transfer?: TransferSource;
};
const platform = detectPlatform();
const active = (job: InstallJob | null) =>
  job?.state === 'downloading' || job?.state === 'verifying';
const total = (pkg: Package) => pkg.assets.reduce((n, a) => n + a.bytes, 0);
const installed = (pkg: Package) =>
  pkg.assets.flatMap((a) => a.files).reduce((n, f) => n + f.bytes, 0);
function capabilities(
  versions: ToolsView['installed'],
): ToolsView['capabilities'] {
  const check = (cap: Capability) => {
    const missing = requirements[cap].filter((id) => !versions[id]);
    return missing.length
      ? { ready: false as const, missing }
      : { ready: true as const };
  };
  return {
    youtube: check('youtube'),
    decode: check('decode'),
    transcribe: check('transcribe'),
  };
}
function recalculate(job: InstallJob) {
  job.downloadedBytes = job.items.reduce(
    (n, item) => n + item.downloadedBytes,
    0,
  );
  job.totalBytes = job.items.reduce((n, item) => n + (item.totalBytes ?? 0), 0);
  job.allowed = active(job)
    ? ['pause', 'cancel']
    : job.state === 'paused'
      ? ['resume', 'cancel']
      : job.state === 'failed'
        ? ['retry', 'cancel']
        : [];
}

export class MediaTools implements MediaService {
  private readonly library: Library;
  private readonly root: string;
  private readonly installer: Installer;
  private installations: Installations;
  private readonly overrides: LocalMedia;
  private readonly packages?: Catalogue;
  private readonly releases?: ExtractorReleases;
  private readonly plans = new Map<
    string,
    { plan: Offered; expires: number }
  >();
  private readonly updates = new Updates();
  private readonly listeners = new Set<(view: ToolsView) => void>();
  private readonly paths: LocalMedia = {};
  private view: ToolsView;
  private controller?: AbortController;
  private work = Promise.resolve();
  private closed = false;
  private constructor(library: Library, options: Options) {
    this.library = library;
    this.root = privateRoot(safePath(library.files.root, 'tools', platform));
    this.installer = new Installer(
      this.root,
      options.transfer ?? githubTransfer,
    );
    this.overrides = options.overrides ?? {};
    if (platform !== 'unsupported') {
      this.packages = options.packages ?? catalogue(platform);
      this.releases = new ExtractorReleases(
        platform,
        this.root,
        this.packages['yt-dlp'],
      );
    }
    const previous = library.db
      .select()
      .from(tools)
      .where(eq(tools.platform, platform))
      .get()?.view;
    this.installations = previous?.installations ?? {};
    const installed: ToolsView['installed'] = {
      'yt-dlp': null,
      'js-runtime': null,
      ffmpeg: null,
      'stt-runtime': null,
      'stt-model': null,
    };
    this.view = {
      platform,
      mode: 'live',
      seq: previous?.seq ?? 0,
      installed,
      capabilities: capabilities(installed),
      job: previous?.job ?? null,
    };
  }
  static async open(library: Library, options: Options = {}) {
    const service = new MediaTools(library, options);
    await service.restore();
    return service;
  }
  private available(id: Package['toolId']) {
    if (!this.packages || !this.releases) return [];
    const current = id === 'yt-dlp' ? this.releases.all : [this.packages[id]];
    const old =
      platform === 'unsupported' ? undefined : previousRelease(platform, id);
    if (old && !current.some((pkg) => pkg.version === old.version))
      current.push(old);
    return current;
  }
  private packageFor(item: JobItem) {
    const pkg = this.available(item.toolId).find(
      (p) => p.version === item.version,
    );
    requireState(pkg, 'PLAN_STALE');
    return pkg;
  }
  private remember(id: Package['toolId'], entry: Installation) {
    const previous = this.installations[id] ?? [];
    return {
      ...this.installations,
      [id]: [
        entry,
        ...previous.filter((x) => x.identity !== entry.identity),
      ].slice(0, 2),
    };
  }
  private async restore() {
    const signal = new AbortController().signal;
    if (this.releases) {
      await this.releases.restore();
      for (const id of ids) {
        const result = await this.installer.restore(
          id,
          this.available(id),
          this.installations[id],
          this.overrides,
          this.paths,
          signal,
        );
        if (!result) continue;
        Object.assign(this.paths, result.files);
        this.view.installed[id] = result.version;
        if (result.entry) this.installations = this.remember(id, result.entry);
      }
    }
    const { job } = this.view;
    if (job) {
      if (
        job.items.some(
          (item) =>
            (item.choice !== 'reuse' &&
              this.view.installed[item.toolId]?.startsWith('local ')) ||
            (job.state === 'ready' &&
              this.view.installed[item.toolId] !== item.version),
        ) ||
        job.items.some(
          (item) =>
            item.choice !== 'reuse' &&
            !this.available(item.toolId).some(
              (p) => p.version === item.version,
            ),
        )
      )
        this.view.job = null;
      else if (
        active(job) ||
        job.state === 'paused' ||
        job.state === 'failed' ||
        job.state === 'ready'
      ) {
        for (const item of job.items) {
          const pkg =
            item.choice === 'reuse'
              ? this.available(item.toolId)[0]
              : this.packageFor(item);
          if (
            this.view.installed[item.toolId] === pkg.version ||
            (item.choice === 'reuse' && this.view.installed[item.toolId])
          ) {
            item.version = this.view.installed[item.toolId]!;
            item.state = 'ready';
            item.downloadedBytes = item.totalBytes ?? 0;
          } else {
            item.version = pkg.version;
            item.downloadBytes = total(pkg);
            item.installedBytes = installed(pkg);
            item.downloadedBytes = item.retainedBytes =
              this.installer.retained(pkg);
            item.state = 'paused';
            item.choice = item.retainedBytes ? 'resume' : 'download';
            item.totalBytes = total(pkg);
          }
        }
        if (job.items.every((item) => item.state === 'ready')) {
          job.state = 'ready';
          job.issue = null;
        } else if (job.state !== 'failed') {
          job.state = 'paused';
          job.revision++;
        }
      }
    }
    this.commit(this.view);
  }

  status() {
    return structuredClone(this.view);
  }
  subscribe(listener: (view: ToolsView) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  watch(afterSeq: number, signal?: AbortSignal) {
    return this.updates.watch(() => {
      if (this.view.seq === afterSeq) return [];
      afterSeq = this.view.seq;
      return [this.status()];
    }, signal);
  }
  resolve(capability: Capability): Executables {
    if (!this.view.capabilities[capability].ready)
      throw new Problem(
        'TOOL_REQUIRED',
        capability === 'youtube'
          ? 'Install YouTube tools to read this source.'
          : capability === 'decode'
            ? 'Install FFmpeg to process this media.'
            : 'Install speech recognition to transcribe this source.',
      );
    return {
      ...this.paths,
      extractorVersion: this.view.installed['yt-dlp'] ?? undefined,
    } as Executables;
  }
  private commit(
    next: ToolsView,
    installations = this.installations,
    files?: LocalMedia,
  ) {
    requireState(!this.closed, 'TOOLS_CLOSED');
    next.seq = this.view.seq + 1;
    next.capabilities = capabilities(next.installed);
    if (next.job) recalculate(next.job);
    const data = { view: { ...next, installations }, updatedAt: Date.now() };
    this.library.db
      .insert(tools)
      .values({ platform, ...data })
      .onConflictDoUpdate({ target: tools.platform, set: data })
      .run();
    this.library.after(() => {
      this.installations = installations;
      if (files) Object.assign(this.paths, files);
      this.view = next;
      this.updates.notify();
      for (const listener of this.listeners) listener(this.status());
    });
    return next;
  }
  async plan(input: PlanRequest): Promise<InstallPlan> {
    if (platform === 'unsupported' || !this.releases)
      return {
        state: 'blocked',
        issue: failure(new InstallationError('UNSUPPORTED_PLATFORM')),
      };
    const extractor = this.view.installed['yt-dlp'];
    const manual = input.action === 'update';
    if (
      targetIds(input.target).includes('yt-dlp') &&
      !extractor?.startsWith('local ') &&
      (manual || !extractor)
    ) {
      try {
        await this.releases.refresh(
          [
            extractor,
            ...(this.installations['yt-dlp'] ?? []).map((i) => i.version),
            this.view.job?.items.find((i) => i.toolId === 'yt-dlp')?.version,
          ],
          manual,
        );
      } catch (error) {
        const issue = failure(error, 'yt-dlp');
        if (manual || issue.code !== 'NETWORK' || this.closed)
          return { state: 'blocked', issue };
      }
    }
    const items: Offered['items'] = targetIds(input.target).map((id) => {
      const pkg = this.available(id)[0];
      const current = this.view.installed[id];
      const reuse =
        !!current &&
        (current.startsWith('local ') ||
          input.action === 'install' ||
          current === pkg.version);
      const retained = reuse ? 0 : this.installer.retained(pkg);
      return {
        toolId: id,
        name: pkg.name,
        version: reuse ? current : pkg.version,
        choice: reuse ? 'reuse' : retained ? 'resume' : 'download',
        downloadBytes: reuse ? 0 : total(pkg),
        installedBytes: installed(pkg),
        retainedBytes: retained,
      };
    });
    if (items.every((i) => i.choice === 'reuse'))
      return { state: 'current', target: input.target, platform };
    const remainingBytes = items.reduce(
      (n, i) => n + (i.downloadBytes ?? 0) - i.retainedBytes,
      0,
    );
    const requiredFreeBytes =
      remainingBytes +
      items.reduce(
        (n, i) => n + (i.choice === 'reuse' ? 0 : (i.installedBytes ?? 0)),
        0,
      ) +
      32 * 1024 * 1024;
    let freeBytes: number | null = null;
    try {
      const stats = statfsSync(this.root);
      freeBytes = stats.bavail * stats.bsize;
    } catch {}
    if (freeBytes !== null && freeBytes < requiredFreeBytes)
      return {
        state: 'blocked',
        issue: failure(new InstallationError('DISK_FULL')),
      };
    const plan: Offered = {
      state: 'offered',
      planId: `plan-${randomUUID()}`,
      platform,
      ...input,
      items,
      remainingBytes,
      requiredFreeBytes,
      freeBytes,
    };
    for (const [id, offer] of this.plans)
      if (offer.expires < Date.now() || this.plans.size >= 32)
        this.plans.delete(id);
    this.plans.set(plan.planId, {
      plan: structuredClone(plan),
      expires: Date.now() + 10 * 60_000,
    });
    return plan;
  }
  manage(input: ToolCommand): InstallAck {
    return this.library.command('tools.manage', input, () => {
      const next = this.status();
      let job = next.job;
      if ('planId' in input) {
        const offer = this.plans.get(input.planId);
        requireState(
          offer &&
            offer.expires > Date.now() &&
            offer.plan.action === input.action,
          'PLAN_STALE',
        );
        requireState(!active(job), 'INSTALLATION_ACTIVE');
        const { plan } = offer;
        requireState(
          plan.items.every((i) =>
            i.choice === 'reuse'
              ? next.installed[i.toolId] === i.version
              : this.available(i.toolId)[0].version === i.version,
          ),
          'PLAN_STALE',
        );
        const items: JobItem[] = plan.items.map((i) => ({
          ...i,
          state: i.choice === 'reuse' ? 'ready' : 'queued',
          downloadedBytes: i.retainedBytes,
          totalBytes: i.downloadBytes,
        }));
        job = {
          installId: `install-${randomUUID()}`,
          revision: 1,
          target: plan.target,
          action: plan.action,
          items,
          downloadedBytes: 0,
          totalBytes: null,
          issue: null,
          state: 'downloading',
          allowed: [],
        };
      } else {
        requireState(
          job &&
            job.installId === input.installId &&
            job.revision === input.revision &&
            job.allowed.includes(input.action),
          'STALE_INSTALLATION',
        );
        job.revision++;
        job.issue = null;
        const state =
          input.action === 'cancel'
            ? 'cancelled'
            : input.action === 'pause'
              ? 'paused'
              : 'downloading';
        job.state = state;
        for (const item of job.items)
          if (item.state !== 'ready') {
            item.state = state === 'downloading' ? 'queued' : state;
            item.downloadedBytes = item.retainedBytes = this.installer.retained(
              this.packageFor(item),
            );
            item.choice = item.retainedBytes ? 'resume' : 'download';
          }
      }
      next.job = job;
      this.commit(next);
      this.library.after(() => {
        this.plans.clear();
        this.controller?.abort();
        if (!active(next.job)) return;
        this.controller = new AbortController();
        const { signal } = this.controller;
        this.work = this.work.then(() => this.perform(signal));
      });
      return {
        installId: job.installId,
        revision: job.revision,
        seq: next.seq,
      };
    });
  }
  private update(signal: AbortSignal, edit: (job: InstallJob) => void) {
    signal.throwIfAborted();
    const next = this.status();
    requireState(next.job, 'MISSING_JOB');
    edit(next.job);
    this.commit(next);
  }
  private async perform(signal: AbortSignal) {
    if (signal.aborted) return;
    let index = 0;
    try {
      for (const item of this.status().job!.items) {
        signal.throwIfAborted();
        if (item.state !== 'ready')
          await this.install(index, this.packageFor(item), signal);
        index++;
      }
      this.update(signal, (job) => {
        job.state = 'ready';
        job.issue = null;
      });
    } catch (error) {
      if (signal.aborted || this.closed) return;
      this.update(signal, (job) => {
        const item = job.items[index];
        job.state = 'failed';
        job.issue = failure(error, item?.toolId);
        if (item) {
          item.state = 'failed';
          item.downloadedBytes = item.retainedBytes = this.installer.retained(
            this.packageFor(item),
          );
        }
      });
    }
  }
  private async install(index: number, pkg: Package, signal: AbortSignal) {
    const id = pkg.toolId;
    await this.installer.install(
      pkg,
      this.paths,
      signal,
      (bytes) =>
        this.update(signal, (job) => {
          const item = job.items[index];
          job.state = item.state = 'downloading';
          item.downloadedBytes = bytes;
        }),
      () =>
        this.update(signal, (job) => {
          job.state = job.items[index].state = 'verifying';
        }),
      (entry, files) => {
        const next = this.status();
        const item = next.job!.items[index];
        next.installed[id] = pkg.version;
        item.state = 'ready';
        item.downloadedBytes = total(pkg);
        this.commit(next, this.remember(id, entry), files);
      },
    );
  }
  dispose() {
    if (this.closed) return;
    if (active(this.view.job)) {
      const next = this.status();
      next.job!.state = 'paused';
      next.job!.revision++;
      for (const item of next.job!.items)
        if (item.state !== 'ready') item.state = 'paused';
      this.commit(next);
    }
    this.closed = true;
    this.controller?.abort();
    this.releases?.close();
    this.updates.close();
    this.listeners.clear();
  }
  async settled() {
    await this.work;
  }
}
