import { asideKind, asideMarkers } from '../../engine/asides';
import type { ArticlePart } from '../../engine/types';

const summaries = { detail: 'Details', principle: 'Principle' } as const;

const number =
  /^[~≈<>≤≥]?\s*[+−-]?\s*\p{Sc}?\s*(?:\d+(?:,\d{3})*(?:\.\d+)?|\.\d+)(?:e[+−-]?\d+)?$/iu;
const unit = /[\p{L}\p{Sc}%‰°×/]{1,12}$/u;

function cellValue(cell: HTMLTableCellElement) {
  const citation = '[data-words-island="cite"]';
  if (!cell.querySelector(citation)) return cell.textContent.trim();
  const copy = cell.cloneNode(true) as HTMLTableCellElement;
  for (const chip of copy.querySelectorAll(citation)) chip.remove();
  return copy.textContent.trim();
}

function readerTable(html: string) {
  const template = document.createElement('template');
  template.innerHTML = html;
  const header =
    template.content.querySelector<HTMLTableRowElement>('thead tr');
  if (!header) return html;
  const rows = Array.from(
    template.content.querySelectorAll<HTMLTableRowElement>('tbody tr'),
  );
  for (const heading of header.cells) {
    if (heading.style.textAlign) continue;
    const cells = rows
      .map((row) => row.cells[heading.cellIndex])
      .filter(Boolean);
    const values = cells
      .map(cellValue)
      .filter((text) => !/^(?:\p{Dash}+|n\/a)?$/iu.test(text));
    if (
      values.length &&
      values.every((text) => number.test(text.replace(unit, '').trimEnd()))
    ) {
      for (const cell of [heading, ...cells]) cell.dataset.numeric = '';
    }
  }
  return '<div data-table-scroll>' + template.innerHTML + '</div>';
}

export const safeMarkdown = {
  allowedHtml: {},
  urlTransform: () => null,
  components: { table: readerTable },
  cjk: true,
  math: true,
  controls: false,
  lineNumbers: false,
} as const;

type Block = ArticlePart['blocks'][number];

function readerMarkdown(text: string, annotateLine?: (line: string) => string) {
  let display: string | undefined;
  let fence: string | undefined;
  return text
    .split('\n')
    .map((line, i, lines) => {
      const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
      if (fence) {
        if (marker?.startsWith(fence) && line.trim() === marker)
          fence = undefined;
        return line;
      }
      if (marker) {
        fence = marker;
        return line;
      }
      if (display) {
        if (line.trim() !== display) return line;
        display = undefined;
        return '$$';
      }
      const opener = line.trim();
      if (opener === '\\[' || opener === '$$') {
        const end = opener === '\\[' ? '\\]' : '$$';
        if (lines.slice(i + 1).some((next) => next.trim() === end)) {
          display = end;
          return '$$';
        }
      }
      const formatted = line.replace(
        /(`+).*?\1|\\\\|\$\$.*?\$\$|\$[^$\n]+\$|\\\((.+?)\\\)|\\\[(.+?)\\\]|(?<![\p{L}_\\])([a-zA-Z])_(\{[a-zA-Z0-9]{1,8}\}|[a-z0-9]{1,4})(?![\p{L}\d_]|\.\w)/gu,
        (
          raw,
          _code,
          inline?: string,
          block?: string,
          symbol?: string,
          index?: string,
        ) => {
          if (symbol && index) {
            const sub = index.startsWith('{') ? index : '{' + index + '}';
            return '$' + symbol + '_' + sub + '$';
          }
          const formula = (inline ?? block)?.trim();
          if (!formula) return raw;
          const delimiter = block === undefined ? '$' : '$$';
          return delimiter + formula + delimiter;
        },
      );
      return annotateLine ? annotateLine(formatted) : formatted;
    })
    .join('\n');
}

export function annotate(block: Block, widgets: ArticlePart['widgets']) {
  const allowed = new Map(
    block.citations.map((c) => [c.occurrence, c.sourceId]),
  );
  const groups = new Map<number, number[]>();
  const widgetIds = new Set(widgets.map((w) => w.widgetId));
  const embedded = new Set<string>();
  const markdown = readerMarkdown(block.markdown, (line) => {
    const widget = /^\s*<!--\s*widget:([^\s>]+?)\s*-->\s*$/.exec(line);
    if (widget) {
      const id = widget[1];
      if (!widgetIds.has(id)) return '';
      embedded.add(id);
      return ['```island-widget', JSON.stringify({ id }), '```'].join('\n');
    }
    const shown = new Map<string, number[]>();
    let end = -1;
    return line.replace(
      /\\.|(`+).*?\1|\$[^$\n]+\$|\[(\d+)\](?!\(|\[(?!\d+\]))/gu,
      (
        raw,
        _code: string | undefined,
        n: string | undefined,
        offset: number,
      ) => {
        const source = allowed.get(Number(n));
        if (!source) return raw;
        if (end !== offset) shown.clear();
        const group = shown.get(source) ?? [];
        const again = group.length > 0;
        group.push(Number(n));
        if (!again) {
          shown.set(source, group);
          groups.set(Number(n), group);
        }
        end = offset + raw.length;
        const attached =
          again ||
          /(?:^|\s)[*_~]*$|[\p{Ps}\p{Pi}]$/u.test(line.slice(0, offset));
        return `${attached ? '' : ' '}:cite[${n}]`;
      },
    );
  });
  const aside = asideKind(markdown);
  return {
    markdown: aside ? markdown.slice(asideMarkers[aside].length) : markdown,
    summary: aside ? summaries[aside] : null,
    embedded,
    groups,
  };
}

export function plainDraft(markdown: string) {
  const safe = markdown
    .replace(
      /^[ \t]*(?:`{3,}|~{3,})island-[^\n]*(?:\n[\s\S]*?(?:\n(?:`{3,}|~{3,})|(?![\s\S])))?/gm,
      '',
    )
    .replace(/<!--\s*(?:widget|part):[\s\S]*?(?:-->|$)/g, '')
    .replace(/<!--[^>]*$|\[\d*$/g, '');
  return readerMarkdown(safe);
}

export function draftStops(text: string) {
  const boundaries: number[] = [];
  let offset = 0;
  for (const section of text.split(/(\n\n+)/)) {
    if (!section.trim() || /[[\]`$*_<>~|\\]/.test(section)) {
      offset += section.length;
      if (section.trim()) boundaries.push(offset);
      continue;
    }
    for (const word of section.matchAll(/\S+\s*/gu)) {
      boundaries.push(offset + word.index + word[0].length);
    }
    offset += section.length;
  }
  if (boundaries.at(-1) !== text.length) boundaries.push(text.length);
  return boundaries;
}
