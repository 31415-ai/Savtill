import type { Candidate } from '../runs/state';
import { uuid } from '../runs/state';
import { oneLine } from '../artifacts/documents';
import { publicURL } from '../providers/network';

const identifier =
  /(?:^|^(?:arxiv|arXiv):\s*)(\d{4}\.\d{4,5}|[a-z][a-z0-9.-]*\/\d{7})(v\d+)?$/i;
export function arxivId(raw: string): string | undefined {
  let id = raw.trim();
  if (/^https?:\/\//i.test(id)) {
    try {
      const url = new URL(id);
      if (
        /^(?:dx\.)?doi\.org$/i.test(url.hostname) &&
        /^\/10\.48550\/arxiv\./i.test(url.pathname)
      )
        return arxivId(url.pathname.slice(1));
      if (
        !/^(?:www\.|export\.)?arxiv\.org$|^ar5iv\.labs\.arxiv\.org$/i.test(
          url.hostname,
        )
      )
        return;
      id = url.pathname
        .replace(/^\/(?:abs|pdf|html)\//, '')
        .replace(/\.pdf$/i, '');
    } catch {
      return;
    }
  }
  id = id.replace(/^10\.48550\/arxiv\./i, '');
  const m = identifier.exec(id);
  return m ? (m[1] + (m[2] ?? '')).toLowerCase() : undefined;
}
export const baseId = (id: string) => id.replace(/v\d+$/, '');
export function youtubeId(raw: string) {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return;
  }
  const host = u.hostname.replace(/^(?:www|m|music)\./, '');
  let id: string | null | undefined;
  if (host === 'youtu.be') id = u.pathname.split('/')[1];
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (u.pathname === '/watch') id = u.searchParams.get('v');
    else id = u.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]{11})/)?.[1];
  }
  return id && /^[\w-]{11}$/.test(id) ? id : undefined;
}
export function doiId(raw: string) {
  const id = raw
    .trim()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\/|^doi:\s*/i, '');
  return /^10\.\d{4,9}\/[^\s<>"\\]+$/i.test(id) ? id.toLowerCase() : undefined;
}
export type RefValues = Partial<Omit<Candidate, 'public'>> & {
  title?: string;
  year?: number;
  via?: string[];
};
export function fromReference(
  raw: string,
  metadata: RefValues = {},
  pinned = false,
): Candidate | undefined {
  let ref = raw.trim();
  if (ref.length > 4096) return;
  if (
    /^(?:(?:www|m|music)\.)?(?:youtu\.be|youtube\.com|youtube-nocookie\.com|arxiv\.org|doi\.org)\//i.test(
      ref,
    )
  )
    ref = 'https://' + ref;
  const doi = doiId(ref);
  const arxiv = arxivId(doi ?? ref);
  const videoId = youtubeId(ref);
  if (arxiv) ref = 'https://arxiv.org/abs/' + arxiv;
  else if (videoId) ref = 'https://www.youtube.com/watch?v=' + videoId;
  else if (doi) ref = 'https://doi.org/' + doi;
  let url: URL;
  try {
    url = publicURL(ref);
  } catch {
    return;
  }
  url.hash = '';
  for (const key of new Set(url.searchParams.keys()))
    if (/^utm_|^(?:fbclid|gclid|si)$/i.test(key)) url.searchParams.delete(key);
  const kind =
    arxiv || doi || /\.pdf$/i.test(url.pathname)
      ? 'paper'
      : videoId
        ? 'video'
        : 'web';
  if (
    !videoId &&
    /(?:^|\.)(?:youtu\.be|youtube\.com|youtube-nocookie\.com)$/i.test(
      url.hostname,
    )
  )
    return;
  const canonical = arxiv
    ? 'arxiv:' + arxiv
    : videoId
      ? 'yt:' + videoId
      : doi
        ? 'doi:' + doi
        : 'web:' + url.href;
  const title =
    oneLine(metadata.title ?? '').slice(0, 500) ||
    (arxiv
      ? 'arXiv ' + arxiv
      : videoId
        ? 'YouTube video ' + videoId
        : doi
          ? 'DOI ' + doi
          : url.hostname + url.pathname.slice(0, 120));
  const year = metadata.year ?? Number(metadata.date?.slice(0, 4));
  return {
    canonical,
    rank: metadata.rank ?? 0,
    url: url.href,
    arxiv,
    doi,
    videoId,
    version: arxiv?.match(/v\d+$/)?.[0],
    abstract: metadata.abstract,
    date: metadata.date,
    duration: metadata.duration,
    via: metadata.via ?? [pinned ? 'provided' : 'web'],
    public: {
      sourceId: uuid('source'),
      kind,
      label: null,
      title,
      selected: pinned,
      pinned,
      recommended: pinned,
      status: 'candidate',
      ...(year >= 1000 && year <= 2200 ? { year } : {}),
      why: pinned ? 'Provided by you' : undefined,
    },
  };
}

