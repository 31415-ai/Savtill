import { load } from 'cheerio/slim';
import { unzipSync } from 'fflate';
import {
  type Fragment,
  paragraph,
  normalize,
  oneLine,
} from '../artifacts/documents';
import { Problem, requireState } from '../runs/state';
export { pdf } from './pdf';

export const unreadable = () =>
  new Problem(
    'SOURCE_UNAVAILABLE',
    'The document has no readable text or supported page images.',
  );
export function plainText(text: string) {
  const result: Fragment[] = [];
  const clean = normalize(text);
  if (
    clean.includes('\ufffd') &&
    clean.split('\ufffd').length > Math.max(10, clean.length * 0.03)
  )
    throw unreadable();
  for (const part of clean.split(/\n[ \t]*\n+|\f/)) {
    if (!part.trim()) continue;
    const chunks =
      part.length < 12000
        ? [part]
        : (part.match(/[\s\S]{1,12000}(?:\s+|$)|[\s\S]{1,12000}/gu) ?? []);
    for (const piece of chunks)
      if (piece.trim())
        result.push(paragraph(piece.trim(), 'p' + (result.length + 1)));
  }
  if (!result.length) throw unreadable();
  return result;
}

export function docx(bytes: Buffer) {
  let count = 0;
  const archive = unzipSync(bytes, {
    filter: (entry) => {
      if (entry.name !== 'word/document.xml') return false;
      if (
        ++count > 1 ||
        entry.originalSize > 32 * 1024 * 1024 ||
        entry.originalSize > entry.size * 500
      )
        throw unreadable();
      return true;
    },
  });
  const document = archive['word/document.xml'];
  if (!document?.length) throw unreadable();
  const xml = Buffer.from(document).toString('utf8');
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw unreadable();
  const $ = load(xml, { xml: true });
  const fragments: Fragment[] = [];
  $('w\\:p').each((_, el) => {
    const value = oneLine(
      $(el)
        .find('w\\:t,w\\:tab,w\\:br')
        .toArray()
        .map((node) => (node.name === 'w:t' ? $(node).text() : ' '))
        .join(''),
    );
    if (value) fragments.push(paragraph(value, 'p' + (fragments.length + 1)));
  });
  if (!fragments.length) throw unreadable();
  return fragments;
}

export function delimited(text: string, separator: string) {
  const rows: string[][] = [];
  let current: string[] = [],
    field = '',
    quoted = false;
  const value = normalize(text);
  for (let i = 0; i <= value.length; i++) {
    const c = i === value.length ? '\n' : value[i];
    if (c === '"') {
      if (quoted && value[i + 1] === '"') {
        field += '"';
        i++;
      } else if (quoted || !field) quoted = !quoted;
      else field += c;
    } else if (!quoted && (c === '\n' || c === separator)) {
      current.push(field);
      field = '';
      if (c === '\n') {
        rows.push(current);
        current = [];
      }
      requireState(
        rows.length < 100000 && current.length < 10000,
        'TABLE_TOO_LARGE',
      );
    } else field += c;
  }
  if (quoted || !rows.length) throw unreadable();
  const fragments: Fragment[] = [];
  for (let i = 0; i < rows.length; i++) {
    const line = rows[i].map((v) => v.replaceAll('\n', ' ')).join(' | ');
    if (!line.trim()) continue;
    fragments.push({
      locator: 'r' + (i + 1),
      location: { kind: 'rows', from: i + 1, to: i + 1 },
      text: line,
    });
  }
  return fragments;
}
