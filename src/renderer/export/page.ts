import { createHtmlRenderer } from '@pierre/words/html';
import type { ArticleExport, SourceKind } from '../../engine/types';
import { annotate, safeMarkdown } from '../reader/markdown';
import { where } from '../reader/Evidence';
import { compileStudy } from '../../widget/spec';
import { studyDocument, studyScript } from '../../widget/frame';
import css from './page.css?inline';
import script from './page-script.js?raw';
import geist from '../../assets/fonts/geist.woff2?inline';
import stix from '../../assets/fonts/stix-two-math.woff2?inline';
import logo from '../../../resources/icon.svg?inline';

const repository = 'https://github.com/31415-ai/Savtill';
const kinds: Record<SourceKind, string> = {
  video: 'YouTube',
  web: 'Web',
  paper: 'Paper',
  audio: 'Audio',
  image: 'Image',
  document: 'Document',
};
const github =
  '<svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg>';

const escape = (text: string) =>
  text.replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c,
  );

function site(source: ArticleExport['sources'][string]) {
  const host = URL.parse(source.url ?? '')?.hostname;
  return host ? host.replace(/^www\./, '') : kinds[source.kind];
}

function markdownHtml(markdown: string) {
  const renderer = createHtmlRenderer({
    ...safeMarkdown,
    islands: {
      cite: { inline: true, fallback: '', accepts: () => true },
      widget: { fallback: '', accepts: () => true },
    },
  });
  try {
    return renderer.render(markdown, false).html;
  } finally {
    renderer.dispose();
  }
}

async function hash(text: string) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(text),
  );
  return btoa(String.fromCharCode(...new Uint8Array(digest)));
}

function study(
  widget: ArticleExport['parts'][number]['widgets'][number],
  spec: unknown,
) {
  let scene;
  try {
    scene = spec === undefined ? undefined : compileStudy(spec);
  } catch {
    scene = undefined;
  }
  if (!scene) {
    const note = document.createElement('p');
    note.className = 'study';
    note.textContent = widget.fallbackText;
    return note;
  }
  const frame = document.createElement('iframe');
  frame.className = 'study-frame';
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.setAttribute('referrerpolicy', 'no-referrer');
  frame.title = widget.fallbackText || 'Interactive figure';
  frame.srcdoc = studyDocument(scene);
  return frame;
}

export async function articleHtml(page: ArticleExport) {
  const numbers = new Map<string, number>();
  const body: string[] = [];
  const holder = document.createElement('div');
  for (const part of page.parts) {
    if (part.title) body.push(`<h2>${escape(part.title)}</h2>`);
    const placed = new Set<string>();
    for (const block of part.blocks) {
      const { markdown, summary, groups, embedded } = annotate(
        block,
        part.widgets,
      );
      for (const id of embedded) placed.add(id);
      const template = document.createElement('template');
      template.innerHTML = markdownHtml(markdown);
      for (const island of template.content.querySelectorAll<HTMLElement>(
        '[data-words-island]',
      )) {
        const data = JSON.parse(island.dataset.wordsIslandData ?? '{}') as {
          label?: string;
          id?: string;
        };
        if (island.dataset.wordsIsland === 'widget') {
          const widget = part.widgets.find((w) => w.widgetId === data.id);
          if (widget)
            island.replaceWith(study(widget, page.studies[widget.widgetId]));
          else island.remove();
          continue;
        }
        const group = groups.get(Number(data.label));
        const citation = block.citations.find(
          (c) => c.occurrence === Number(data.label),
        );
        if (!group || !citation) {
          island.remove();
          continue;
        }
        const n = numbers.get(citation.sourceId) ?? numbers.size + 1;
        numbers.set(citation.sourceId, n);
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'chip';
        chip.dataset.source = citation.sourceId;
        chip.dataset.citations = group.join(' ');
        chip.ariaLabel = `Source ${n}`;
        chip.textContent = String(n);
        island.replaceWith(chip);
      }
      const image = block.imageAssetId && page.images[block.imageAssetId];
      if (image)
        body.push(
          `<figure><img src="${image}" alt="${escape(block.imageAlt ?? '')}">` +
            (block.imageAlt
              ? `<figcaption>${escape(block.imageAlt)}</figcaption>`
              : '') +
            '</figure>',
        );
      body.push(
        summary
          ? `<details><summary>${summary}</summary>${template.innerHTML}</details>`
          : template.innerHTML,
      );
    }
    for (const widget of part.widgets) {
      if (placed.has(widget.widgetId)) continue;
      holder.replaceChildren(study(widget, page.studies[widget.widgetId]));
      body.push(holder.innerHTML);
    }
  }
  const sources = Object.fromEntries(
    [...numbers.keys()].map((id) => {
      const source = page.sources[id];
      return [id, { ...source, site: site(source) }];
    }),
  );
  const passages = Object.fromEntries(
    Object.entries(page.passages).map(([n, p]) => [
      n,
      { where: where(p.location), text: p.text },
    ]),
  );
  const list = [...numbers.keys()]
    .map((id, i) => {
      const s = sources[id];
      const title = s.url
        ? `<a href="${escape(s.url)}" target="_blank" rel="noreferrer noopener">${escape(s.title)}</a>`
        : `<span class="title">${escape(s.title)}</span>`;
      return `<li><span class="n">${i + 1}</span><div>${title}<small>${escape(s.site)}${s.year ? ', ' + s.year : ''}</small></div></li>`;
    })
    .join('');
  const article = body.join('\n');
  const fonts =
    `@font-face{font-family:Geist;src:url(${geist}) format('woff2');font-weight:100 900}` +
    (article.includes('data-markdown="math"')
      ? `@font-face{font-family:'STIX Two Math';src:url(${stix}) format('woff2')}`
      : '');
  const data = JSON.stringify({ sources, passages }).replace(/</g, '\\u003c');
  const title = escape(page.title ?? 'Savtill');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:; script-src 'sha256-${await hash(script)}'${article.includes('study-frame') ? ` 'sha256-${await hash(studyScript)}'` : ''}; base-uri 'none'; form-action 'none'">
<title>${title}</title>
<style>${fonts}${css}</style>
</head>
<body>
<main>
<header class="brand">
<a class="logo" href="${repository}" target="_blank" rel="noreferrer noopener"><img src="${logo}" width="22" height="22" alt="">Savtill</a>
<a class="github" href="${repository}" target="_blank" rel="noreferrer noopener" aria-label="Savtill on GitHub">${github}GitHub</a>
</header>
<h1>${title}</h1>
${page.subtitle ? `<p class="subtitle">${escape(page.subtitle)}</p>` : ''}
<article>
${article}
</article>
${list ? `<section class="sources"><h2>Sources</h2><ol>${list}</ol></section>` : ''}
</main>
<div class="popup" id="popup" role="dialog" hidden><div></div></div>
<script type="application/json" id="savtill-data">${data}</script>
<script>${script}</script>
</body>
</html>
`;
}
