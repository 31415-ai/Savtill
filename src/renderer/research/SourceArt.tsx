import { sourceTitle } from '../../engine/source-title';
import type { Source, SourceKind } from '../../engine/types';
import { Icon, type IconName } from '../ui/Icon';
import styles from './SourceArt.module.css';

export const sourceKinds: Record<
  SourceKind,
  { label: string; icon: IconName }
> = {
  video: { label: 'YouTube', icon: 'youtube' },
  web: { label: 'Web', icon: 'web' },
  paper: { label: 'Papers', icon: 'paper' },
  audio: { label: 'Audio', icon: 'audio' },
  image: { label: 'Images', icon: 'image' },
  document: { label: 'Documents', icon: 'paper' },
};

export { sourceTitle };

export function sourceDetails({ label, year }: Pick<Source, 'label' | 'year'>) {
  if (!year) return label || '';
  return label ? `${label} (${year})` : String(year);
}

export function sourceLabel(source: Source) {
  return source.label || sourceTitle(source);
}

export function SourceMark({ row, size = 18 }: { row: Source; size?: number }) {
  return (
    <Icon
      name={row.kind === 'video' ? 'video' : sourceKinds[row.kind].icon}
      size={size}
    />
  );
}
export function SourceStack({
  rows,
  size = 18,
}: {
  rows: Source[];
  size?: number;
}) {
  if (!rows.length) return null;
  const marks = new Map<string, Source>();
  for (const row of rows) {
    const mark = sourceKinds[row.kind].icon;
    if (!marks.has(mark)) marks.set(mark, row);
    if (marks.size === 3) break;
  }
  return (
    <span className={styles.stack} aria-hidden="true">
      {[...marks.values()].map((row) => (
        <span key={row.sourceId} style={{ width: size, height: size }}>
          <SourceMark row={row} size={size - 4} />
        </span>
      ))}
    </span>
  );
}
