import { clipboard, dialog, shell, type BrowserWindow } from 'electron';
import { randomUUID } from 'node:crypto';
import { isAbsolute } from 'node:path';
import type { DesktopServices } from '../engine/desktop';
import {
  extension,
  fileExtensions,
  fileKind,
} from '../engine/artifacts/formats';
import { saveExport } from './export-file';
import { publicURL, resolvePublic } from '../engine/providers/network';
import type { StudyDocuments } from '../widget/document';
import type { Credentials } from './credentials';
import type { EngineHost } from './engine-host';
import { maxFiles } from '../engine/limits';

type Drop = { paths: string[]; expires: number; owner: number };
export class FileDrops {
  private readonly pending = new Map<string, Drop>();
  register(paths: unknown, owner: number) {
    if (
      !Array.isArray(paths) ||
      !paths.length ||
      paths.length > maxFiles ||
      !paths.every(
        (path) =>
          typeof path === 'string' &&
          path.length <= 8192 &&
          isAbsolute(path) &&
          !path.includes('\0'),
      )
    )
      throw new Error('INVALID_DROP');
    const id = randomUUID();
    this.prune();
    if (this.pending.size >= 16) throw new Error('TOO_MANY_DROPS');
    this.pending.set(id, { owner, paths, expires: Date.now() + 60_000 });
    return id;
  }
  private prune() {
    for (const [id, value] of this.pending)
      if (value.expires < Date.now()) this.pending.delete(id);
  }
  consume(id: string, owner: number) {
    this.prune();
    const drop = this.pending.get(id);
    if (!drop || drop.owner !== owner) throw new Error('DROP_EXPIRED');
    this.pending.delete(id);
    return drop.paths;
  }
  clear() {
    this.pending.clear();
  }
}

export function desktopServices(
  host: EngineHost,
  keys: Credentials,
  frames: StudyDocuments,
  drops: FileDrops,
  firstLaunch: boolean,
  getWindow: () => BrowserWindow,
): DesktopServices {
  return {
    async info() {
      await host.start();
      return {
        protocol: 1,
        platform: process.platform,
        ready: host.available(),
        firstLaunch,
        demos: host.available() ? await host.call('demos') : [],
      };
    },
    keyStatus: () => keys.status(),
    setKey: (input) => keys.set(input),
    clearKey: () => keys.clear(),
    pick: async () => {
      const result = await dialog.showOpenDialog(getWindow(), {
        title: 'Choose research sources',
        properties: ['openFile', 'multiSelections'],
        filters: [
          {
            name: 'Documents, images, captions, audio and video',
            extensions: fileExtensions,
          },
        ],
      });
      return result.canceled ? [] : host.call('stage', result.filePaths);
    },
    claimDrop: (id) =>
      host.call('stage', drops.consume(id, getWindow().webContents.id)),
    fileStatus: (fileIds) => host.call('fileStatus', { fileIds }),
    release: (fileIds) => host.call('release', { fileIds }),
    watchSessions: (signal) => host.watch('sessions', undefined, signal),
    rename: (input) => host.call('rename', input),
    remove: async (input) => {
      const result = await host.call('remove', input);
      frames.clear();
      return result;
    },
    refine: (input) => host.call('refine', input),
    regenerate: (input) => host.call('regenerate', input),
    usage: (runId) => host.call('usage', { runId }),
    retry: (input) => host.call('retry', input),
    resolveTask: (input) => host.call('resolve', input),
    widget: async (input) => frames.issue(await host.call('widget', input)),
    exportArticle: async (input) => {
      const text = await host.call('exportArticle', input);
      if (input.format === 'copy') {
        clipboard.writeText(text);
        return { ok: true };
      }
      const bib = input.format === 'bibtex',
        ext = bib ? 'bib' : 'md';
      const result = await dialog.showSaveDialog(getWindow(), {
        title: 'Export article',
        defaultPath: 'Savtill.' + ext,
        filters: [{ name: bib ? 'BibTeX' : 'Markdown', extensions: [ext] }],
      });
      if (result.canceled || !result.filePath) return { ok: false };
      await saveExport(result.filePath, text);
      return { ok: true };
    },
    saveHtml: async ({ title, html }) => {
      const name = title.replace(/[\\/:*?"<>|]+/g, ' ').trim();
      const result = await dialog.showSaveDialog(getWindow(), {
        title: 'Export article',
        defaultPath: (name.slice(0, 120) || 'Savtill') + '.html',
        filters: [{ name: 'Web page', extensions: ['html'] }],
      });
      if (result.canceled || !result.filePath) return { ok: false };
      await saveExport(result.filePath, html);
      return { ok: true };
    },
    openSource: async (input) => {
      const origin = await host.call('openSource', input);
      if (origin.path) {
        if (!isAbsolute(origin.path) || !fileKind(extension(origin.path)))
          throw new Error('NO_ORIGINAL');
        const error = await shell.openPath(origin.path);
        if (error) throw new Error('SOURCE_VIEWER_UNAVAILABLE');
      } else if (origin.url) {
        const url = publicURL(origin.url);
        await resolvePublic(url);
        await shell.openExternal(url.href, { activate: true });
      } else throw new Error('NO_ORIGINAL');
      return { ok: true };
    },
  };
}
