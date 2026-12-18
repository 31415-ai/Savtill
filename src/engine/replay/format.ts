import { parse, printParseErrorCode, type ParseError } from 'jsonc-parser';
import { z } from 'zod';
import type { Fragment } from '../artifacts/documents';
import type { Changed } from '../runs/state';
import type {
  ArticlePart,
  Attachment,
  ReaderState,
  RunView,
  Source,
} from '../types';

export type ReplayView = Omit<
  RunView,
  | 'v'
  | 'runId'
  | 'sessionId'
  | 'turnId'
  | 'seq'
  | 'asOf'
  | 'mode'
  | 'allowed'
  | 'ahead'
  | 'waitingForResponse'
  | 'reader'
  | 'estimate'
> & {
  estimate: Omit<RunView['estimate'], 'asOf'>;
  reader: Omit<ReaderState, 'articleId'> | null;
};
export type ReplaySource = Omit<Source, 'cited'> & {
  rank: number;
  url?: string;
};
export type ReplayCall = {
  operation: string;
  model: string;
  sourceCount: number;
  ms: number;
  status: string;
  input: number | null;
  cached: number | null;
  output: number | null;
  reasoning: number | null;
  estimatedNanoUsd: number | null;
};
export type ReplayPart = Omit<
  ArticlePart,
  'articleId' | 'revision' | 'ordinal'
>;
export type ReplayCommit = {
  view: ReplayView;
  changed: Changed;
  sources?: ReplaySource[];
  calls?: ReplayCall[];
  parts?: ReplayPart[];
  studies?: Record<string, unknown>;
};
export type ReplayDraft = {
  partId: string;
  generation: number;
  position: number;
  markdown: string;
};
export type ReplayEvent =
  | { at: number; commit: ReplayCommit }
  | { at: number; draft: ReplayDraft }
  | { at: number; skip: number };
export type ReplayFile = Pick<Attachment, 'name' | 'kind' | 'bytes'>;
export interface Replay {
  version: 1;
  title: string;
  question: string;
  files?: ReplayFile[];
  passages: Record<string, Fragment[]>;
  events: ReplayEvent[];
}

const location = z.union([
  z.object({
    kind: z.literal('paragraph'),
    locator: z.string(),
    page: z.number().optional(),
  }),
  z.object({
    kind: z.literal('time'),
    startMs: z.number(),
    endMs: z.number().optional(),
    frameId: z.string().optional(),
  }),
  z.object({ kind: z.literal('image'), assetId: z.string() }),
  z.object({ kind: z.literal('rows'), from: z.number(), to: z.number() }),
]);
const fragment = z.object({
  locator: z.string(),
  location,
  text: z.string(),
  appendix: z.boolean().optional(),
});
const at = z.number().int().nonnegative();
const event = z.union([
  z.object({
    at,
    commit: z.looseObject({
      view: z.looseObject({ status: z.string(), stage: z.string() }),
      changed: z.array(z.string()),
    }),
  }),
  z.object({
    at,
    draft: z.object({
      partId: z.string(),
      generation: z.number(),
      position: z.number(),
      markdown: z.string(),
    }),
  }),
  z.object({ at, skip: z.number().int().nonnegative().max(600000) }),
]);
const replay = z.object({
  version: z.literal(1),
  title: z.string().min(1).max(300),
  question: z.string().max(4000),
  files: z
    .array(
      z.object({
        name: z.string().min(1).max(300),
        kind: z.enum(['paper', 'web', 'video', 'document', 'audio', 'image']),
        bytes: z.number().int().nonnegative(),
      }),
    )
    .max(1000)
    .optional(),
  passages: z.record(z.string(), z.array(fragment)),
  events: z.array(event).min(1),
});

export function parseReplay(text: string): Replay {
  const errors: ParseError[] = [];
  const raw: unknown = parse(text, errors, { allowTrailingComma: true });
  if (errors.length)
    throw new Error(
      `REPLAY_SYNTAX ${printParseErrorCode(errors[0].error)} at ${errors[0].offset}`,
    );
  const value = replay.parse(raw);
  let last = 0;
  for (const e of value.events) {
    if (e.at < last) throw new Error('REPLAY_ORDER');
    last = e.at;
  }
  return value as Replay;
}

function duration(ms: number) {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

export function withSkips(events: ReplayEvent[], wait = 500, to = 300) {
  const kept = events.filter((e) => !('skip' in e));
  const out: ReplayEvent[] = [];
  for (const [i, e] of kept.entries()) {
    out.push(e);
    const next = kept[i + 1];
    if (next && next.at - e.at > wait) out.push({ at: e.at, skip: to });
  }
  return out;
}

export function serializeReplay(value: Replay) {
  const lines = [
    '// Savtill replay',
    '{',
    `  "version": 1,`,
    `  "title": ${JSON.stringify(value.title)},`,
    `  "question": ${JSON.stringify(value.question)},`,
    ...(value.files?.length
      ? [`  "files": ${JSON.stringify(value.files)},`]
      : []),
    '  "passages": {',
  ];
  const passages = Object.entries(value.passages);
  for (const [i, [id, list]] of passages.entries())
    lines.push(
      `    ${JSON.stringify(id)}: ${JSON.stringify(list)}${i < passages.length - 1 ? ',' : ''}`,
    );
  lines.push('  },', '  "events": [');
  for (const [i, e] of value.events.entries()) {
    const next = value.events[i + 1];
    if ('skip' in e && next)
      lines.push(`    // Waited ${duration(next.at - e.at)} with nothing new.`);
    lines.push(
      `    ${JSON.stringify(e)}${i < value.events.length - 1 ? ',' : ''}`,
    );
  }
  lines.push('  ]', '}', '');
  return lines.join('\n');
}
