import { open, rm } from 'node:fs/promises';
import { constants } from 'node:fs';
import { basename, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { Attachment, SourceKind } from '../types';
import type { Library } from '../db/library';
import { attachments, cleanup } from '../db/schema';
import { requireState, found, uuid, type Candidate } from '../runs/state';
import { oneLine } from './documents';

import { extension, fileKind } from './formats';
import { maxFiles } from '../limits';
export { extension, fileExtensions } from './formats';
const describe: Record<SourceKind, string> = {
  paper: 'PDF text by page',
  document: 'Document text and tables',
  web: 'Readable page text',
  image: 'Image without embedded metadata',
  audio: 'Timestamped transcript',
  video: 'Transcript and selected frames',
};

export function validHeader(ext: string, header: Buffer) {
  const ascii = header.toString('latin1');
  switch (ext) {
    case 'pdf':
      return ascii.slice(0, 1024).includes('%PDF-');
    case 'docx':
      return ascii.startsWith('PK\x03\x04');
    case 'jpg':
    case 'jpeg':
      return ascii.startsWith('\xff\xd8\xff');
    case 'webp':
      return ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WEBP';
    case 'png':
      return ascii.startsWith('\x89PNG\r\n\x1a\n');
    case 'wav':
      return ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WAVE';
    case 'flac':
      return ascii.startsWith('fLaC');
    case 'ogg':
    case 'opus':
      return ascii.startsWith('OggS');
    case 'mp3':
    case 'aac':
      return (
        ascii.startsWith('ID3') ||
        (header[0] === 255 && (header[1] & 224) === 224)
      );
    case 'mov':
    case 'mp4':
    case 'm4v':
    case 'm4a':
      return /^(ftyp|moov|mdat|wide|free)/.test(ascii.slice(4));
    case 'mkv':
    case 'webm':
      return ascii.startsWith('\x1aE\xdf\xa3');
    default:
      return fileKind(ext) === 'document' && !ascii.includes('\0');
  }
}

export class Attachments {
  private readonly library: Library;
  constructor(library: Library) {
    this.library = library;
  }
  async stage(paths: string[]) {
    requireState(paths.length <= maxFiles, 'TOO_MANY_FILES');
    const result: Attachment[] = [];
    for (const path of paths) {
      requireState(isAbsolute(path) && !path.includes('\0'), 'INVALID_PATH');
      const name = oneLine(basename(path))
        .replace(/[\u202a-\u202e\u2066-\u2069]/g, '')
        .slice(0, 255);
      const ext = extension(name);
      const kind = fileKind(ext) ?? 'document';
      const fileId = uuid('file') + (fileKind(ext) ? '.' + ext : '');
      const details: Attachment = {
        fileId,
        name,
        kind,
        bytes: 0,
        state: 'failed',
      };
      const target = this.library.files.attachment(fileId);
      try {
        const input = await open(
          path,
          constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
        );
        try {
          const info = await input.stat();
          requireState(info.isFile(), 'NOT_A_FILE');
          details.bytes = info.size;
          const cap =
            kind === 'video' || kind === 'audio'
              ? 4096
              : kind === 'image'
                ? 32
                : 64;
          const header = Buffer.alloc(Math.min(info.size, 2048));
          await input.read(header, 0, header.length, 0);
          if (
            !info.size ||
            info.size > cap * 1024 * 1024 ||
            !validHeader(ext, header)
          ) {
            details.state = 'unsupported';
            details.coverage =
              info.size > cap * 1024 * 1024
                ? 'Limit per file is ' + cap + ' MiB'
                : 'Unsupported or unreadable file';
          } else {
            const hash = createHash('sha256');
            const output = await open(target, 'wx', 0o600);
            try {
              let size = 0;
              for await (const chunk of input.createReadStream({
                start: 0,
                autoClose: false,
              })) {
                size += chunk.length;
                requireState(size <= info.size, 'SOURCE_CHANGED');
                hash.update(chunk);
                await output.writeFile(chunk);
              }
              requireState(
                size === info.size &&
                  (await input.stat()).mtimeMs === info.mtimeMs,
                'SOURCE_CHANGED',
              );
              await output.chmod(0o400);
              await output.sync();
            } finally {
              await output.close();
            }
            details.state = 'ready';
            details.coverage = describe[kind];
            this.library.db
              .insert(attachments)
              .values({
                id: fileId,
                details,
                digest: hash.digest('hex'),
                createdAt: Date.now(),
              })
              .run();
          }
        } finally {
          await input.close();
        }
      } catch {
        await rm(target, { force: true });
        details.state = 'failed';
        details.coverage = 'The file could not be copied into your library.';
      }
      result.push(details);
    }
    return result;
  }
  status(ids: string[]) {
    if (!ids.length) return [];
    const rows = this.library.db
      .select()
      .from(attachments)
      .where(inArray(attachments.id, ids))
      .all();
    return ids.map(
      (id) =>
        found(
          rows.find((x) => x.id === id),
          'FILE_NOT_FOUND',
        ).details,
    );
  }
  release(ids: string[]) {
    this.library.transaction(() => {
      if (!ids.length) return;
      for (const row of this.library.db
        .delete(attachments)
        .where(and(inArray(attachments.id, ids), isNull(attachments.turnId)))
        .returning()
        .all())
        this.library.db
          .insert(cleanup)
          .values({ id: row.id, kind: 'file' })
          .run();
      this.library.after(() => this.library.clean());
    });
    return { ok: true as const };
  }
  claim(ids: string[], turnId: string) {
    requireState(new Set(ids).size === ids.length, 'DUPLICATE_FILE');
    for (const id of ids) {
      const row = found(
        this.library.db
          .select()
          .from(attachments)
          .where(eq(attachments.id, id))
          .get(),
        'FILE_NOT_FOUND',
      );
      requireState(
        (row.turnId === null || row.turnId === turnId) &&
          row.details.state === 'ready',
        'FILE_ALREADY_USED',
      );
      this.library.db
        .update(attachments)
        .set({ turnId })
        .where(eq(attachments.id, id))
        .run();
    }
  }
  row(id: string) {
    return found(
      this.library.db
        .select()
        .from(attachments)
        .where(eq(attachments.id, id))
        .get(),
      'FILE_NOT_FOUND',
    );
  }
  candidate(fileId: string, rank: number): Candidate {
    const { details, digest } = this.row(fileId);
    return {
      canonical: 'file:' + fileId,
      rank,
      via: ['provided'],
      fileId,
      version: digest,
      public: {
        sourceId: uuid('source'),
        kind: details.kind,
        label: null,
        title: details.name,
        selected: true,
        recommended: true,
        pinned: true,
        status: 'candidate',
        why: details.coverage,
      },
    };
  }
}
