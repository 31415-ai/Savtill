import type { ArticlePart, ArticleRef } from '../types';
import { type Located, oneLine } from '../artifacts/documents';
import { Problem } from '../runs/state';

export type Proof = { tag: string; quote: string };
export type Chapter = {
  partId: string;
  title?: string;
  text: string;
  widgetAfter?: number;
  widgets?: ArticlePart['widgets'];
};

const tagExpression = /\[([PDVWAI]\d{3,4} [a-z][0-9.:_-]+)\]/g;
const draftReferences = new RegExp(
  '[ \\t]*(?:' + tagExpression.source + '[ \\t]*)+',
  'g',
);
const internal =
  /\b[PDVWAI]0\d{2}\b|\b(?:paper|source|reference)\s+[PDVWAI]\d{3,4}\b|\b[PDVWAI]\d{3,4}\s+[pftir]\d+|<!--|-->|(?:island-widget|<[/]?(?:corpus|draft|sources?|instructions?|script|iframe)\b)|^\s*\{["\s]*(?:text|goal|facts|title|evidence|chapters|id)["\s]*:/im;
const broken = (message: string): never => {
  throw new Problem('INCOMPLETE', message);
};
export function cleanTitle(text: string) {
  const title = oneLine(text);
  if (
    internal.test(title) ||
    /<[^>]*>|\[[^\]]+\]\(/u.test(title) ||
    [...title].some((c) => c.charCodeAt(0) < 9) ||
    title.length > 600
  )
    broken('The title contains invalid formatting.');
  return title;
}

function transformMarkdown(block: string, replace: (text: string) => string) {
  return block
    .split(/(```[\s\S]*?```|`[^`\n]*`|\\\[)/g)
    .map((part, i) => (i % 2 === 0 ? replace(part) : part))
    .join('');
}
export function tagsIn(text: string) {
  const tags: string[] = [];
  transformMarkdown(text, (plain) => {
    for (const match of plain.matchAll(tagExpression)) tags.push(match[1]);
    return plain;
  });
  return tags;
}

const comparable = (text: string) =>
  oneLine(text)
    .replace(/\$\\displaystyle\s+/g, '$')
    .replace(/(?<=\d)\{,\}(?=\d{3}(?!\d))/g, ',')
    .replace(/\$([+−-]?\d+(?:,\d{3})*(?:\.\d+)?)\$/g, '$1')
    .replace(/\$?\s*\\(?:times|cdot)\s*\$?/g, '×')
    .replace(/\s*×\s*/g, '×')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/\u00ad/g, '');

export function supported(quote: string, source: string) {
  const a = comparable(quote),
    b = comparable(source);
  const compact =
    /[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(
      a,
    );
  if (!a || a.length > 4000) return false;
  if (a === b)
    return a.length >= (compact ? 4 : 8) || (a.length >= 3 && /[=±×÷]/.test(a));
  if (a.length < (compact ? 8 : 20)) return false;
  for (let at = b.indexOf(a); at >= 0; at = b.indexOf(a, at + 1)) {
    const before = b.slice(Math.max(0, at - 3), at);
    const after = b.slice(at + a.length, at + a.length + 2);
    if (/^\d/.test(a) && /(?:\d|[+−-]\s?|\d[.,])$/.test(before)) continue;
    if (/\d$/.test(a) && /^(?:\d|[.,]\d)/.test(after)) continue;
    if (/^[A-Za-z]/.test(a) && /[A-Za-z]$/.test(before)) continue;
    if (/[A-Za-z]$/.test(a) && /^[A-Za-z]/.test(after)) continue;
    return true;
  }
  return false;
}
export function validateProof(
  text: string,
  evidence: Proof[],
  index: Map<string, Located>,
) {
  const tags = new Set(tagsIn(text));
  if (!tags.size || !evidence.length)
    broken('The editor did not provide verifiable references.');
  for (const tag of tags) {
    const entry = index.get(tag);
    if (
      !entry ||
      !evidence.some(
        (x) =>
          x.tag.replace(/^\[|\]$/g, '') === tag &&
          supported(x.quote, entry.text),
      )
    )
      broken('An evidence excerpt did not match its cited location.');
  }
  return tags;
}
function splitBlocks(markdown: string, partial = false) {
  const sections: string[] = [];
  let inCode = false,
    inMath = false;
  let buffer: string[] = [];
  const flush = () => {
    const block = buffer.join('\n').trim();
    if (block) sections.push(block);
    buffer = [];
  };
  for (const line of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    if (/^\s*```/.test(line)) inCode = !inCode;
    if (!inCode && (line.match(/\$\$/g)?.length ?? 0) % 2) inMath = !inMath;
    if (!line.trim() && !inCode && !inMath) flush();
    else buffer.push(line);
  }
  if (!partial) {
    if (inCode || inMath)
      broken('The response ended inside a code or math block.');
    flush();
  }
  return sections;
}

