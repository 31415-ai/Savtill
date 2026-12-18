import { load } from 'cheerio/slim';
import { paragraph, oneLine, type Fragment } from '../artifacts/documents';
import { unreadable } from './documents';
import { arxivId } from './references';

export type ParsedPage = {
  title: string;
  date?: string;
  fragments: Fragment[];
  references: string[];
  version?: string;
};
function words(value: string) {
  return value.match(/\p{Letter}/gu)?.length ?? 0;
}
export function parsePage(html: string, paper = false): ParsedPage {
  if (
    !html.trim() ||
    /^\s*(?:\{|\[|<\?xml[^>]*>\s*<(?:rss|feed)\b)/i.test(html)
  )
    throw unreadable();
  const $ = load(html);
  const title = oneLine(
    $('meta[name="citation_title"]').first().attr('content') ||
      $('meta[property="og:title"]').first().attr('content') ||
      $('h1.ltx_title,main h1,article h1,h1').first().text() ||
      $('title').first().text(),
  ).slice(0, 500);
  if (
    /^(?:access denied|sign in|log in|just a moment|please wait|attention required|checking your browser|are you a robot|404\b)/i.test(
      title,
    )
  )
    throw unreadable();
  const date =
    $('meta[name="citation_date"],meta[property="article:published_time"]')
      .first()
      .attr('content')
      ?.slice(0, 10) ||
    $('time[datetime]').first().attr('datetime')?.slice(0, 10);
  const arxiv =
    $('meta[name="citation_arxiv_id"]').first().attr('content') ||
    $('link[rel="canonical"]').first().attr('href') ||
    '';
  const references = [
    ...new Set(
      $('.ltx_bibliography a[href],.ltx_bibitem a[href]')
        .toArray()
        .map((el) => arxivId($(el).attr('href') ?? ''))
        .filter((x): x is string => !!x),
    ),
  ];
  const version = arxivId(arxiv);
  $(
    'script,style,noscript,nav,footer,iframe,form,select,button,aside,svg,template,dialog,menu,canvas,video,audio,object,embed,[hidden],[aria-hidden="true"],.ltx_bibliography,.ltx_page_footer,.ltx_authors,.ltx_dates,.package-alerts,.related,.sidebar,.advertisement,[role="navigation"],[role="banner"]',
  ).remove();
  if (paper) $('header').remove();
  $('math').each((_, el) => {
    const alt =
      $(el).attr('alttext') || $(el).attr('aria-label') || $(el).text();
    $(el).text(alt ? ' $' + oneLine(alt) + '$ ' : '');
  });
  $('br').each((_, el) => {
    $(el).replaceWith('\n');
  });
  const content = $('article').length
    ? $('article').first()
    : $('main,[role="main"]').length
      ? $('main,[role="main"]').first()
      : $('body').length
        ? $('body')
        : $.root();
  const chunks: Fragment[] = [];
  let section = 1,
    n = 0,
    appendix = false;
  const blocks =
    'h2,h3,h4,h5,h6,p,li,pre,blockquote,figcaption,table,.ltx_para,.ltx_abstract,.ltx_equation';
  $(blocks, content).each((_, el) => {
    const node = $(el);
    if (node.parents('table,pre,figcaption').length) return;
    if (
      node.is('.ltx_abstract,.ltx_para,blockquote,li') &&
      node.find('p,table,.ltx_para').length
    )
      return;
    const heading = /^h[2-6]$/.test(el.name);
    const text = oneLine(node.text());
    if (heading) {
      if (paper && /^(?:references|bibliography|literature cited)$/i.test(text))
        return;
      section++;
      n = 0;
      if (
        paper &&
        /^(?:appendi(?:x|ces)|supplementary|[A-H](?:\.\d+)*\.\s+)/i.test(text)
      )
        appendix = true;
    }
    const table = node.is('table');
    const math = node.is('.ltx_equation') || node.find('math').length > 0;
    const caption = node.is('figcaption');
    if (!table && !caption && !heading && !math && (!text || words(text) < 2))
      return;
    if (
      !table &&
      !heading &&
      !caption &&
      !math &&
      paper &&
      text.length < 40 &&
      words(text) < 0.45 * text.length
    )
      return;
    const body = table
      ? node
          .find('tr')
          .toArray()
          .map((row) =>
            $(row)
              .children('td,th')
              .toArray()
              .map((cell) => oneLine($(cell).text()))
              .join(' | '),
          )
          .filter((row) => row.replace(/[| ]/g, ''))
          .join('\n')
      : text;
    if (!body || chunks.at(-1)?.text === body) return;
    chunks.push({ ...paragraph(body, 'p' + section + '.' + ++n), appendix });
  });
  const length = chunks.reduce((size, part) => size + part.text.length, 0);
  if (
    length < (paper ? 3000 : 160) ||
    (paper && !$('.ltx_para,.ltx_abstract,.ltx_document').length)
  )
    throw unreadable();
  return { title, date, fragments: chunks, references, version };
}
