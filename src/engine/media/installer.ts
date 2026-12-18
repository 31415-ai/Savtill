import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { rename, rm } from 'node:fs/promises';
import { digest, privateRoot, safePath } from '../artifacts/files';
import type { ToolId } from '../media';
import type { Package } from './catalog';
import {
  checkPackage,
  download,
  InstallationError,
  partialPath,
  retained,
  unpack,
  type TransferSource,
} from './download';
import { localPaths, pathsFor, probe } from './probe';
import type { LocalMedia } from './process';

export type Installation = {
  identity: string;
  directory: string;
  version: string;
};
export type Installations = Partial<Record<ToolId, Installation[]>>;

export function identity(pkg: Package) {
  return digest(
    pkg.assets
      .flatMap((a) => a.files.map(({ name, sha256 }) => [name, sha256]))
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
}
export class Installer {
  readonly root: string;
  readonly downloads: string;
  readonly scratch: string;
  readonly transfer: TransferSource;
  constructor(root: string, transfer: TransferSource) {
    this.root = root;
    this.downloads = privateRoot(safePath(root, 'downloads'));
    this.scratch = privateRoot(safePath(root, 'scratch'));
    this.transfer = transfer;
    for (const name of readdirSync(this.scratch)) {
      if (/^[a-zA-Z0-9_-]+(?:\.wav)?$/.test(name))
        rmSync(safePath(this.scratch, name), { recursive: true, force: true });
    }
  }
  retained(pkg: Package) {
    return pkg.assets.reduce((n, a) => n + retained(this.downloads, a), 0);
  }
  private async verify(
    pkg: Package,
    dir: string,
    paths: LocalMedia,
    signal: AbortSignal,
  ) {
    const files = pathsFor(pkg.toolId, dir);
    const selected = { ...paths, ...files };
    const version = await probe(pkg.toolId, selected, this.scratch, signal);
    if (pkg.toolId === 'yt-dlp' && version !== pkg.version)
      throw new InstallationError('PROBE_FAILED');
    if (pkg.toolId === 'stt-runtime' && paths.model)
      await probe('stt-model', selected, this.scratch, signal);
    return files;
  }
  async restore(
    id: ToolId,
    packages: Package[],
    saved: Installation[] | undefined,
    overrides: LocalMedia,
    paths: LocalMedia,
    signal: AbortSignal,
  ) {
    const local = localPaths(overrides, id);
    if (local) {
      try {
        const version = await probe(
          id,
          { ...paths, ...local },
          this.scratch,
          signal,
        );
        return { files: local, version: 'local ' + version };
      } catch {
        signal.throwIfAborted();
      }
    }

    const directories = existsSync(this.root)
      ? readdirSync(this.root).filter((name) => name.startsWith(id + '-'))
      : [];
    const candidates =
      saved ??
      packages.flatMap((pkg) =>
        directories.map((directory) => ({
          identity: identity(pkg),
          version: pkg.version,
          directory,
        })),
      );
    for (const entry of candidates) {
      const pkg = packages.find((p) => identity(p) === entry.identity);
      if (!pkg || !entry.directory.startsWith(id + '-')) continue;
      try {
        const dir = safePath(this.root, entry.directory);
        if (!existsSync(dir)) continue;
        await checkPackage(dir, pkg, signal);
        const files = await this.verify(pkg, dir, paths, signal);
        return {
          files,
          version: pkg.version,
          entry: { ...entry, version: pkg.version },
        };
      } catch {
        signal.throwIfAborted();
      }
    }
  }
  async install(
    pkg: Package,
    paths: LocalMedia,
    signal: AbortSignal,
    progress: (bytes: number) => void,
    verifying: () => void,
    activate: (entry: Installation, files: LocalMedia) => void,
  ) {
    const stage = privateRoot(safePath(this.scratch, randomUUID()));
    try {
      for (const asset of pkg.assets) {
        const other = this.retained(pkg) - retained(this.downloads, asset);
        let last = 0;
        await download(this.downloads, asset, this.transfer, signal, (n) => {
          if (Date.now() - last < 250) return;
          last = Date.now();
          progress(other + n);
        });
        progress(other + asset.bytes);
      }
      verifying();
      for (const asset of pkg.assets)
        await unpack(this.downloads, stage, asset, signal);
      await this.verify(pkg, stage, paths, signal);
      signal.throwIfAborted();
      const key = identity(pkg);
      const name = pkg.toolId + '-' + key.slice(0, 32);

      const directory = existsSync(safePath(this.root, name))
        ? name + '-' + randomUUID()
        : name;
      const destination = safePath(this.root, directory);
      await rename(stage, destination);
      try {
        signal.throwIfAborted();
        activate(
          { directory, identity: key, version: pkg.version },
          pathsFor(pkg.toolId, destination),
        );
      } catch (error) {
        await rm(destination, { recursive: true, force: true });
        throw error;
      }
      for (const asset of pkg.assets)
        await rm(partialPath(this.downloads, asset), { force: true }).catch(
          () => {},
        );
    } finally {
      await rm(stage, { recursive: true, force: true });
    }
  }
}
