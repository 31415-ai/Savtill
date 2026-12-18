import {
  type Document,
  type Fragment,
  type Passage,
  locate,
  documents,
  readDocument,
  setIncluded,
} from '../artifacts/documents';
import { estimateTokens, IMAGE_TOKENS } from '../runs/scheduler';
import { imageBytes, type Size } from '../providers/request-size';
import type { RunContext } from '../runs/context';
import type { ImagePart } from '../providers/subq';
import type { Library } from '../db/library';
import { Problem, type Candidate } from '../runs/state';
import type { RunId, SourceKind } from '../types';
import { sha256 } from '../artifacts/files';

const prefixes: Record<SourceKind, string> = {
  paper: 'P',
  web: 'W',
  video: 'V',
  audio: 'A',
  document: 'D',
  image: 'I',
};
export const textFor = (doc: Document) => {
  const row = doc.candidate;
  const s = row.public;
  const label = s.label ?? prefixes[s.kind] + '001';

  const origin = row.fileId
    ? 'user attachment | '
    : row.via.includes('provided')
      ? 'user reference | '
      : '';
  return (
    '=== ' +
    label +
    ' | ' +
    origin +
    s.title +
    (row.date ? ' (' + row.date + ')' : '') +
    (row.version && !row.fileId ? ' ' + row.version : '') +
    '\n' +
    doc.passages
      .map((p) => '[' + label + ' ' + p.locator + '] ' + p.text)
      .join('\n')
  );
};
export function corpusText(docs: Document[]) {
  return '<corpus>\n' + docs.map(textFor).join('\n\n') + '\n</corpus>\n\n';
}
export function labelDocuments<T extends Pick<Document, 'candidate'>>(
  docs: T[],
  preserve = false,
) {
  const sorted = [...docs].sort(
    (a, b) =>
      (a.candidate.date ?? '').localeCompare(b.candidate.date ?? '') ||
      a.candidate.canonical.localeCompare(b.candidate.canonical),
  );
  const seen = new Set<string>();
  for (const d of sorted) {
    const s = d.candidate.public;
    if (
      preserve &&
      s.label &&
      /^[PWVDAI]\d{3,4}$/.test(s.label) &&
      !seen.has(s.label)
    )
      seen.add(s.label);
    else s.label = null;
  }
  const n = new Map<string, number>();
  for (const { candidate } of sorted) {
    const s = candidate.public;
    if (s.label) continue;
    const prefix = prefixes[s.kind];
    let serial = n.get(prefix) ?? 0;
    let value: string;
    do {
      value = prefix + String(++serial).padStart(3, '0');
    } while (seen.has(value));
    n.set(prefix, serial);
    seen.add(value);
    s.label = value;
  }
  return sorted;
}

const visualLabel = (doc: Document, p: Passage) =>
  'Visual evidence for [' + doc.candidate.public.label + ' ' + p.locator + ']';

function price(doc: Document, imageSize: (id: string) => number): Size {
  const text = '\n\n' + textFor(doc);
  let tokens = estimateTokens(text),
    bytes = Buffer.byteLength(JSON.stringify(text)) - 2;
  for (const p of doc.passages) {
    if (!p.assetId) continue;
    bytes += imageBytes(visualLabel(doc, p), imageSize(p.assetId));
    tokens += IMAGE_TOKENS;
  }
  return { tokens, bytes };
}

export function measure(candidate: Candidate, fragments: Fragment[]): Size {
  const images = new Map<string, number>();
  const passages = fragments.map(({ image, ...passage }) => {
    if (!image) return passage;
    images.set(passage.locator, image.length);
    return { ...passage, assetId: passage.locator };
  });
  return price({ candidate, passages }, (id) => images.get(id) ?? 0);
}
const fingerprint = (doc: Document) =>
  sha256(doc.passages.map((p) => p.text + ' ' + (p.assetId ?? '')).join('\n'));

function withoutAppendix(doc: Document) {
  if (required(doc.candidate)) return doc;
  const body = doc.passages.filter((p) => !p.appendix);
  return body.length && body.length !== doc.passages.length
    ? { ...doc, passages: body }
    : doc;
}

export const required = (c: Candidate) => c.public.pinned || !!c.manual;
export const readingOrder = (a: Candidate, b: Candidate) =>
  Number(required(b)) - Number(required(a)) || a.rank - b.rank;

type Source = { candidate: Candidate; passages: Passage[] | (() => Passage[]) };
function materialize(source: Source): Document {
  const { candidate, passages } = source;
  return {
    candidate,
    passages: typeof passages === 'function' ? passages() : passages,
  };
}

