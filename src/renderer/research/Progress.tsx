import type { RunView, Source } from '../../engine/types';
import type { Draft } from '../app/feeds';
import { issueText, Recovery } from './Recovery';
import { titleFor, Trace } from './Trace';
import styles from './Progress.module.css';

function writingStatus(view: RunView) {
  const { operation, part, parts } = view.primary;
  const active = view.status === 'running' || view.status === 'queued';
  if (view.issue) return issueText(view);
  if (!active || view.stage === 'queued') return titleFor(view);
  if (operation === 'verifying' || operation === 'drafting') {
    const verb = operation === 'verifying' ? 'Editing' : 'Writing';
    return part && parts && parts > 1
      ? `${verb} section ${part} of ${parts}`
      : `${verb} your answer`;
  }
  return titleFor(view);
}

export function Progress({
  view,
  rows,
  draft,
  onSources,
  onRead,
  inline = false,
}: {
  view: RunView;
  rows: Source[];
  draft?: Draft;
  onSources: () => void;
  onRead?: (partId?: string, from?: HTMLElement) => void;
  inline?: boolean;
}) {
  const { runId, issue, allowed, status } = view;
  const waitingForCapacity =
    issue?.code === 'RATE_LIMIT' && allowed.includes('pause');
  if (status === 'cancelled')
    return (
      <p className={inline ? styles.writing : styles.stopped}>
        Research stopped.
      </p>
    );
  if (!inline)
    return (
      <Trace
        view={view}
        rows={rows}
        draft={draft}
        onSources={onSources}
        onRead={onRead}
      />
    );
  const held = status === 'paused' || status === 'pausing';
  if (issue ? !waitingForCapacity : !allowed.includes('pause') && !held)
    return <Recovery inline view={view} key={issue?.taskId ?? runId} />;
  return (
    <p role="status" className={styles.writing}>
      {writingStatus(view)}
    </p>
  );
}
