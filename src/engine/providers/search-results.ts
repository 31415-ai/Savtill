import { z } from 'zod';
export const registration = z.object({
  items: z.array(z.object({ ref: z.string(), title: z.string() })),
});
export const searchResponse = z.object({
  searches: z.int().nonnegative(),
  items: z
    .array(
      z.object({
        ref: z.string().min(1).max(4096),
        title: z.string().max(500),
      }),
    )
    .max(100),
});
export type SearchItems = z.infer<typeof registration>['items'];

export function searchResults(
  searches: number,
  registered: SearchItems,
  text: string,
) {
  const unique = new Map<string, string>();
  for (const r of registered)
    if (r.ref && r.ref.length < 4096)
      unique.set(r.ref.trim(), r.title.slice(0, 500));
  for (const line of text.split('\n')) {
    for (const match of line.matchAll(
      /https?:\/\/[^\s<>"\]]+|(?:arxiv:\s*)?\b\d{4}\.\d{4,5}(?:v\d+)?\b/gi,
    )) {
      let url = match[0].replace(/[.,:;!?]+$/g, '');
      if (url.endsWith(')') && !url.includes('(')) url = url.slice(0, -1);
      if (!unique.has(url)) {
        const title =
          line.match(/\[([^\]]+)\]\(/)?.[1] ??
          line.slice(0, match.index).replace(/^[\d\W]+|\W+$/gu, '');
        unique.set(url, title.slice(0, 500));
      }
    }
  }
  return {
    searches,
    items: [...unique.entries()]
      .slice(0, 100)
      .map(([ref, title]) => ({ ref, title })),
  };
}