export function explicitReferences(text: string) {
  const links = new Map<string, Candidate>();
  for (const match of text.matchAll(
    /(?:https?:\/\/|\b(?:(?:www|m|music)\.)?(?:youtu\.be|youtube\.com|youtube-nocookie\.com|arxiv\.org|doi\.org)\/)[^\s<>"‘’“”]+|(?:arxiv:\s*)?\b\d{4}\.\d{4,5}(?:v\d+)?\b|\b10\.\d{4,9}\/[^\s<>]+/gi,
  )) {
    let value = match[0].replace(/[.,!;:?\]\u3002]+$/gu, '');
    if (value.endsWith(')') && !value.includes('(')) value = value.slice(0, -1);
    if (/^\d{4}\.\d{4,5}$/.test(value) && Number(value.slice(2, 4)) > 12)
      continue;
    const row = fromReference(value, {}, true);
    if (row) links.set(row.canonical, row);
  }
  return [...links.values()];
}
export function bareLink(text: string, sources: Candidate[]) {
  return sources.length === 1 && !!sources[0].url && /^\S+$/u.test(text.trim());
}

export function titleSimilarity(a: string, b: string) {
  const words = (s: string) =>
    new Set(s.toLowerCase().match(/[\p{Letter}\d]{3,}/gu) ?? []);
  const x = words(a),
    y = words(b);
  if (!x.size || !y.size) return 0;
  return [...x].filter((t) => y.has(t)).length / Math.min(x.size, y.size);
}

function same(a: Candidate, b: Candidate) {
  if (a.canonical === b.canonical) return true;
  if (a.arxiv && b.arxiv)
    return (
      baseId(a.arxiv) === baseId(b.arxiv) &&
      (!a.version || !b.version || a.version === b.version)
    );
  if (a.doi && b.doi) return a.doi === b.doi;
  if (
    a.fileId ||
    b.fileId ||
    a.public.kind !== b.public.kind ||
    a.public.pinned ||
    b.public.pinned
  )
    return false;
  return (
    !!a.public.year &&
    a.public.year === b.public.year &&
    a.public.title.length > 25 &&
    oneLine(a.public.title).toLowerCase() ===
      oneLine(b.public.title).toLowerCase()
  );
}

function identities(c: Candidate) {
  const keys = [c.canonical];
  if (c.arxiv) keys.push('arxiv-base:' + baseId(c.arxiv));
  if (c.doi) keys.push('doi-base:' + c.doi);
  if (
    !c.fileId &&
    !c.public.pinned &&
    c.public.year &&
    c.public.title.length > 25
  )
    keys.push(
      [
        'title',
        c.public.kind,
        c.public.year,
        oneLine(c.public.title).toLowerCase(),
      ].join(':'),
    );
  return keys;
}

export class Pool {
  readonly entries: Candidate[];
  readonly history: Array<{ via: string; total: number; fresh: number }>;
  readonly changes = new Set<Candidate>();
  private readonly index = new Map<string, Set<Candidate>>();
  constructor(entries: Candidate[] = [], history: Pool['history'] = []) {
    this.entries = entries;
    this.history = history;
    for (const entry of entries) this.indexEntry(entry);
    this.changes.clear();
  }
  private indexEntry(candidate: Candidate) {
    for (const key of identities(candidate)) {
      const group = this.index.get(key) ?? new Set<Candidate>();
      group.add(candidate);
      this.index.set(key, group);
    }
    this.changes.add(candidate);
  }
  private match(row: Candidate) {
    for (const key of identities(row)) {
      const group = this.index.get(key);
      if (group) for (const c of group) if (same(c, row)) return c;
    }
  }
  add(rows: Candidate[], via: string) {
    let fresh = 0;
    for (const row of rows) {
      const old = this.match(row);
      if (!old) {
        if (this.entries.length >= 3000) break;
        row.rank = this.entries.length;
        if (!row.via.includes(via)) row.via.push(via);
        this.entries.push(row);
        this.indexEntry(row);
        fresh++;
      } else {
        old.via = [...new Set([...old.via, ...row.via, via])];
        if (row.version && !old.version && old.arxiv && row.arxiv) {
          old.version = row.version;
          old.arxiv = row.arxiv;
          old.url = row.url;
          old.canonical = row.canonical;
        }
        if (!old.abstract && row.abstract) {
          old.abstract = row.abstract;
          old.public.title = row.public.title;
          old.public.year = row.public.year;
          old.date = row.date;
        }
        if (row.public.pinned && !old.manual) {
          old.public.pinned = true;
          old.public.selected = true;
          old.public.recommended = true;
        }
        this.indexEntry(old);
      }
    }
    this.history.push({ via, total: rows.length, fresh });
    return fresh;
  }
  get saturated() {
    const recent = this.history.filter((r) => r.total > 0).slice(-3);
    return recent.length === 3 && recent.every((r) => r.fresh / r.total < 0.15);
  }
}
