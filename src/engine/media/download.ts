import { createHash } from 'node:crypto';
import {
  constants,
  createReadStream,
  createWriteStream,
  existsSync,
  lstatSync,
} from 'node:fs';
import {
  chmod,
  copyFile,
  open,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { dirname } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';
import { extract } from 'tar-stream';
import unbzip2 from 'unbzip2-stream';
import { unzipSync } from 'fflate';
import { privateRoot, safePath } from '../artifacts/files';
import { streamURL } from '../providers/network';
import { hosts, type Asset, type InstalledFile, type Package } from './catalog';
import type { InstallJob } from '../media';

type Failure = NonNullable<InstallJob['issue']>;
export class InstallationError extends Error {
  readonly code: Failure['code'];
  constructor(code: Failure['code']) {
    super(code);
    this.code = code;
  }
}
export function failure(error: unknown, toolId?: Failure['toolId']): Failure {
  const code =
    error instanceof InstallationError
      ? error.code
      : (error as NodeJS.ErrnoException)?.code === 'ENOSPC'
        ? 'DISK_FULL'
        : 'NETWORK';
  const messages = {
    NETWORK: 'The download was interrupted. Check the connection and resume.',
    DISK_FULL: 'Free some storage space to complete the installation.',
    INTEGRITY:
      'The downloaded file did not match the expected release. Download it again.',
    PROBE_FAILED:
      'The installed tool did not pass its startup check. The previous working version was kept.',
    UNSUPPORTED_PLATFORM:
      'Media tools support Linux x64, Windows x64 and Intel or Apple silicon Macs.',
  };
  return {
    code,
    toolId,
    safeMessage: messages[code],
    retryable: code !== 'UNSUPPORTED_PLATFORM',
  };
}
export type TransferSource = (
  asset: Asset,
  offset: number,
  signal: AbortSignal,
) => Promise<{ body: Readable; start: number }>;
export const githubTransfer: TransferSource = async (asset, offset, signal) => {
  const { response } = await streamURL(asset.url, signal, {
    allowedHosts: hosts,
    range: offset || undefined,
  });
  const start = response.statusCode === 206 ? offset : 0;
  if (
    (response.statusCode === 206 &&
      response.headers['content-range'] !==
        `bytes ${start}-${asset.bytes - 1}/${asset.bytes}`) ||
    (response.headers['content-length'] &&
      Number(response.headers['content-length']) !== asset.bytes - start)
  ) {
    response.destroy();
    throw new InstallationError('INTEGRITY');
  }
  return { body: response, start };
};
export function partialPath(downloads: string, asset: Asset) {
  return safePath(downloads, asset.sha256 + '.part');
}
export function retained(downloads: string, asset: Asset) {
  const file = partialPath(downloads, asset);
  if (!existsSync(file)) return 0;
  const st = lstatSync(file);
  return st.isFile() && st.size <= asset.bytes ? st.size : 0;
}
export async function checkFile(
  file: string,
  expected: { sha256: string; bytes: number },
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const fh = await open(
    file,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = await fh.stat();
    if (!stat.isFile() || stat.size !== expected.bytes)
      throw new InstallationError('INTEGRITY');
    const hash = createHash('sha256');
    for await (const chunk of fh.createReadStream({
      autoClose: false,
      signal,
      highWaterMark: 512 * 1024,
    }))
      hash.update(chunk);
    if (hash.digest('hex') !== expected.sha256)
      throw new InstallationError('INTEGRITY');
  } finally {
    await fh.close();
  }
}

export async function download(
  downloads: string,
  asset: Asset,
  source: TransferSource,
  signal: AbortSignal,
  progress: (bytes: number) => void,
) {
  const path = partialPath(downloads, asset);
  const offset = retained(downloads, asset);
  if (offset === asset.bytes) return;
  const timeout = AbortSignal.timeout(30 * 60 * 1000);
  const combined = AbortSignal.any([signal, timeout]);
  try {
    const { body, start } = await source(asset, offset, combined);
    try {
      if (start !== 0 && start !== offset)
        throw new InstallationError('INTEGRITY');
      combined.throwIfAborted();
      const fh = await open(
        path,
        constants.O_WRONLY |
          constants.O_NOFOLLOW |
          constants.O_CREAT |
          (start ? constants.O_APPEND : constants.O_TRUNC),
        0o600,
      );
      try {
        let written = start;
        if ((await fh.stat()).size !== start)
          throw new InstallationError('INTEGRITY');
        for await (const chunk of body) {
          combined.throwIfAborted();
          if (
            !(chunk instanceof Uint8Array) ||
            written + chunk.length > asset.bytes
          )
            throw new InstallationError('INTEGRITY');
          await fh.writeFile(chunk);
          written += chunk.length;
          progress(written);
        }
        if (written !== asset.bytes) throw new InstallationError('NETWORK');
      } finally {
        try {
          await fh.sync();
        } finally {
          await fh.close();
        }
      }
    } finally {
      body.destroy();
    }
  } catch (error) {
    if (error instanceof InstallationError && error.code === 'INTEGRITY')
      await rm(path, { force: true });
    throw error;
  }
}

const destination = (dir: string, file: InstalledFile) =>
  safePath(dir, ...file.name.split('/'));
async function unpackTar(
  path: string,
  dir: string,
  asset: Asset,
  signal: AbortSignal,
) {
  const tar = extract();
  const wanted = new Map(asset.files.map((f) => [f.member, f]));
  tar.on('entry', (header, stream, next) => {
    const file = wanted.get(header.name);
    if (!file) {
      stream.on('end', next);
      stream.resume();
      return;
    }
    if (header.type !== 'file' || header.size !== file.bytes) {
      tar.destroy(new InstallationError('INTEGRITY'));
      return;
    }
    wanted.delete(header.name);
    const name = destination(dir, file);
    privateRoot(dirname(name));
    pipeline(stream, createWriteStream(name, { flags: 'wx', mode: 0o600 }), {
      signal,
    }).then(
      () => next(),
      () => tar.destroy(new InstallationError('INTEGRITY')),
    );
  });
  await pipeline(createReadStream(path), unbzip2(), tar, { signal });
  if (wanted.size) throw new InstallationError('INTEGRITY');
}

export async function unpack(
  downloads: string,
  dir: string,
  asset: Asset,
  signal: AbortSignal,
) {
  const path = partialPath(downloads, asset);
  try {
    await checkFile(path, asset, signal);
    const first = asset.files[0];
    const target = destination(dir, first);
    switch (asset.type) {
      case 'plain':
        await copyFile(path, target, constants.COPYFILE_EXCL);
        break;
      case 'gz':
        await pipeline(
          createReadStream(path),
          createGunzip(),
          createWriteStream(target, { flags: 'wx', mode: 0o600 }),
          { signal },
        );
        break;
      case 'zip': {
        const files = unzipSync(await readFile(path, { signal }), {
          filter: (f) =>
            f.name === first.member && f.originalSize === first.bytes,
        });
        const data = files[first.member!];
        if (!data || data.length !== first.bytes)
          throw new InstallationError('INTEGRITY');
        await writeFile(target, data, { flag: 'wx', mode: 0o600, signal });
        break;
      }
      case 'tar.bz2':
        await unpackTar(path, dir, asset, signal);
        break;
    }
    for (const file of asset.files) {
      const name = destination(dir, file);
      await checkFile(name, file, signal);
      await chmod(name, file.executable ? 0o700 : 0o600);
      const fh = await open(name, 'r+');
      try {
        await fh.sync();
      } finally {
        await fh.close();
      }
    }
  } catch (error) {
    signal.throwIfAborted();
    if ((error as NodeJS.ErrnoException)?.code === 'ENOSPC') throw error;
    await rm(path, { force: true });
    throw new InstallationError('INTEGRITY');
  }
}

export async function checkPackage(
  dir: string,
  pkg: Package,
  signal: AbortSignal,
) {
  for (const asset of pkg.assets)
    for (const file of asset.files)
      await checkFile(destination(dir, file), file, signal);
}
