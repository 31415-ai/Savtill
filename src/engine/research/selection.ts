import { z } from 'zod';
import { inputLimit, requestSize, type Size } from '../providers/request-size';
import { type Candidate, Problem } from '../runs/state';

const id = z.number().int().catch(0).meta({ default: undefined });
export const selectionSchema = z.object({
  keep: z.array(id),
  gaps: z.array(z.string()).catch([]).meta({ default: undefined }),
});
export type Selection = z.infer<typeof selectionSchema>;
export type Ranking = Selection & { held: boolean };
export type Expansion = { before: number; ranked: Ranking };

export function catalogue(rows: Candidate[], more?: Expansion) {
  const prior = new Set(more?.ranked.keep);
  const entries = new Map<number, Candidate>();
  const fixed = new Set<number>();
  for (const [i, row] of rows.entries()) {
    const source = row.public;
    if (row.manual && !source.selected && !source.pinned) continue;
    const id = i + 1;
    if (source.pinned || row.manual) fixed.add(id);
    else if (more && i < more.before && !prior.has(id)) continue;
    entries.set(id, row);
  }
  const cards = Array.from(entries, ([id, row]) => ({
    id,
    kind: row.public.kind,
    title: row.public.title,
    year: row.public.year,
    required: fixed.has(id) || undefined,
    abstract: row.abstract,
  }));
  return { entries, fixed, cards };
}

type Catalogue = ReturnType<typeof catalogue>;
export type SelectionInput = {
  cards: Catalogue['cards'];
  covered?: string[];
};

function excerpt(text: string | undefined, limit: number) {
  if (!text || text.length <= limit) return text;
  if (limit < 5) return;
  const half = Math.floor((limit - 3) / 2);
  const start = text.slice(0, half).replace(/[\uD800-\uDBFF]$/u, '');
  const end = text.slice(half + 3 - limit).replace(/^[\uDC00-\uDFFF]/u, '');
  return start + ' … ' + end;
}

export function selectionContent(
  input: SelectionInput & { request: unknown; scope: unknown },
  instructions: string,
  limit: Size = inputLimit,
) {
  const schema = z.toJSONSchema(selectionSchema, { io: 'input' });
  const fits = (content: string) => {
    const size = requestSize(content, instructions, schema);
    return size.tokens <= limit.tokens && size.bytes <= limit.bytes;
  };
  const full = JSON.stringify(input);
  if (fits(full)) return full;

  const render = (length: number) =>
    JSON.stringify({
      ...input,
      cards: input.cards.map((c) => ({
        ...c,
        abstract: excerpt(c.abstract, length),
      })),
    });
  let low = 0,
    high = Math.max(...input.cards.map((c) => c.abstract?.length ?? 0));
  let best = render(0);
  if (!fits(best))
    throw new Problem(
      'BUDGET_EXCEEDED',
      'The candidate titles exceed the single-request limit.',
    );
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    const content = render(mid);
    if (fits(content)) {
      best = content;
      low = mid;
    } else high = mid;
  }
  return best;
}

export function rank(
  list: Catalogue,
  result?: Selection,
  prior?: Ranking,
): Ranking {
  const keep = new Set(list.fixed);
  let held = keep.size < list.entries.size;
  for (const id of [
    ...(result?.keep ?? []),
    ...(prior?.held ? [] : (prior?.keep ?? [])),
  ]) {
    if (!list.entries.has(id)) continue;
    keep.add(id);
    held = false;
  }
  return {
    keep: [...keep],
    gaps: held ? [] : (result?.gaps ?? []),
    held,
  };
}

export function coverage(list: Catalogue, ranked: Ranking, titlesOnly = false) {
  const selected = new Set(ranked.keep);
  const covered: string[] = [];
  const cards: Catalogue['cards'] = [];
  for (const c of list.cards) {
    if (selected.has(c.id)) covered.push(c.title);
    else cards.push(titlesOnly ? { ...c, abstract: undefined } : c);
  }
  return { covered, cards };
}

export function applyRanking(rows: Candidate[], ranked: Ranking) {
  const keep = new Map(ranked.keep.map((id, index) => [id, index]));
  for (const [i, row] of rows.entries()) {
    const source = row.public;
    const position = keep.get(i + 1);
    source.recommended = position !== undefined;
    if (!row.manual || source.pinned) source.selected = source.recommended;
    row.rank = source.pinned ? i - rows.length : (position ?? i + rows.length);
    if (!row.fileId || source.pinned)
      source.why = source.pinned ? 'Provided by you' : undefined;
  }
}
