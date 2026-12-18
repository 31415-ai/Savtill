import { useState } from 'react';
import type { RunView, Source } from '../../engine/types';
import { useApi, useAction } from '../app/api';
import { Sheet } from '../ui/Sheet';
import { Icon } from '../ui/Icon';
import { SourceMark, sourceDetails, sourceTitle } from './SourceArt';
import controls from '../ui/Controls.module.css';
import styles from './SourceSheet.module.css';

const filters = {
  All: (_s: Source) => true,
  Selected: (s: Source) => s.selected,
  Included: (s: Source) => s.status === 'included',
  Cited: (s: Source) => !!s.cited,
  Uncited: (s: Source) => s.status === 'included' && !s.cited,
  Failed: (s: Source) => s.status === 'failed',
};

interface Props {
  view: RunView;
  rows: Source[];
  close: () => void;
  onLocate: (sourceId: string) => void;
}
export function SourceSheet({ view, rows, close, onLocate }: Props) {
  const [active, setActive] = useState<keyof typeof filters>('All');
  const api = useApi();
  const action = useAction();
  const options = (Object.keys(filters) as (keyof typeof filters)[]).filter(
    (name) => name === 'All' || rows.some(filters[name]),
  );
  const selected = options.includes(active) ? active : 'All';
  const visible = rows.filter(filters[selected]);
  const open = (row: Source) =>
    action.run(async () => {
      await api.links.openSource.mutate({
        runId: view.runId,
        sourceId: row.sourceId,
      });
    });
  return (
    <Sheet title="Sources" layout="list" close={close}>
      <div className={styles.filters}>
        {options.map((key) => (
          <button
            key={key}
            aria-pressed={selected === key}
            onClick={() => setActive(key)}
          >
            {key} {rows.filter(filters[key]).length}
          </button>
        ))}
      </div>
      {action.error && (
        <p role="alert" className={`${controls.error} ${styles.error}`}>
          {action.error}
        </p>
      )}
      <ul className={`${controls.rows} ${styles.items}`}>
        {visible.map((row) => (
          <li key={row.sourceId}>
            <SourceMark row={row} size={23} />
            <div>
              <span dir="auto">{sourceTitle(row)}</span>
              {(row.label || row.year) && <small>{sourceDetails(row)}</small>}
              {row.why && <p>{row.why}</p>}
              {row.review && <p>{row.review.note}</p>}
              <div className={styles.links}>
                {row.cited && view.reader && (
                  <button
                    className={controls.textButton}
                    onClick={() => onLocate(row.sourceId)}
                  >
                    Show in answer
                  </button>
                )}
                {view.mode === 'live' && (
                  <button
                    className={controls.textButton}
                    disabled={action.pending}
                    onClick={() => void open(row)}
                  >
                    Open original <Icon name="external" size={14} />
                  </button>
                )}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
