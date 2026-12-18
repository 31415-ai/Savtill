import { and, eq, gte, lte } from 'drizzle-orm';
import type { Library } from '../db/library';
import * as t from '../db/schema';
import type {
  ArticleExport,
  ArticlePart,
  ArticleRef,
  PartRef,
  Position,
  CitationRef,
  Evidence,
  ReaderState,
  RunId,
  Location,
} from '../types';
import type { ExportArticle, OpenSource, WidgetRequest } from '../inputs';
import { found, requireState, type Work } from '../runs/state';
import { type Located } from './documents';
import { digest } from './files';
import { sourceTitle } from '../source-title';
import { asideKind, asideMarkers } from '../asides';

function readablePart(part: ArticlePart, articleTitle?: string): ArticlePart {
  if (part.title && part.title === articleTitle)
    part = { ...part, title: undefined };
  const prose = part.blocks.filter(
    (block) =>
      block.markdown.trim() && !block.markdown.startsWith('<!-- widget:'),
  );
  if (!prose.length || !prose.every((b) => asideKind(b.markdown))) return part;
  return {
    ...part,
    blocks: part.blocks.map((block) => {
      const kind = asideKind(block.markdown);
      return kind
        ? {
            ...block,
            markdown: block.markdown.slice(asideMarkers[kind].length),
          }
        : block;
    }),
  };
}

