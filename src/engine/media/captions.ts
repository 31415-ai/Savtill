import { oneLine, type Fragment } from '../artifacts/documents';
import { Problem, type Candidate } from '../runs/state';
import { extension } from '../artifacts/attachments';

const media = (c: Candidate) =>
  c.public.kind === 'audio' || c.public.kind === 'video';
export function associated(source: Candidate, selected: Candidate[]) {
  const subtitles = selected.filter(
    (c) => c.fileId && ['srt', 'vtt'].includes(extension(c.public.title)),
  );
  const files = selected.filter((c) => media(c) && c.public.pinned);
  const stem = (name: string) =>
    name
      .replace(/\.[^.]+$/, '')
      .replace(/\.(?:en|ko|ja|es|de|fr|zh)(?:-[A-Za-z]+)?$/i, '')
      .toLowerCase();
  return (
    subtitles.find(
      (s) =>
        stem(s.public.title) === stem(source.public.title) ||
        (source.videoId && s.public.title.includes(source.videoId)),
    ) ??
    (source.public.pinned && files.length === 1 && subtitles.length === 1
      ? subtitles[0]
      : undefined)
  );
}

export type Cue = { startMs: number; endMs: number; text: string };

export function publicExcerpts(cues: Cue[]) {
  const text = cues.map((c) => c.text).join(' ');
  if (text.length <= 12_000) return text;
  const spans: string[] = [];
  for (let i = 0; i < 20; i++) {
    const offset = Math.floor((i * (text.length - 550)) / 19);
    let chunk = text.slice(offset, offset + 550);
    if (offset && text[offset - 1] !== ' ')
      chunk = chunk.replace(/^\S{1,80}\s/u, '');
    if (i < 19 && text[offset + 550] !== ' ')
      chunk = chunk.replace(/\s\S{1,80}$/u, '');
    spans.push(chunk.toWellFormed());
  }
  return spans.join(' […] ');
}
const stamp = /^(?:(\d{1,3}):)?([0-5]?\d):([0-5]\d)(?:[.,](\d{1,3}))?$/;
function milliseconds(label: string) {
  const m = stamp.exec(label);
  if (!m) return NaN;
  return (
    (Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 1000 +
    Number((m[4] ?? '').padEnd(3, '0'))
  );
}
export function timestamp(ms: number) {
  return (
    Math.floor(ms / 60000) +
    ':' +
    String(Math.floor(ms / 1000) % 60).padStart(2, '0')
  );
}
const entities: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  lrm: '',
  rlm: '',
};
function clean(text: string) {
  return oneLine(
    text
      .replace(
        /<(?:\/?(?:c|i|b|u|v|ruby|rt|lang|font)(?:[. \t][^>\n]{0,180})?|[\d.:]+)>/gi,
        '',
      )
      .replace(
        /&([a-z]{2,6}|#x[\da-f]{1,6}|#\d{1,7});/gi,
        (original, item: string) => {
          if (item[0] !== '#') return entities[item] ?? original;
          const n =
            item[1] === 'x'
              ? parseInt(item.slice(2), 16)
              : Number(item.slice(1));
          return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
        },
      ),
  );
}
export function parseCaptions(data: string): Cue[] {
  if (data.length > 24 * 1024 * 1024)
    throw new Problem('BUDGET_EXCEEDED', 'The caption track is too large.');
  const cues: Cue[] = [];
  const add = (startMs: number, endMs: number, value: string) => {
    if (
      !Number.isFinite(startMs) ||
      !Number.isFinite(endMs) ||
      startMs < 0 ||
      endMs <= startMs
    )
      return;
    const text = clean(value);
    const previous = cues.at(-1);
    if (!text) return;
    if (previous && previous.text === text && startMs <= previous.endMs + 120) {
      previous.endMs = Math.max(previous.endMs, endMs);
      return;
    }
    cues.push({ startMs: Math.round(startMs), endMs: Math.round(endMs), text });
  };
  const body = data
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .trim();
  if (body.startsWith('{')) {
    const json = JSON.parse(body) as {
      events?: {
        tStartMs?: number;
        dDurationMs?: number;
        segs?: { utf8?: string }[];
      }[];
    };
    for (const event of json.events ?? []) {
      if (!event.segs || typeof event.tStartMs !== 'number') continue;
      add(
        event.tStartMs,
        event.tStartMs + (event.dDurationMs ?? 2500),
        event.segs.map((s) => s.utf8 ?? '').join(''),
      );
    }
  } else {
    let previousLines: string[] = [];
    for (const block of body.split(/\n[ \t]*\n+/)) {
      if (/^(NOTE|STYLE|REGION)\b/.test(block.trim())) continue;
      const lines = block.split('\n');
      const i = lines.findIndex((l) => l.includes('-->'));
      if (i < 0) continue;
      const pair = lines[i].trim().match(/^(\S+)\s*-->\s*(\S+)/);
      if (!pair) continue;
      const start = milliseconds(pair[1]),
        end = milliseconds(pair[2]);
      const current = lines
        .slice(i + 1)
        .map(clean)
        .filter(Boolean);

      let from = 0;
      if (
        current.length > 1 &&
        previousLines.at(-1) === current[0] &&
        start <= (cues.at(-1)?.endMs ?? 0) + 500
      )
        from = 1;
      add(start, end, current.slice(from).join(' '));
      previousLines = current;
    }
  }
  return cues.sort((a, b) => a.startMs - b.startMs);
}

export function transcript(cues: Cue[], origin: string): Fragment[] {
  const chunks: Fragment[] = [];
  let group: Cue[] = [];
  const flush = () => {
    if (!group.length) return;
    const startMs = group[0].startMs;
    const endMs = group.reduce((n, c) => Math.max(n, c.endMs), startMs);
    const location = { kind: 'time' as const, startMs, endMs };
    const label = timestamp(startMs);
    const locator = 't' + label;
    const text = group.map((c) => c.text).join(' ');
    chunks.push({
      locator,
      location,
      text: '[' + label + '–' + timestamp(endMs) + ', ' + origin + '] ' + text,
    });
    group = [];
  };
  for (const cue of cues) {
    if (group.length && cue.startMs - group[0].startMs >= 45000) flush();
    group.push(cue);
  }
  flush();
  return chunks;
}
