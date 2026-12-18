import { XMLParser } from 'fast-xml-parser';
import { load } from 'cheerio/slim';
import type { WebReader } from './network';
import { HttpError } from './network';
import { type Candidate, Problem } from '../runs/state';
import { oneLine, type Fragment } from '../artifacts/documents';
import {
  arxivId,
  baseId,
  fromReference,
  titleSimilarity,
} from '../research/references';
import { pdf, plainText, unreadable } from '../research/documents';
import { parsePage } from '../research/pages';

function str(value: unknown) {
  return typeof value === 'string' ? oneLine(value) : '';
}
function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};
}
function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
const parser = new XMLParser({
  ignoreAttributes: true,
  parseTagValue: false,
  removeNSPrefix: true,
  processEntities: false,
});
export function atom(xml: string): Candidate[] {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml))
    throw new Problem(
      'SOURCE_UNAVAILABLE',
      'External XML declarations are not supported.',
    );
  const doc: unknown = parser.parse(xml);
  const items = record(record(doc).feed).entry;
  const list = items ? (Array.isArray(items) ? items : [items]) : [];
  return list.flatMap((item) => {
    const id = arxivId(str(item.id)),
      title = str(item.title);
    if (!id || !title) return [];
    const decode = (s: string) =>
      load('<p>' + s.replace(/</g, '&lt;') + '</p>')('p').text();
    const candidate = fromReference(id, {
      title: decode(title),
      abstract: decode(str(item.summary)),
      date: str(item.published).slice(0, 10),
      via: ['arXiv'],
    });
    if (!candidate) return [];
    if (str(item.doi)) candidate.doi = str(item.doi);
    return [candidate];
  });
}

function safeQuery(query: string) {
  const q = oneLine(query).slice(0, 360);
  if (
    /https?:\/\/|file:|(?:^|\s)(?:~\/|\/(?:home|Users|tmp|var|root)\/|[A-Z]:\\)|@\w+\.\w+|(?:api[_-]?key|authorization|bearer)\b/i.test(
      q,
    )
  )
    return '';
  return q;
}
export class Papers {
  readonly reader: WebReader;
  constructor(reader: WebReader) {
    this.reader = reader;
  }
  private async api(params: Record<string, string>, signal: AbortSignal) {
    const url = new URL('https://export.arxiv.org/api/query');
    url.search = new URLSearchParams(params).toString();
    return atom(
      (
        await this.reader.fetch(url.href, signal, 10 * 1024 * 1024)
      ).bytes.toString('utf8'),
    );
  }
  async search(query: string, signal: AbortSignal) {
    const q = safeQuery(query);
    if (!q) return [];
    return this.api(
      {
        search_query: /\b(?:ti|abs|all|cat|au):/i.test(q) ? q : 'all:' + q,
        start: '0',
        max_results: '150',
        sortBy: 'relevance',
      },
      signal,
    );
  }
  async lookup(input: string[], signal: AbortSignal) {
    const ids = [
      ...new Set(input.map(arxivId).filter((id): id is string => !!id)),
    ].slice(0, 300);
    const entries: Candidate[] = [];
    for (let i = 0; i < ids.length; i += 80) {
      const batch = ids.slice(i, i + 80);
      const result = await this.api(
        { id_list: batch.join(','), max_results: String(batch.length) },
        signal,
      );
      entries.push(
        ...result.filter((row) =>
          batch.some((id) => id === row.arxiv || baseId(row.arxiv!) === id),
        ),
      );
    }
    return entries;
  }
  async huggingFace(query: string, signal: AbortSignal) {
    const q = safeQuery(query);
    if (!q) return [];
    const response = await this.reader.fetch(
      'https://huggingface.co/api/papers/search?q=' +
        encodeURIComponent(q) +
        '&limit=50',
      signal,
    );
    const result: unknown = JSON.parse(response.bytes.toString('utf8'));
    const ids = (
      Array.isArray(result) ? result : array(record(result).papers)
    ).flatMap((item) => {
      const hit = record(item);
      return [str(record(hit.paper).id) || str(hit.id)];
    });
    return this.lookup(ids, signal);
  }
  async related(
    paper: Candidate,
    signal: AbortSignal,
    direction: 'citing' | 'references',
  ) {
    if (!paper.arxiv) return [];
    let ids: string[] = [];
    if (direction === 'references') {
      const page = await this.reader.fetch(
        'https://arxiv.org/html/' + paper.arxiv,
        signal,
        20 * 1024 * 1024,
      );
      ids = parsePage(page.bytes.toString('utf8'), true).references;
    } else {
      const root = 'https://api.openalex.org/works';
      const work = await this.reader.fetch(
        root + '/https://doi.org/10.48550/arXiv.' + baseId(paper.arxiv),
        signal,
      );
      const id = str(record(JSON.parse(work.bytes.toString('utf8'))).id)
        .split('/')
        .at(-1);
      if (!id || !/^W\d+$/.test(id)) return [];
      const data = await this.reader.fetch(
        root +
          '?filter=cites:' +
          id +
          '&sort=cited_by_count:desc&per_page=100&select=doi',
        signal,
      );
      ids = array(record(JSON.parse(data.bytes.toString('utf8'))).results).map(
        (row) => str(record(row).doi).replace(/^https:\/\/doi\.org\//, ''),
      );
    }
    return this.lookup(ids.slice(0, 100), signal);
  }

  // https://info.arxiv.org/help/bulk_data.html
  private archiveRetryAt = 0;
  private async archived(candidate: Candidate, signal: AbortSignal) {
    const id = candidate.arxiv!;
    if (
      Date.now() < this.archiveRetryAt ||
      !/^\d{4}\.\d{4,5}v[1-9]\d*$/.test(id)
    )
      return;
    const url = `https://storage.googleapis.com/arxiv-dataset/arxiv/arxiv/pdf/${id.slice(0, 4)}/${id}.pdf`;
    try {
      const file = await this.reader.fetch(url, signal, 48 * 1024 * 1024);
      if (file.url !== url || !file.bytes.subarray(0, 1024).includes('%PDF-'))
        return;
      const fragments = await pdf(file.bytes, signal, 'text');
      const front = fragments
        .filter((f) => f.location.kind === 'paragraph' && f.location.page === 1)
        .map((f) => f.text)
        .join(' ');
      const stamp = front.match(/arxiv:\s*(\d{4}\.\d{4,5}v\d+)\b/i)?.[1];
      if (
        stamp
          ? stamp !== id
          : titleSimilarity(candidate.public.title, front) < 0.55
      )
        return;
      if (!fragments.some((f) => f.text.length >= 160)) return;
      candidate.via.push('arXiv dataset PDF');
      candidate.url = 'https://arxiv.org/pdf/' + id;
      return fragments;
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof HttpError) {
        if ([401, 403, 451].includes(error.status))
          this.archiveRetryAt = Infinity;
        else if (
          error.status === 408 ||
          error.status === 429 ||
          error.status >= 500
        )
          this.archiveRetryAt = Date.now() + 60_000;
      }
      return;
    }
  }