export class Articles {
  private readonly library: Library;
  constructor(library: Library) {
    this.library = library;
  }
  private get db() {
    return this.library.db;
  }
  lookup(ref: ArticleRef) {
    return found(
      this.db
        .select()
        .from(t.articles)
        .where(
          and(
            eq(t.articles.id, ref.articleId),
            eq(t.articles.revision, ref.revision),
          ),
        )
        .get(),
      'REVISION_NOT_FOUND',
    );
  }
  read(ref: PartRef): ArticlePart {
    const { runId, reader } = this.lookup(ref);
    requireState(
      reader.orderedPartIds.includes(ref.partId),
      'PART_NOT_PUBLISHED',
    );
    const row = found(
      this.db
        .select()
        .from(t.parts)
        .where(
          and(
            eq(t.parts.articleId, ref.articleId),
            eq(t.parts.revision, ref.revision),
            eq(t.parts.partId, ref.partId),
          ),
        )
        .get(),
      'PART_NOT_PUBLISHED',
    );
    return readablePart(
      this.library.json<ArticlePart>(runId, row.artifactId),
      reader.title,
    );
  }
  all(ref: ArticleRef) {
    return this.lookup(ref).reader.orderedPartIds.map((partId) =>
      this.read({ ...ref, partId }),
    );
  }
  savePosition(position: Position) {
    const part = this.read(position);
    requireState(
      part.blocks.some((b) => b.blockId === position.blockId) &&
        Math.abs(position.offsetPx) < 1e7,
      'BLOCK_NOT_FOUND',
    );
    const { articleId, revision } = position;
    const sessionId = this.library.work(this.lookup(position).runId).view
      .sessionId;
    const fields = { value: position, updatedAt: Date.now(), sessionId };
    this.db
      .insert(t.positions)
      .values({ articleId, revision, ...fields })
      .onConflictDoUpdate({
        target: [t.positions.articleId, t.positions.revision],
        set: fields,
      })
      .run();
    return { ok: true as const };
  }
  assertSelection(
    sessionId: string,
    input: PartRef & { blockId: string; quote: string },
  ) {
    const part = this.read(input);
    requireState(
      this.library.work(this.lookup(input).runId).view.sessionId === sessionId,
      'SESSION_MISMATCH',
    );
    const block = found(
      part.blocks.find((b) => b.blockId === input.blockId),
      'BLOCK_NOT_FOUND',
    );
    const canonical = (text: string) =>
      text
        .replace(/\[\d+\]|[\\_*`~$>]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    requireState(
      canonical(input.quote).length > 0 &&
        canonical(block.markdown).includes(canonical(input.quote)),
      'SELECTION_CHANGED',
    );
  }
  prepare(runId: RunId, parts: ArticlePart[], index: Map<string, Located>) {
    const locators = new Map<string, string>();
    for (const p of index.values())
      locators.set(p.sourceId + ':' + digest(p.location), p.locator);
    return parts.map((part) => {
      const artifact = this.library.files.prepare(
        runId,
        'articles',
        JSON.stringify(part),
      );
      const citations = part.blocks.flatMap((b) =>
        b.citations.map((c) => ({
          runId,
          articleId: part.articleId,
          revision: part.revision,
          partId: part.partId,
          occurrence: c.occurrence,
          sourceId: c.sourceId,
          locator: found(
            locators.get(c.sourceId + ':' + digest(c.location)),
            'INVALID_CITATION',
          ),
        })),
      );
      return { part, artifact, citations };
    });
  }

  publish(
    work: Work,
    reader: ReaderState,
    prepared: ReturnType<Articles['prepare']>,
  ) {
    const { runId } = work.view;
    requireState(reader.articleId === work.articleId, 'ARTICLE_MISMATCH');
    const { articleId, revision } = reader;
    const old = this.db
      .select()
      .from(t.articles)
      .where(
        and(eq(t.articles.id, articleId), eq(t.articles.revision, revision)),
      )
      .get();
    const visible = old?.reader.orderedPartIds ?? [];
    requireState(
      !old?.reader.final &&
        (!old || old.runId === runId) &&
        visible.every((id, i) => reader.orderedPartIds[i] === id) &&
        visible.length + prepared.length === reader.orderedPartIds.length,
      'INVALID_PUBLICATION',
    );
    this.db
      .insert(t.articles)
      .values({ runId, id: articleId, revision, reader, createdAt: Date.now() })
      .onConflictDoUpdate({
        target: [t.articles.id, t.articles.revision],
        set: { reader },
      })
      .run();
    const used = new Set<string>();
    for (const [i, { part, artifact, citations }] of prepared.entries()) {
      requireState(
        part.articleId === articleId &&
          part.revision === revision &&
          part.ordinal === visible.length + i + 1 &&
          part.partId === reader.orderedPartIds[part.ordinal - 1] &&
          artifact.runId === runId,
        'INVALID_PUBLICATION',
      );
      this.db
        .insert(t.parts)
        .values({
          articleId,
          revision,
          partId: part.partId,
          ordinal: part.ordinal,
          artifactId: this.library.register(artifact),
        })
        .run();
      for (let j = 0; j < citations.length; j += 200)
        this.db
          .insert(t.citations)
          .values(citations.slice(j, j + 200))
          .run();
      for (const cite of citations) used.add(cite.sourceId);
    }
    for (const candidate of this.library.candidates(runId, true)) {
      const source = candidate.public;
      const cited =
        used.has(source.sourceId) || (!reader.final && !!source.cited);
      if (cited !== source.cited) {
        source.cited = cited;
        this.library.saveCandidate(runId, candidate);
      }
    }
    if (reader.revision > 1) {
      const saved = this.db
        .select()
        .from(t.positions)
        .where(
          and(
            eq(t.positions.articleId, articleId),
            eq(t.positions.revision, reader.revision - 1),
          ),
        )
        .get();
      if (
        saved &&
        prepared.some(
          ({ part }) =>
            part.partId === saved.value.partId &&
            part.blocks.some((block) => block.blockId === saved.value.blockId),
        )
      ) {
        this.db
          .insert(t.positions)
          .values({
            ...saved,
            revision,
            value: { ...saved.value, revision },
            updatedAt: saved.updatedAt + 1,
          })
          .onConflictDoNothing()
          .run();
      }
    }
    work.view.reader = reader;
    this.library.counts(work);
  }
  private citation(ref: CitationRef) {
    const { runId } = this.lookup(ref);
    return found(
      this.db
        .select()
        .from(t.citations)
        .where(
          and(
            eq(t.citations.runId, runId),
            eq(t.citations.articleId, ref.articleId),
            eq(t.citations.revision, ref.revision),
            eq(t.citations.occurrence, ref.occurrence),
          ),
        )
        .get(),
      'CITATION_NOT_PUBLISHED',
    );
  }
  private location(runId: RunId, sourceId: string, locator: string) {
    return found(
      this.db
        .select()
        .from(t.locations)
        .where(
          and(
            eq(t.locations.runId, runId),
            eq(t.locations.sourceId, sourceId),
            eq(t.locations.locator, locator),
            eq(t.locations.included, true),
          ),
        )
        .get(),
      'LOCATION_MISSING',
    );
  }
  evidence(ref: CitationRef): Evidence {
    const { runId, sourceId, locator } = this.citation(ref);
    const row = this.library.source(runId, sourceId);
    const loc = this.location(runId, sourceId, locator);
    const base = {
      source: row.details.public,
      location: loc.location,
      canOpenOriginal: !!(row.details.url || row.details.fileId),
    };
    if (!row.artifactId) return { ...base, state: 'missing' };
    try {
      const file = this.library.artifact(row.artifactId, runId);
      const rows = this.db
        .select()
        .from(t.locations)
        .where(
          and(
            eq(t.locations.runId, runId),
            eq(t.locations.sourceId, sourceId),
            eq(t.locations.included, true),
            gte(t.locations.ordinal, loc.ordinal - 1),
            lte(t.locations.ordinal, loc.ordinal + 1),
          ),
        )
        .all();
      const result: Evidence = { ...base, state: 'verified' };
      for (const p of rows) {
        const key =
          p.ordinal < loc.ordinal
            ? 'previous'
            : p.ordinal > loc.ordinal
              ? 'next'
              : 'text';
        result[key] = this.library.files.range(file, p.start, p.end, p.digest);
      }
      if (loc.assetId) result.localAssetId = loc.assetId;
      return result;
    } catch (error) {
      return {
        ...base,
        state:
          (error as NodeJS.ErrnoException).code === 'ENOENT'
            ? 'missing'
            : 'changed',
      };
    }
  }

  image(id: string) {
    requireState(/^[a-f0-9]{64}$/.test(id), 'INVALID_ASSET');
    const artifact = this.library.artifact(id);
    requireState(
      artifact.kind === 'image' && artifact.size <= 10 * 1024 * 1024,
      'INVALID_ASSET',
    );
    const exposed = this.db
      .select({ id: t.locations.assetId })
      .from(t.locations)
      .where(
        and(
          eq(t.locations.runId, artifact.runId),
          eq(t.locations.assetId, id),
          eq(t.locations.included, true),
        ),
      )
      .get();
    requireState(
      exposed &&
        this.library.work(artifact.runId).view.reader?.orderedPartIds.length,
      'ASSET_NOT_PUBLISHED',
    );
    const bytes = this.library.files.read(artifact);
    requireState(
      bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255,
      'INVALID_IMAGE',
    );
    return bytes;
  }
  widget(ref: WidgetRequest) {
    const { runId, reader } = this.lookup(ref);
    const widget = found(
      this.db
        .select()
        .from(t.widgets)
        .where(
          and(eq(t.widgets.runId, runId), eq(t.widgets.widgetId, ref.widgetId)),
        )
        .get(),
    );
    requireState(
      widget.state === 'approved' &&
        widget.resultId &&
        reader.orderedPartIds.includes(widget.partId) &&
        this.read({ ...ref, partId: widget.partId }).widgets.some(
          (w) => w.widgetId === ref.widgetId && w.state === 'approved',
        ),
      'WIDGET_UNAVAILABLE',
    );
    return this.library.json<unknown>(runId, widget.resultId);
  }
  openSource(input: OpenSource) {
    const row = this.library.source(input.runId, input.sourceId);
    let location: Location | undefined;
    if (input.occurrence !== undefined) {
      const reader = found(this.library.work(input.runId).view.reader);
      const citation = this.citation({
        ...reader,
        occurrence: input.occurrence,
      });
      requireState(citation.sourceId === input.sourceId, 'SOURCE_MISMATCH');
      location = this.location(
        input.runId,
        input.sourceId,
        citation.locator,
      ).location;
    }
    if (row.details.fileId) return { fileId: row.details.fileId } as const;
    const url = new URL(found(row.details.url, 'NO_ORIGINAL'));
    if (location?.kind === 'time' && row.details.videoId)
      url.searchParams.set('t', Math.floor(location.startMs / 1000) + 's');
    if (location?.kind === 'paragraph' && location.page)
      url.hash = 'page=' + location.page;
    return { url: url.href } as const;
  }
  exportPage(ref: ArticleRef): ArticleExport {
    const { reader, runId } = this.lookup(ref);
    const parts = this.all(ref);
    const urls = new Map(
      this.library
        .candidates(runId, true)
        .map((c) => [c.public.sourceId, c.url]),
    );
    const sources: ArticleExport['sources'] = {};
    const passages: ArticleExport['passages'] = {};
    for (const citation of parts
      .flatMap((p) => p.blocks)
      .flatMap((b) => b.citations)) {
      const evidence = this.evidence({
        ...ref,
        occurrence: citation.occurrence,
      });
      const { kind, year } = evidence.source;
      sources[citation.sourceId] ??= {
        kind,
        title: sourceTitle(evidence.source),
        year,
        url: urls.get(citation.sourceId),
      };
      passages[citation.occurrence] = {
        location: evidence.location,
        text: evidence.text,
      };
    }
    const images: ArticleExport['images'] = {};
    for (const block of parts.flatMap((p) => p.blocks))
      if (block.imageAssetId)
        images[block.imageAssetId] =
          'data:image/jpeg;base64,' +
          Buffer.from(this.image(block.imageAssetId)).toString('base64');
    const studies: ArticleExport['studies'] = {};
    for (const widget of parts.flatMap((p) => p.widgets))
      if (widget.state === 'approved')
        studies[widget.widgetId] = this.widget({
          ...ref,
          widgetId: widget.widgetId,
        });
    return {
      title: reader.title,
      subtitle: reader.subtitle,
      parts,
      sources,
      passages,
      images,
      studies,
    };
  }
  exportArticle(ref: ExportArticle) {
    const { reader, runId } = this.lookup(ref);
    const parts = this.all(ref);
    const refs = new Map(
      this.library.candidates(runId, true).map((c) => [c.public.sourceId, c]),
    );
    const notes: string[] = [];
    const used = new Set<string>();
    const text = [
      reader.title ? '# ' + reader.title : '',
      reader.subtitle ? '*' + reader.subtitle + '*' : '',
    ];
    for (const part of parts) {
      if (part.title) text.push('## ' + part.title);
      for (const block of part.blocks) {
        if (block.markdown.startsWith('<!-- widget:')) continue;
        let markdown = block.markdown;
        if (block.imageAlt) text.push('[' + block.imageAlt + ']');
        for (const citation of block.citations) {
          const { occurrence, sourceId, location } = citation;
          const candidate = found(refs.get(sourceId));
          used.add(sourceId);
          const marker = '[^' + occurrence + ']';
          markdown = markdown.replace('[' + occurrence + ']', marker);
          const note = sourceTitle(candidate.public).replace(
            /[\r\n[\]<>]/g,
            ' ',
          );
          const target = candidate.url
            ? '[' + note + '](<' + candidate.url + '>)'
            : note;
          notes.push(marker + ': ' + target + ' (' + describe(location) + ')');
        }
        text.push(markdown);
      }
      for (const widget of part.widgets) text.push('> ' + widget.fallbackText);
    }
    if (ref.format === 'bibtex') {
      const clean = (value: string) =>
        value.replace(/[\\{}%#$~^&_\r\n]/g, ' ').trim();
      return (
        [...used]
          .map((id, i) => {
            const c = found(refs.get(id));
            const fields = [
              'title = {' + clean(sourceTitle(c.public)) + '}',
              ...(c.public.year ? ['year = {' + c.public.year + '}'] : []),
              ...(c.doi ? ['doi = {' + clean(c.doi) + '}'] : []),
              ...(c.url
                ? ['url = {' + c.url.replace(/[\\{}%]/g, (x) => '\\' + x) + '}']
                : []),
            ];
            return (
              '@misc{savtill' + (i + 1) + ',\n  ' + fields.join(',\n  ') + '\n}'
            );
          })
          .join('\n\n') + '\n'
      );
    }
    if (notes.length) text.push(notes.join('\n'));
    return text.filter(Boolean).join('\n\n') + '\n';
  }
}
function describe(loc: Location) {
  switch (loc.kind) {
    case 'image':
      return 'Image';
    case 'rows':
      return `Rows ${loc.from}–${loc.to}`;
    case 'time':
      return `${Math.floor(loc.startMs / 60000)}:${String(Math.floor(loc.startMs / 1000) % 60).padStart(2, '0')}`;
    case 'paragraph':
      return loc.page ? `Page ${loc.page}, ${loc.locator}` : loc.locator;
  }
}
