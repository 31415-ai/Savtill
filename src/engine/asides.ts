export const asideMarkers = {
  detail: '> Detail: ',
  principle: '> Principle: ',
} as const;

export function asideKind(markdown: string) {
  for (const kind of ['detail', 'principle'] as const)
    if (markdown.startsWith(asideMarkers[kind])) return kind;
  return null;
}