  async page(
    candidate: Candidate,
    signal: AbortSignal,
    bulk = false,
  ): Promise<Fragment[]> {
    if (candidate.arxiv) return this.paper(candidate, signal, bulk);
    if (!candidate.url) throw unreadable();
    const response = await this.reader.fetch(
      candidate.url,
      signal,
      candidate.public.kind === 'paper' ? 48 * 1024 * 1024 : 12 * 1024 * 1024,
    );
    if (
      response.mime === 'application/pdf' ||
      response.bytes.subarray(0, 1024).includes('%PDF-')
    ) {
      candidate.public.kind = 'paper';
      return pdf(response.bytes, signal);
    }
    if (response.mime === 'text/plain')
      return plainText(response.bytes.toString('utf8'));
    if (
      response.mime &&
      !['application/xhtml+xml', 'text/html'].includes(response.mime)
    )
      throw unreadable();
    const html = response.bytes.toString('utf8');
    if (candidate.doi) {
      const $ = load(html);
      const pdfUrl = $('meta[name="citation_pdf_url"]').attr('content');
      const actual = $('meta[name="citation_doi"]').attr('content');
      if (actual && actual.toLowerCase() !== candidate.doi.toLowerCase())
        throw unreadable();
      if (pdfUrl) {
        const url = new URL(pdfUrl, response.url);
        const file = await this.reader.fetch(
          url.href,
          signal,
          48 * 1024 * 1024,
        );
        return pdf(file.bytes, signal);
      }
      if (!$('article,main').find('p').length) throw unreadable();
    }
    const page = parsePage(html);
    if (
      candidate.doi &&
      page.fragments.reduce((a, p) => a + p.text.length, 0) < 3000
    )
      throw unreadable();
    if (page.title) candidate.public.title = page.title;
    if (page.date) candidate.date = page.date;
    return page.fragments;
  }
  private async paper(
    candidate: Candidate,
    signal: AbortSignal,
    bulk: boolean,
  ) {
    let id = candidate.arxiv!;
    if (!candidate.version) {
      const resolved = await this.lookup([id], signal).catch((error) => {
        signal.throwIfAborted();
        if (error instanceof HttpError && error.status === 403) throw error;
        return [];
      });
      if (resolved.length) {
        const meta = resolved[0];
        if (
          candidate.abstract &&
          titleSimilarity(candidate.public.title, meta.public.title) < 0.3
        )
          throw unreadable();
        id = meta.arxiv!;
        candidate.public.title = meta.public.title;
        candidate.arxiv = id;
        candidate.version = meta.version;
        candidate.url = meta.url;
      }
    }
    if (bulk) {
      const text = await this.archived(candidate, signal);
      if (text) return text;
    }
    for (const host of ['arxiv.org', 'ar5iv.labs.arxiv.org']) {
      try {
        const response = await this.reader.fetch(
          'https://' + host + '/html/' + id,
          signal,
          24 * 1024 * 1024,
        );
        const actualId = arxivId(response.url);
        const page = parsePage(response.bytes.toString('utf8'), true);
        if (actualId && baseId(actualId) !== baseId(id)) continue;
        if (
          candidate.version &&
          (actualId !== id ||
            (page.version && /v\d+$/.test(page.version) && page.version !== id))
        )
          continue;
        if (
          host === 'ar5iv.labs.arxiv.org' &&
          candidate.version &&
          page.version !== id
        )
          continue;
        if (
          page.title &&
          candidate.abstract &&
          titleSimilarity(candidate.public.title, page.title) < 0.3
        )
          continue;
        if (
          page.title &&
          !(candidate.abstract && candidate.via.includes('arXiv'))
        )
          candidate.public.title = page.title;
        return page.fragments;
      } catch (error) {
        signal.throwIfAborted();
        if (
          error instanceof HttpError &&
          [401, 403, 429, 451].includes(error.status)
        )
          throw error;
      }
    }
    const file = await this.reader.fetch(
      'https://arxiv.org/pdf/' + id,
      signal,
      48 * 1024 * 1024,
    );
    if (candidate.version && arxivId(file.url) !== id) throw unreadable();
    candidate.url = file.url;
    return pdf(file.bytes, signal);
  }
}
