import { writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { oneLine, type Fragment } from '../artifacts/documents';
import { normalizeImage } from '../artifacts/image';
import { Problem } from '../runs/state';
import { runTool, type Executables } from './process';
import { speechArgs, wav } from './probe';
import { timestamp, type Cue } from './captions';

const maxSeconds = 8 * 60 * 60;
const settings = [
  '-v',
  'error',
  '-max_alloc',
  '268435456',
  '-protocol_whitelist',
  'file,pipe',
  '-format_whitelist',
  'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,wav,mp3,ogg,aac,flac,mpeg,mpegts',
];
const decoder = ['-nostdin', '-threads', '2', ...settings];
export type DecodeOptions = { cwd: string; signal: AbortSignal };
export type MediaInfo = { duration: number; audio: boolean; video: boolean };
export type Observe = (value: number, total: number) => void;
export async function inspectFile(
  tools: Executables,
  path: string,
  opt: DecodeOptions,
): Promise<MediaInfo> {
  const { stdout } = await runTool(
    tools.ffprobe,
    [
      ...settings,
      '-show_entries',
      'format=duration:stream=codec_type,duration,width,height:stream_disposition=attached_pic',
      '-of',
      'json',
      path,
    ],
    { ...opt, limit: 1024 * 1024, timeout: 30_000 },
  );
  const data = JSON.parse(stdout.toString()) as {
    format?: { duration?: string };
    streams?: {
      codec_type: string;
      duration?: string;
      width?: number;
      height?: number;
      disposition?: { attached_pic?: number };
    }[];
  };
  const streams = data.streams ?? [];
  const audio = streams.some((s) => s.codec_type === 'audio');
  const video = streams.find(
    (s) => s.codec_type === 'video' && !s.disposition?.attached_pic,
  );
  const duration = Number(
    data.format?.duration ?? streams.find((s) => s.duration)?.duration,
  );
  if ((!audio && !video) || !Number.isFinite(duration) || duration <= 0)
    throw new Problem(
      'SOURCE_UNAVAILABLE',
      'No playable media stream was found.',
    );
  if (
    duration > maxSeconds ||
    (video?.width ?? 0) * (video?.height ?? 0) > 4096 * 2304
  )
    throw new Problem(
      'BUDGET_EXCEEDED',
      'Provide a clip up to eight hours long at 4K or below.',
    );
  return { duration, audio, video: !!video };
}

const stride = 64 * 36;
function similar(left: Buffer, right: Buffer, maxFraction: number) {
  let pixels = 0;
  for (let i = 0; i < stride; i++)
    if (Math.abs(left[i] - right[i]) > 28 && ++pixels > maxFraction * stride)
      return false;
  return true;
}
function contrast(frame: Buffer) {
  let sum = 0,
    squared = 0;
  for (const pixel of frame) {
    sum += pixel;
    squared += pixel * pixel;
  }
  return Math.sqrt(Math.max(0, squared / stride - (sum / stride) ** 2));
}
export function selectSlides(data: Buffer, interval: number, limit = 60) {
  const candidates: { frame: Buffer; seconds: number }[] = [];
  const count = Math.floor(data.length / stride);

  const duplicateThreshold = interval <= 1 ? 0.02 : 0.07;
  for (let i = 0; i < count; i++) {
    const frame = data.subarray(i * stride, (i + 1) * stride);
    if (contrast(frame) < 8) continue;
    if (count > 1) {
      const next = i + 1 < count ? i + 1 : i - 1;
      if (
        !similar(frame, data.subarray(next * stride, (next + 1) * stride), 0.02)
      )
        continue;
    }
    if (
      candidates.some((previous) =>
        similar(frame, previous.frame, duplicateThreshold),
      )
    )
      continue;
    candidates.push({ frame, seconds: i * interval });
  }
  const chosen =
    candidates.length <= limit
      ? candidates
      : Array.from(
          { length: limit },
          (_, i) =>
            candidates[
              Math.round((i * (candidates.length - 1)) / Math.max(1, limit - 1))
            ],
        );
  return chosen.map((s) => s.seconds);
}

export async function slides(
  tools: Executables,
  path: string,
  info: MediaInfo,
  opt: DecodeOptions,
  observe: Observe,
): Promise<Fragment[]> {
  const interval =
    info.duration < 8 ? 0.25 : Math.min(5, Math.ceil(info.duration / 120));
  const raw = await runTool(
    tools.ffmpeg,
    [
      ...decoder,
      '-i',
      path,
      '-map',
      '0:V:0',
      '-an',
      '-sn',
      '-dn',
      '-vf',
      'fps=1/' + interval + ':start_time=0:round=up,scale=64:36,format=gray',
      '-f',
      'rawvideo',
      '-threads',
      '1',
      'pipe:1',
    ],
    {
      ...opt,
      limit: Math.ceil((info.duration / interval + 20) * stride),
      timeout: Math.max(60_000, info.duration * 1000),
    },
  );
  const times = selectSlides(raw.stdout, interval);
  const frames: Fragment[] = [];
  observe(0, times.length);
  for (const [i, t] of times.entries()) {
    opt.signal.throwIfAborted();
    const frame = await runTool(
      tools.ffmpeg,
      [
        ...decoder,
        '-ss',
        String(t),
        '-i',
        path,
        '-map',
        '0:V:0',
        '-an',
        '-sn',
        '-dn',
        '-vf',
        "scale='min(1120,iw)':-2",
        '-frames:v',
        '1',
        '-q:v',
        '3',
        '-threads',
        '1',
        '-f',
        'image2pipe',
        '-vcodec',
        'mjpeg',
        'pipe:1',
      ],
      { ...opt, limit: 8 * 1024 * 1024, timeout: 30_000 },
    );
    if (frame.stdout.length) {
      const image = await normalizeImage(frame.stdout, 1120, opt.signal);
      const startMs = Math.round(t * 1000);
      frames.push({
        locator: 'f' + String(i + 1).padStart(3, '0'),
        location: { kind: 'time', startMs },
        text: 'Video frame at ' + timestamp(startMs),
        image,
      });
    }
    observe(i + 1, times.length);
  }
  return frames;
}

type Clip = { path: string; startMs: number; endMs: number };
type Speech = {
  text?: string;
  segment_timestamps?: number[];
  segment_durations?: number[];
  segment_texts?: string[];
};
function speechSegments(result: Speech, clip: Clip): Cue[] {
  const rows: Cue[] = [];
  const times = result.segment_timestamps ?? [],
    durations = result.segment_durations ?? [];
  for (const [i, text] of (result.segment_texts ?? []).entries()) {
    const startMs = clip.startMs + Math.round(times[i] * 1000);
    const endMs = Math.min(
      clip.endMs,
      startMs + Math.round(durations[i] * 1000),
    );
    if (startMs >= clip.startMs && startMs < endMs && oneLine(text))
      rows.push({ startMs, endMs, text: oneLine(text) });
  }
  if (!rows.length && result.text?.trim())
    rows.push({
      startMs: clip.startMs,
      endMs: clip.endMs,
      text: oneLine(result.text),
    });
  return rows;
}
const perSecond = 32000;
function energy(data: Buffer, start: number, length: number) {
  let sum = 0;
  for (let i = start; i + 1 < start + length; i += 2)
    sum += data.readInt16LE(i) ** 2;
  return (sum * 2) / length;
}
export function splitPoint(buffer: Buffer) {
  if (buffer.length <= 28 * perSecond) return buffer.length;
  let best = Number.POSITIVE_INFINITY,
    offset = 28 * perSecond;
  for (
    let at = Math.min(28 * perSecond, (buffer.length - 800) & ~1);
    at >= 23 * perSecond;
    at -= 1600
  ) {
    const power = energy(buffer, at - 800, 1600);
    if (power < best) {
      best = power;
      offset = at;
    }
  }
  return offset;
}
export async function transcribe(
  tools: Executables,
  path: string,
  info: MediaInfo,
  opt: DecodeOptions,
  observe: Observe,
) {
  const clips: Clip[] = [];
  let offset = 0,
    remaining: Buffer = Buffer.alloc(0);
  const seal = (pcm: Buffer) => {
    const startMs = Math.round(offset / 32);
    offset += pcm.length;
    if (pcm.length < 3200 || energy(pcm, 0, pcm.length) < 64) return;
    const file = join(opt.cwd, randomUUID() + '.wav');
    writeFileSync(file, wav(pcm), { flag: 'wx', mode: 0o600 });
    clips.push({ path: file, startMs, endMs: Math.round(offset / 32) });
  };
  await runTool(
    tools.ffmpeg,
    [
      ...decoder,
      '-i',
      path,
      '-map',
      '0:a:0',
      '-vn',
      '-sn',
      '-dn',
      '-ac',
      '1',
      '-ar',
      '16000',
      '-acodec',
      'pcm_s16le',
      '-f',
      's16le',
      'pipe:1',
    ],
    {
      ...opt,
      limit: maxSeconds * perSecond,
      timeout: Math.max(60_000, info.duration * 500),
      onChunk: (data) => {
        remaining = Buffer.concat([remaining, data]);
        while (remaining.length > 28 * perSecond + 1600) {
          const end = splitPoint(remaining);
          seal(remaining.subarray(0, end));
          remaining = remaining.subarray(end);
        }
      },
    },
  );
  if (remaining.length) seal(remaining);
  const cues: Cue[] = [];
  const total = Math.ceil(info.duration);
  observe(0, total);
  for (let i = 0; i < clips.length; i += 4) {
    const batch = clips.slice(i, i + 4);
    const { stdout } = await runTool(
      tools.stt,
      speechArgs(
        tools.model,
        batch.map((c) => c.path),
      ),
      { ...opt, timeout: 6 * 60_000 },
    );
    const segments = stdout
      .toString('utf8')
      .trim()
      .split(/\r?\n/)
      .filter((s) => s.startsWith('{'));
    if (segments.length !== batch.length)
      throw new Problem(
        'SOURCE_UNAVAILABLE',
        'Speech recognition returned an incomplete transcript.',
      );
    for (const [index, clip] of batch.entries()) {
      cues.push(...speechSegments(JSON.parse(segments[index]) as Speech, clip));
      await rm(clip.path, { force: true });
    }
    observe(Math.min(total, Math.ceil(batch.at(-1)!.endMs / 1000)), total);
  }
  return cues;
}