export function chooseDocuments(
  input: Source[],
  imageSize: (id: string) => number,
  budget: Size,
) {
  const seen = new Set<string>(),
    omitted: Candidate[] = [],
    kept: Document[] = [];
  const appendices: { source: Source; index: number; extra: Size }[] = [];
  let tokens = 0,
    bytes = 0;
  function take(size: Size) {
    if (
      tokens + size.tokens > budget.tokens ||
      bytes + size.bytes > budget.bytes
    )
      return false;
    tokens += size.tokens;
    bytes += size.bytes;
    return true;
  }

  const sorted = [...input].sort((a, b) =>
    readingOrder(a.candidate, b.candidate),
  );
  for (const source of sorted) {
    const doc = materialize(source);
    const c = doc.candidate;
    const digest = fingerprint(doc);
    if (seen.has(digest) && !required(c)) {
      c.public.why = 'Same content as a higher ranked source.';
      omitted.push(c);
      continue;
    }
    const core = withoutAppendix(doc);
    const size = price(core, imageSize);
    if (!take(size)) {
      if (required(c))
        throw new Problem(
          'BUDGET_EXCEEDED',
          'The selected materials exceed the single-request limit. Remove a large source or provide a shorter version.',
          { sourceId: c.public.sourceId },
        );
      c.public.why = 'Outside the model input limit.';
      omitted.push(c);
      continue;
    }
    seen.add(digest);
    if (core !== doc) {
      const full = price(doc, imageSize);
      appendices.push({
        source,
        index: kept.length,
        extra: {
          tokens: full.tokens - size.tokens,
          bytes: full.bytes - size.bytes,
        },
      });
    }
    kept.push(core);
  }
  if (!kept.length)
    throw new Problem(
      'NO_SOURCES',
      'No complete source fits in a model request.',
    );

  for (const { source, index, extra } of appendices) {
    if (take(extra)) kept[index] = materialize(source);
    else
      source.candidate.public.why =
        'Main text included. The appendix exceeded the input limit.';
  }
  return { documents: kept, omitted, tokens, bytes };
}

export function prepareCorpus(ctx: RunContext, budget: Size) {
  const { library, runId } = ctx;
  const all = library
    .candidates(runId, true)
    .filter(
      (c) => c.public.status === 'available' || c.public.status === 'included',
    )
    .map((candidate) => ({
      candidate,
      passages: () =>
        readDocument(library, runId, candidate.public.sourceId).passages,
    }));
  if (!all.length)
    throw new Problem(
      'NO_SOURCES',
      'None of the selected sources could be read. Retry the failed sources or supply a file.',
    );
  const selected = labelDocuments(all, true);
  const choice = chooseDocuments(
    selected,
    (id) => library.artifact(id, runId).size,
    budget,
  );
  const docs = labelDocuments(choice.documents, true);
  const manifest = library.files.prepare(
    runId,
    'research',
    JSON.stringify({
      format: 1,
      estimatedTokens: choice.tokens,
      bytes: choice.bytes,
      sources: docs.map((d) => ({
        id: d.candidate.public.sourceId,
        label: d.candidate.public.label,
        hash: sha256(textFor(d)),
        locations: d.passages.map((p) => [p.locator, p.assetId]),
      })),
    }),
  );
  ctx.edit(
    (w) => {
      for (const c of choice.omitted) {
        c.public.status = 'excluded';
        c.public.selected = false;
        c.public.label = null;
        library.saveCandidate(runId, c);
      }
      setIncluded(library, runId, docs);
      library.register(manifest);
      library.counts(w);
      w.inputEstimate = choice.tokens;
      w.prepared = true;
      w.phase = 'compose';
    },
    ['sources'],
  );
}

export class Corpus {
  readonly docs: Document[];
  readonly index;
  private readonly library: Library;
  private readonly runId: RunId;
  private text?: string;
  private images?: ImagePart[];
  constructor(library: Library, runId: RunId, docs?: Document[]) {
    this.library = library;
    this.runId = runId;
    this.docs = docs ?? labelDocuments(documents(library, runId), true);
    this.index = locate(this.docs);
  }
  get count() {
    return this.docs.length;
  }
  get content() {
    this.text ??= corpusText(this.docs);
    return this.text;
  }
  get visual() {
    this.images ??= this.docs.flatMap((d) =>
      d.passages.flatMap((p) => this.image(d, p)),
    );
    return this.images;
  }

  prompt(task: string) {
    return {
      content: this.content + task,
      corpusLength: this.content.length,
      images: this.visual,
      sourceCount: this.count,
    };
  }
  subset(labels: Set<string>) {
    const docs = this.docs.filter((d) => labels.has(d.candidate.public.label!));
    return docs.length === this.count
      ? this
      : new Corpus(this.library, this.runId, docs);
  }
  private image(doc: Document, p: Passage): ImagePart[] {
    if (!p.assetId) return [];
    const artifact = this.library.artifact(p.assetId, this.runId);
    return [
      {
        label: visualLabel(doc, p),
        data: this.library.files.read(artifact),
        mediaType: 'image/jpeg',
      },
    ];
  }
}