function safeBlock(text: string) {
  if (internal.test(text) || /\[\d+\]|\[[PDVWAI]\d{3,4}/.test(text))
    broken('The draft contains unresolved reference markers.');
  if (/(^|[^\\])\[[^\]]*$/m.test(text) || /(?:^|[^\\])`[^`]*$/.test(text))
    broken('A citation or inline code span is incomplete.');
}
function dropTags(plain: string) {
  return plain.replace(draftReferences, (span, _lastTag, offset: number) => {
    const next = plain[offset + span.length];
    if (!next || /[.,;:!?，。；：！？]/u.test(next)) return '';
    return /^[ \t]|[ \t]$/.test(span) ? ' ' : '';
  });
}

export const withoutTags = (text: string) => oneLine(dropTags(text)).trim();
export function draftParagraphs(text: string) {
  const complete: string[] = [];
  for (const block of splitBlocks(text, true)) {
    if (/^```|^!\[|^##?\s|^\s*\{/.test(block)) continue;
    try {
      const cleaned = transformMarkdown(block, (plain) => {
        const visible = dropTags(plain);
        safeBlock(visible);
        return visible;
      });
      if (
        !cleaned.trim() ||
        (cleaned.replace(/\\\$/g, '').match(/\$/g)?.length ?? 0) % 2
      )
        continue;
      complete.push(cleaned);
    } catch {
      break;
    }
  }
  return complete;
}

export function buildParts(
  { articleId, revision }: ArticleRef,
  chapters: Chapter[],
  index: Map<string, Located>,
  options: {
    requireCitations?: boolean;
    startAt?: number;
    ordinal?: number;
  } = {},
) {
  let occurrence = options.startAt ?? 0;
  let figures = 0;
  const partIds = new Set<string>();
  const widgetIds = new Set<string>();
  return chapters.map((chapter, i): ArticlePart => {
    if (partIds.has(chapter.partId))
      broken('The article has repeated section identifiers.');
    partIds.add(chapter.partId);
    const ordinal = i + (options.ordinal ?? 1);
    const start = occurrence;
    const blocks: ArticlePart['blocks'] = splitBlocks(chapter.text).map(
      (raw, j) => {
        const citations: ArticlePart['blocks'][number]['citations'] = [];
        const blockId = chapter.partId + '-block-' + (j + 1);
        const image = raw.match(
          /^!\[([^\]\n]{1,350})\]\(frame:([PDVWAI]\d{3,4} [a-z][0-9.:_-]+)\)$/,
        );
        if (image) {
          const passage = index.get(image[2]);
          if (!passage?.assetId || ++figures > 7)
            return broken('A figure could not be matched to the article.');
          const alt = cleanTitle(image[1]);
          return {
            blockId,
            markdown: '',
            citations,
            imageAssetId: passage.assetId,
            imageAlt: alt,
          };
        }
        const markdown = transformMarkdown(raw, (plain) => {
          safeBlock(plain.replace(tagExpression, ''));
          return plain.replace(tagExpression, (_, tag: string) => {
            const source = index.get(tag);
            if (!source)
              return broken(
                'A citation does not identify an included source location.',
              );
            citations.push({
              occurrence: ++occurrence,
              sourceId: source.sourceId,
              location: source.location,
            });
            return '[' + occurrence + ']';
          });
        });
        return { blockId, markdown, citations };
      },
    );
    if (!blocks.length || !blocks.some((b) => b.markdown.trim()))
      broken('The article contains an empty section.');
    if (options.requireCitations !== false && start === occurrence)
      broken('An article section has no verified citations.');
    for (const widget of chapter.widgets ?? []) {
      if (widgetIds.has(widget.widgetId))
        broken('The article has repeated study identifiers.');
      if (!/^[a-z0-9-]{1,80}$/.test(widget.widgetId))
        broken('Invalid study identifier.');
      widgetIds.add(widget.widgetId);
      if (widget.state !== 'omitted')
        blocks.splice(chapter.widgetAfter ?? blocks.length, 0, {
          blockId: chapter.partId + '-' + widget.widgetId,
          markdown: '<!-- widget:' + widget.widgetId + ' -->',
          citations: [],
        });
    }

    return {
      articleId,
      revision,
      partId: chapter.partId,
      ordinal,
      ...(chapter.title ? { title: cleanTitle(chapter.title) } : {}),
      blocks,
      widgets: chapter.widgets ?? [],
    };
  });
}
