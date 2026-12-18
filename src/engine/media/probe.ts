import { stat, writeFile, rm } from 'node:fs/promises';
import { isAbsolute, join, dirname, basename } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { ToolId } from '../media';
import { InstallationError } from './download';
import { runTool, type LocalMedia } from './process';
export function speechArgs(dir: string, files: string[]) {
  return [
    '--tokens=' + join(dir, 'base-tokens.txt'),
    '--whisper-encoder=' + join(dir, 'base-encoder.int8.onnx'),
    '--whisper-decoder=' + join(dir, 'base-decoder.int8.onnx'),
    '--whisper-enable-segment-timestamps=true',
    '--num-threads=2',
    '--debug=false',
    ...files,
  ];
}
export function wav(pcm: Buffer) {
  const b = Buffer.alloc(44);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + pcm.length, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(16000, 24);
  b.writeUInt32LE(32000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([b, pcm]);
}
const exe = (name: string) =>
  process.platform === 'win32' ? name + '.exe' : name;
export function pathsFor(id: ToolId, root: string): LocalMedia {
  switch (id) {
    case 'yt-dlp':
      return { youtube: join(root, exe('yt-dlp')) };
    case 'js-runtime':
      return { runtime: join(root, exe('deno')) };
    case 'ffmpeg':
      return {
        ffmpeg: join(root, exe('ffmpeg')),
        ffprobe: join(root, exe('ffprobe')),
      };
    case 'stt-runtime':
      return { stt: join(root, 'bin', exe('sherpa-onnx-offline')) };
    case 'stt-model':
      return { model: root };
  }
}
export function localPaths(
  overrides: LocalMedia,
  id: ToolId,
): LocalMedia | undefined {
  const keys = Object.keys(pathsFor(id, '/')) as Array<keyof LocalMedia>;
  const paths: LocalMedia = {};
  for (const k of keys) {
    let path = overrides[k];
    if (k === 'ffprobe' && !path && overrides.ffmpeg)
      path = join(dirname(overrides.ffmpeg), exe('ffprobe'));
    if (!path || !isAbsolute(path) || path.includes('\0')) return;
    paths[k] = path;
  }
  return paths;
}
export const jsType = (path: string) =>
  /^node(?:js)?(?:-\d+)?(?:\.exe)?$/i.test(basename(path)) ? 'node' : 'deno';
export async function probe(
  id: ToolId,
  paths: LocalMedia,
  cwd: string,
  signal: AbortSignal,
): Promise<string> {
  const check = async (
    file: string | undefined,
    args: string[],
    re: RegExp,
  ) => {
    if (!file || !(await stat(file)).isFile())
      throw new InstallationError('PROBE_FAILED');
    const { stdout, stderr } = await runTool(file, args, {
      cwd,
      signal,
      timeout: 20000,
      limit: 1024 * 1024,
    });
    const value = (stdout.toString('utf8') + '\n' + stderr).match(re);
    if (!value) throw new InstallationError('PROBE_FAILED');
    return value[1];
  };
  try {
    switch (id) {
      case 'yt-dlp':
        return await check(
          paths.youtube,
          ['--ignore-config', '--no-plugin-dirs', '--version'],
          /^(\d{4}\.\d+\.\d+(?:\.\d+)?)/m,
        );
      case 'js-runtime': {
        const version = await check(
          paths.runtime,
          ['--version'],
          jsType(paths.runtime!) === 'node'
            ? /^v(\d+\.\d+\.\d+)/m
            : /^deno (\d+\.\d+\.\d+)/m,
        );
        const [major, minor] = version.split('.').map(Number);
        if (
          jsType(paths.runtime!) === 'node'
            ? major < 22
            : major < 2 || (major === 2 && minor < 3)
        )
          throw new InstallationError('PROBE_FAILED');
        return version;
      }
      case 'ffmpeg': {
        const version = await check(
          paths.ffmpeg,
          ['-version'],
          /^ffmpeg version ([\w.+-]+)/m,
        );
        await check(
          paths.ffprobe,
          ['-version'],
          /^ffprobe version ([\w.+-]+)/m,
        );
        return version;
      }
      case 'stt-runtime':
        return await check(
          paths.stt,
          ['--help'],
          /(whisper-enable-segment-timestamps)/,
        );
      case 'stt-model': {
        if (!paths.stt || !paths.model)
          throw new InstallationError('PROBE_FAILED');
        const path = join(cwd, randomUUID() + '.wav');
        try {
          await writeFile(path, wav(Buffer.alloc(32000)), {
            mode: 0o600,
            flag: 'wx',
          });
          const result = await runTool(
            paths.stt,
            speechArgs(paths.model, [path]),
            { cwd, signal, timeout: 60000 },
          );
          const row = JSON.parse(result.stdout.toString().trim()) as Record<
            string,
            unknown
          >;
          if (typeof row.text !== 'string')
            throw new InstallationError('PROBE_FAILED');
          return 'whisper-base';
        } finally {
          await rm(path, { force: true });
        }
      }
    }
  } catch (error) {
    signal.throwIfAborted();
    if ((error as NodeJS.ErrnoException).code === 'ENOSPC') throw error;
    throw new InstallationError('PROBE_FAILED');
  }
}
