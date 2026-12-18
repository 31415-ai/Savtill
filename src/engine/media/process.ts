import { spawn } from 'node:child_process';
import { isAbsolute, join } from 'node:path';
import { mediaEnvironment } from './environment';
import { Problem, requireState } from '../runs/state';

export interface LocalMedia {
  youtube?: string;
  runtime?: string;
  ffmpeg?: string;
  ffprobe?: string;
  stt?: string;
  model?: string;
}
export type Executables = Required<LocalMedia> & { extractorVersion?: string };
export type RunnerOptions = {
  cwd: string;
  signal: AbortSignal;
  timeout?: number;
  extractorVersion?: string;
  limit?: number;
  onChunk?: (bytes: Buffer) => void;
};
export class ProcessFailure extends Problem {
  constructor(
    code:
      | 'TOOL_OUTDATED'
      | 'SOURCE_UNAVAILABLE'
      | 'TOOL_REQUIRED'
      | 'MEDIA_TIMEOUT'
      | 'DISK_FULL',
    message: string,
    extractorVersion?: string,
  ) {
    super(code, message, extractorVersion ? { extractorVersion } : {});
  }
}
export interface Result {
  stdout: Buffer;
  stderr: string;
}

export function runTool(
  file: string,
  args: string[],
  options: RunnerOptions,
): Promise<Result> {
  const { signal, cwd, limit = 16 * 1024 * 1024, timeout = 60_000 } = options;
  signal.throwIfAborted();
  requireState(isAbsolute(file) && isAbsolute(cwd), 'INVALID_TOOL');
  return new Promise((resolve, reject) => {
    const windows = process.platform === 'win32';
    const child = spawn(file, args, {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
      windowsHide: true,
      detached: !windows,
      env: {
        ...mediaEnvironment(cwd),
        TMPDIR: cwd,
        XDG_CACHE_HOME: cwd,
        XDG_CONFIG_HOME: cwd,
        DENO_DIR: cwd,
        DENO_NO_UPDATE_CHECK: '1',
        LANG: 'C.UTF-8',
        LC_ALL: 'C.UTF-8',
        OMP_NUM_THREADS: '2',
        OPENBLAS_NUM_THREADS: '1',
      },
    });
    let stopped = false;
    let failed: unknown;
    let killDeadline: NodeJS.Timeout | undefined;
    const stop = (error: unknown) => {
      if (stopped) return;
      stopped = true;
      failed = error;
      if (child.pid) {
        if (windows)
          spawn(
            join(process.env.SystemRoot!, 'System32', 'taskkill.exe'),
            ['/PID', String(child.pid), '/T', '/F'],
            { stdio: 'ignore', windowsHide: true },
          ).once('error', () => child.kill('SIGKILL'));
        else {
          try {
            process.kill(-child.pid, 'SIGKILL');
          } catch {
            if (child.exitCode === null && child.signalCode === null)
              child.kill('SIGKILL');
          }
        }
      }
      child.stdout.destroy();
      child.stderr.destroy();
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      // Give the OS a chance to release files before the caller cleans up.
      killDeadline = setTimeout(() => reject(error), 1000);
    };
    const abort = () => stop(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(
      () =>
        stop(
          new ProcessFailure('MEDIA_TIMEOUT', 'The media operation timed out.'),
        ),
      timeout,
    );
    const output: Buffer[] = [];
    let errorText = '',
      total = 0;
    child.stdout.on('data', (chunk: Buffer) => {
      if (stopped) return;
      total += chunk.length;
      if (total > limit) {
        stop(
          new ProcessFailure(
            'SOURCE_UNAVAILABLE',
            'The media output exceeded its processing limit.',
          ),
        );
      } else if (options.onChunk) {
        try {
          options.onChunk(chunk);
        } catch (error) {
          stop(error);
        }
      } else output.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      errorText = (errorText + chunk.toString('utf8')).slice(-64 * 1024);
    });
    child.once('error', () =>
      stop(
        new ProcessFailure(
          'TOOL_REQUIRED',
          'The media program could not be started. Check its installation.',
        ),
      ),
    );
    child.once('close', (code) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      clearTimeout(killDeadline);
      if (stopped) {
        reject(failed);
        return;
      }
      if (code !== 0) {
        if (
          /no space left on device|not enough space on the disk/i.test(
            errorText,
          )
        )
          reject(
            new ProcessFailure(
              'DISK_FULL',
              'Free some storage space before processing this media.',
            ),
          );
        else if (
          /\b(?:sign[ -]?in (?:is )?(?:required|to (?:confirm|verify|view|watch))|login required|private video|members[- ]only|requires authentication)\b/i.test(
            errorText,
          )
        )
          reject(
            new ProcessFailure(
              'SOURCE_UNAVAILABLE',
              'This recording requires sign-in or special access. Attach a copy or transcript you have permission to use.',
            ),
          );
        else if (
          options.extractorVersion &&
          /(?:update|upgrade) (?:to |your )?(?:the latest version|yt-dlp)|outdated|unknown option|unrecognized option|no such option/i.test(
            errorText,
          )
        )
          reject(
            new ProcessFailure(
              'TOOL_OUTDATED',
              'Check for a YouTube extractor update.',
              options.extractorVersion,
            ),
          );
        else if (
          options.extractorVersion &&
          /no supported javascript runtime/i.test(errorText)
        )
          reject(
            new ProcessFailure(
              'TOOL_REQUIRED',
              'Check your JavaScript runtime for YouTube.',
            ),
          );
        else if (/timed out|read timeout/i.test(errorText))
          reject(
            new ProcessFailure('MEDIA_TIMEOUT', 'The media request timed out.'),
          );
        else
          reject(
            new ProcessFailure(
              'SOURCE_UNAVAILABLE',
              'The media could not be read. Check access or attach an accessible copy.',
            ),
          );
        return;
      }
      resolve({ stdout: Buffer.concat(output), stderr: errorText });
    });
  });
}
