import { and, eq, inArray } from 'drizzle-orm';
import type { Library } from '../db/library';
import { locations } from '../db/schema';
import type { Location, RunId } from '../types';
import { type Candidate, found, requireState, Problem } from '../runs/state';
import { sha256 } from './files';

export type Fragment = {
  locator: string;
  location: Location;
  text: string;
  appendix?: boolean;
  image?: Uint8Array;
};
export type Passage = Omit<Fragment, 'image'> & { assetId?: string };
export type Document = { candidate: Candidate; passages: Passage[] };
export type Located = Passage & {
  sourceId: string;
  label: string;
  tag: string;
};
export const normalize = (value: string) =>
  value
    .replace(/\r\n?/g, '\n')
    .normalize('NFC')
    .replaceAll('\u0000', '')
    .trim();
export const oneLine = (value: string) =>
  normalize(value).replace(/\s+/gu, ' ');
export const paragraph = (
  text: string,
  locator: string,
  page?: number,
): Fragment => ({
  locator,
  text,
  location: { kind: 'paragraph', locator, ...(page ? { page } : {}) },
});

export function prepareDocument(
  library: Library,
  runId: RunId,
  candidate: Candidate,
  chunks: Fragment[],
) {
  const output: string[] = [];
  const labels = new Set<string>();
  const { sourceId } = candidate.public;
  let offset = 0;
  const assets = [];
  const rows: Array<typeof locations.$inferInsert> = [];
  for (const chunk of chunks) {
    const text = normalize(chunk.text);
    if (!text) continue;
    requireState(
      /^[a-z][0-9.:_-]{1,32}$/i.test(chunk.locator) ||
        /^sample-\d+$/.test(chunk.locator),
      'INVALID_LOCATOR',
    );
    requireState(!labels.has(chunk.locator), 'DUPLICATE_LOCATOR');
    labels.add(chunk.locator);
    const size = Buffer.byteLength(text);
    if (
      size > 2 * 1024 * 1024 ||
      offset + size > 64 * 1024 * 1024 ||
      rows.length >= 100000
    )
      throw new Problem(
        'BUDGET_EXCEEDED',
        'The source is too large to index. Please supply a smaller section.',
      );
    const asset = chunk.image
      ? library.files.prepare(runId, 'image', chunk.image)
      : undefined;
    if (asset) assets.push(asset);
    const location = structuredClone(chunk.location);
    if (asset) {
      if (location.kind === 'image') location.assetId = asset.id;
      if (location.kind === 'time') location.frameId = asset.id;
    }
    rows.push({
      runId,
      sourceId,
      locator: chunk.locator,
      ordinal: rows.length,
      location,
      start: offset,
      end: offset + size,
      digest: sha256(text),
      appendix: !!chunk.appendix,
      assetId: asset?.id,
    });
    offset += size + 1;
    output.push(text);
  }
  if (!rows.length)
    throw new Problem(
      'SOURCE_UNAVAILABLE',
      'This source contains no readable content.',
    );
  const body = library.files.prepare(runId, 'sources', output.join('\n'));
  return { rows, assets, body, candidate };
}
export function registerDocument(
  library: Library,
  document: ReturnType<typeof prepareDocument>,
) {
  const { rows, assets, body, candidate } = document;
  library.transaction(() => {
    const { runId } = body;
    for (const asset of assets) library.register(asset);
    library.register(body);
    candidate.public.status = 'available';
    library.saveCandidate(runId, candidate, body.id);
    const db = library.db;
    db.delete(locations)
      .where(
        and(
          eq(locations.runId, runId),
          eq(locations.sourceId, candidate.public.sourceId),
        ),
      )
      .run();
    for (let i = 0; i < rows.length; i += 100)
      db.insert(locations)
        .values(rows.slice(i, i + 100))
        .run();
  });
}
export function setIncluded(
  library: Library,
  runId: RunId,
  documents: Document[],
) {
  const db = library.db;
  db.update(locations)
    .set({ included: false })
    .where(eq(locations.runId, runId))
    .run();
  for (const doc of documents) {
    doc.candidate.public.status = 'included';
    library.saveCandidate(runId, doc.candidate);
    for (let i = 0; i < doc.passages.length; i += 500) {
      db.update(locations)
        .set({ included: true })
        .where(
          and(
            eq(locations.runId, runId),
            eq(locations.sourceId, doc.candidate.public.sourceId),
            inArray(
              locations.locator,
              doc.passages.slice(i, i + 500).map((x) => x.locator),
            ),
          ),
        )
        .run();
    }
  }
}
export function readDocument(
  library: Library,
  runId: RunId,
  sourceId: string,
  includedOnly = false,
): Document {
  const row = library.source(runId, sourceId);
  const file = library.artifact(
    found(row.artifactId, 'SOURCE_NOT_READY'),
    runId,
  );
  const bytes = library.files.read(file);
  const entries = library.db
    .select()
    .from(locations)
    .where(
      and(
        eq(locations.runId, runId),
        eq(locations.sourceId, sourceId),
        includedOnly ? eq(locations.included, true) : undefined,
      ),
    )
    .orderBy(locations.ordinal)
    .all();
  const passages = entries.map((entry) => {
    const part = bytes.subarray(entry.start, entry.end);
    requireState(sha256(part) === entry.digest, 'CHANGED_ARTIFACT');
    return {
      locator: entry.locator,
      location: entry.location,
      text: part.toString('utf8'),
      appendix: entry.appendix,
      ...(entry.assetId ? { assetId: entry.assetId } : {}),
    };
  });
  return { candidate: row.details, passages };
}
export function documents(library: Library, runId: RunId, includedOnly = true) {
  return library
    .candidates(runId, true)
    .filter(
      (x) =>
        x.public.status === 'included' ||
        (!includedOnly && x.public.status === 'available'),
    )
    .map((x) => readDocument(library, runId, x.public.sourceId, includedOnly));
}
export function priorFragments(
  library: Library,
  sessionId: string,
  prior: NonNullable<Candidate['previous']>,
  includedOnly = true,
): Fragment[] {
  requireState(
    library.work(prior.runId).view.sessionId === sessionId,
    'SESSION_MISMATCH',
  );
  const doc = readDocument(library, prior.runId, prior.sourceId, includedOnly);
  return doc.passages.map((p) => ({
    text: p.text,
    locator: p.locator,
    location: p.location,
    appendix: p.appendix,
    ...(p.assetId
      ? { image: library.files.read(library.artifact(p.assetId, prior.runId)) }
      : {}),
  }));
}
export function locate(docs: Document[]): Map<string, Located> {
  const result = new Map<string, Located>();
  for (const doc of docs) {
    const { label, sourceId } = doc.candidate.public;
    requireState(label, 'UNLABELED_SOURCE');
    for (const p of doc.passages) {
      const tag = label + ' ' + p.locator;
      requireState(!result.has(tag), 'DUPLICATE_TAG');
      result.set(tag, { ...p, label, sourceId, tag });
    }
  }
  return result;
}
