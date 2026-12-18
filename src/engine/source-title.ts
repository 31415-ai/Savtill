import type { Source } from './types';

function paperTitle(title: string) {
  const contact = /\s+\S+@\S+\.\S+/u.exec(title);
  if (!contact) return title;
  const head = title.slice(0, contact.index).trim();
  const affiliation =
    /\s+(?:Department|School|Faculty|Institute)\s+(?:of|for)\s+/u.exec(head);
  if (!affiliation) return head || title;
  const before = head.slice(0, affiliation.index);
  return (
    before.replace(/\s+\p{Lu}[\p{L}'-]+(?:\s+\p{Lu}\.?)?[*†‡]$/u, '').trim() ||
    head
  );
}

export function sourceTitle({ title, kind }: Pick<Source, 'title' | 'kind'>) {
  if (kind === 'web') {
    const heading = title.split(/\s+\u00b7\s+/u, 1)[0].trim();
    if (heading) return heading;
  }
  if (kind === 'paper' || kind === 'video') {
    const heading = kind === 'paper' ? paperTitle(title) : title;
    return heading.replace(/\s+\u00b7\s+/gu, ' – ');
  }
  return title;
}
