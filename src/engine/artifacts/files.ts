import { isAttachmentId } from './formats';
import { randomUUID, createHash } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  constants,
  existsSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  realpathSync,
  renameSync,
  statfsSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve, sep } from 'node:path';
import type { RunId } from '../types';
import type { artifacts } from '../db/schema';
import { Problem, diskFull, requireState } from '../runs/state';

export const sha256 = (bytes: string | Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex');

export function digest(value: unknown): string {
  return sha256(
    JSON.stringify(value, (_k, v: unknown) =>
      v && typeof v === 'object' && !Array.isArray(v)
        ? Object.fromEntries(
            Object.entries(v).sort(([a], [b]) => a.localeCompare(b)),
          )
        : v,
    ),
  );
}

export function privateRoot(dir: string) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  requireState(lstatSync(dir).isDirectory(), 'UNSAFE_DIRECTORY');
  chmodSync(dir, 0o700);
  return realpathSync(dir);
}

export function safePath(root: string, ...fields: string[]) {
  let path = root;
  for (const field of fields) {
    requireState(
      /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,200}$/.test(field),
      'UNSAFE_PATH',
    );
    path = join(path, field);
    if (existsSync(path))
      requireState(!lstatSync(path).isSymbolicLink(), 'UNSAFE_PATH');
  }
  requireState(resolve(path).startsWith(root + sep), 'UNSAFE_PATH');
  return path;
}

export function writeAtomic(
  directory: string,
  file: string,
  content: string | Uint8Array,
) {
  const output = safePath(directory, file);
  const tmp = safePath(directory, randomUUID() + '.tmp');
  const fd = openSync(tmp, 'wx', 0o600);
  try {
    writeFileSync(fd, content);
    fsyncSync(fd);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  } finally {
    closeSync(fd);
  }
  try {
    renameSync(tmp, output);

    if (process.platform === 'win32') return;
    const parent = openSync(
      directory,
      constants.O_RDONLY | constants.O_DIRECTORY,
    );
    try {
      fsyncSync(parent);
    } finally {
      closeSync(parent);
    }
  } finally {
    rmSync(tmp, { force: true });
  }
}
export type BlobKind =
  | 'sources'
  | 'research'
  | 'parts'
  | 'articles'
  | 'widgets'
  | 'image';
export type BlobRow = typeof artifacts.$inferSelect;
export class Files {
  readonly root: string;
  private emergency?: number;
  constructor(root: string) {
    this.root = privateRoot(root);
    for (const dir of ['runs', 'files', 'backups', 'tools'])
      privateRoot(safePath(this.root, dir));
  }

  reserveLedgerSpace() {
    const reserve = 2 * 1024 * 1024;
    const fs = statfsSync(this.root);
    if (
      fs.bavail * fs.bsize <
      (this.emergency === undefined ? reserve * 2 : reserve)
    ) {
      this.releaseLedgerSpace();
      throw diskFull();
    }
    if (this.emergency !== undefined) return;
    const path = safePath(this.root, randomUUID() + '.tmp');
    const fd = openSync(path, 'wx', 0o600);
    try {
      rmSync(path);
      writeFileSync(fd, Buffer.alloc(reserve));
      fsyncSync(fd);
      this.emergency = fd;
    } catch (e) {
      closeSync(fd);
      throw e;
    }
  }
  releaseLedgerSpace() {
    if (this.emergency === undefined) return;
    const fd = this.emergency;
    this.emergency = undefined;
    closeSync(fd);
  }
  dir(runId: RunId, kind: BlobKind | 'tmp') {
    const path = safePath(this.root, 'runs', runId, kind);
    mkdirSync(path, { recursive: true, mode: 0o700 });
    return path;
  }
  attachment(fileId: string) {
    requireState(isAttachmentId(fileId), 'INVALID_FILE');
    return safePath(this.root, 'files', fileId);
  }
  prepare(runId: RunId, kind: BlobKind, value: string | Uint8Array): BlobRow {
    const dir = this.dir(runId, kind);
    const digest = sha256(value);
    const size = Buffer.byteLength(value);
    const file =
      digest +
      (kind === 'image' ? '.jpg' : kind === 'sources' ? '.txt' : '.json');
    const path = [kind, file].join('/');
    const id = sha256([runId, path].join('/'));
    const row = {
      id,
      runId,
      kind,
      digest,
      size,
      path,
      createdAt: Date.now(),
      schemaVersion: 1,
    };
    if (existsSync(safePath(dir, file))) {
      try {
        this.read(row);
        return row;
      } catch {}
    }
    writeAtomic(dir, file, value);
    return row;
  }
  path(row: BlobRow) {
    requireState(
      row.schemaVersion === 1 && row.id === sha256(row.runId + '/' + row.path),
      'INVALID_ARTIFACT',
    );
    return safePath(this.root, 'runs', row.runId, ...row.path.split('/'));
  }
  read(row: BlobRow) {
    const fd = openSync(
      this.path(row),
      constants.O_RDONLY | constants.O_NOFOLLOW,
    );
    try {
      const st = fstatSync(fd);
      requireState(st.isFile() && st.size === row.size, 'CHANGED_ARTIFACT');
      const bytes = readFileSync(fd);
      if (sha256(bytes) !== row.digest)
        throw new Problem(
          'INCOMPLETE',
          'A saved file changed. Retry to rebuild the affected step.',
        );
      return bytes;
    } finally {
      closeSync(fd);
    }
  }
  range(row: BlobRow, start: number, end: number, hash: string) {
    requireState(
      start >= 0 &&
        end <= row.size &&
        end > start &&
        end - start <= 2 * 1024 * 1024,
      'INVALID_RANGE',
    );
    const fd = openSync(
      this.path(row),
      constants.O_RDONLY | constants.O_NOFOLLOW,
    );
    try {
      requireState(fstatSync(fd).size === row.size, 'CHANGED_ARTIFACT');
      const bytes = Buffer.alloc(end - start);
      requireState(
        readSync(fd, bytes, 0, bytes.length, start) === bytes.length &&
          sha256(bytes) === hash,
        'CHANGED_ARTIFACT',
      );
      return bytes.toString('utf8');
    } finally {
      closeSync(fd);
    }
  }
}
