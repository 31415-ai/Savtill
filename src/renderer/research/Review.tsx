import { useEffect, useState, type Ref } from 'react';
import { Checkbox } from '@base-ui/react/checkbox';
import { motion } from 'motion/react';
import type {
  Review as ReviewState,
  RunView,
  Source,
  SourceKind,
} from '../../engine/types';
import { useWorkspace } from '../app/workspace';
import type { ReviewCommands } from './useReview';
import {
  SourceMark,
  SourceStack,
  sourceKinds,
  sourceTitle,
  sourceDetails,
} from './SourceArt';
import { Icon } from '../ui/Icon';
import { lift, retire } from '../ui/motion';
import controls from '../ui/Controls.module.css';
import styles from './Review.module.css';

function Countdown({ review }: { review: ReviewState }) {
  const [, tick] = useState(0);
  const timer = review.timer;
  const ticking = timer.state === 'ticking';
  useEffect(() => {
    if (!ticking) return;
    const id = setInterval(() => tick((value) => value + 1), 200);
    return () => clearInterval(id);
  }, [ticking]);
  const remaining = ticking ? timer.deadlineAt - Date.now() : timer.remainingMs;
  const ms = Math.min(review.durationMs, Math.max(0, remaining));
  return (
    <span className={styles.countdown} aria-hidden="true">
      <svg
        width="17"
        height="17"
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
      >
        <circle cx="10" cy="10" r="8.1" opacity=".2" />
        <circle
          cx="10"
          cy="10"
          r="8.1"
          transform="rotate(-90 10 10)"
          pathLength="100"
          strokeDasharray="100"
          strokeDashoffset={100 * (1 - ms / review.durationMs)}
        />
        <path
          d={ticking ? 'M10 5.5v4.9l3 1.8' : 'M8.2 7v6m3.6-6v6'}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.6"
        />
      </svg>
      <span>{Math.ceil(ms / 1000)}s</span>
    </span>
  );
}

function Choice({
  checked,
  partial = false,
  label,
  onChange,
  disabled,
}: {
  checked: boolean;
  partial?: boolean;
  label: string;
  disabled: boolean;
  onChange: (selected: boolean) => void;
}) {
  return (
    <Checkbox.Root
      aria-label={label}
      checked={checked}
      indeterminate={partial}
      onCheckedChange={onChange}
      disabled={disabled}
      className={styles.checkbox}
    >
      <Checkbox.Indicator>
        <Icon name={partial ? 'partial' : 'check'} size={14} />
      </Checkbox.Indicator>
    </Checkbox.Root>
  );
}

interface GroupProps {
  kind: SourceKind;
  rows: Source[];
  actions: ReviewCommands;
}
function Group({ kind, rows, actions }: GroupProps) {
  const [open, setOpen] = useState(false);
  const count = rows.filter((r) => r.selected).length;
  const editable = rows.filter((r) => !r.pinned);
  const complete = editable.every((r) => r.selected);
  const { label, icon } = sourceKinds[kind];
  const preview = rows.find((row) => row.selected) ?? rows[0];
  const select = (target: Source[], checked: boolean) => {
    void actions.select(target, checked).catch(() => {});
  };
  return (
    <div className={styles.group}>
      <button
        className={styles.category}
        aria-label={`${label}, ${count} of ${rows.length} selected`}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span className={styles.kind}>
          <Icon name={icon} size={kind === 'video' ? 21 : 19} />
        </span>
        <span className={styles.identity}>
          <SourceStack rows={rows} size={21} />
        </span>
        <span className={styles.type}>
          {label}{' '}
          <span>
            {count === rows.length ? rows.length : `${count}/${rows.length}`}
          </span>
        </span>
        <span className={styles.preview}>
          <span dir="auto">{sourceTitle(preview)}</span>
        </span>
        <span className={styles.chevron}>
          <Icon name="expand" size={15} />
        </span>
      </button>
      {open && (
        <div className={styles.fold}>
          {editable.length > 1 && (
            <label className={styles.all}>
              <Choice
                checked={complete}
                partial={!complete && editable.some((r) => r.selected)}
                label={`Select all ${label}`}
                disabled={actions.pending}
                onChange={(checked) => select(editable, checked)}
              />
              Select all
            </label>
          )}
          {rows.map((row) => (
            <label key={row.sourceId} className={styles.row}>
              <Choice
                checked={row.selected}
                label={sourceTitle(row)}
                disabled={actions.pending || row.pinned}
                onChange={(checked) => select([row], checked)}
              />
              <SourceMark row={row} size={23} />
              <span>
                <span dir="auto">{sourceTitle(row)}</span>
                {(row.label || row.year || (row.pinned && !row.why)) && (
                  <small>
                    {[sourceDetails(row), row.pinned && !row.why && 'Provided']
                      .filter(Boolean)
                      .join(', ')}
                  </small>
                )}
                {row.why && <small>{row.why}</small>}
              </span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

interface Props {
  view: RunView;
  review: ReviewState;
  rows: Source[];
  actions: ReviewCommands;
  onSources: () => void;
  ref?: Ref<HTMLElement>;
}

export function Review({ view, review, rows, actions, onSources, ref }: Props) {
  const [detail, setDetail] = useState(false);
  const draft = useWorkspace((s) => s.drafts[`review:${view.runId}`]);
  const edited = !!draft && (!!draft.text.trim() || draft.fileIds.length > 0);
  const videos = rows.filter((s) => s.kind === 'video' && !s.pinned);
  const included = videos.some((s) => s.selected);
  const enabled = review.selected > 0;
  const ticking = review.timer.state === 'ticking';
  const canSearch = view.allowed.includes('refine_search');
  const changedFiles = !!draft?.fileIds.length;
  const ready =
    !actions.pending &&
    ((changedFiles && canSearch) ||
      (enabled && view.allowed.includes('confirm')));
  const restore = rows.filter((source) => source.recommended && !source.pinned);
  return (
    <motion.section
      ref={ref}
      aria-label="Review sources"
      className={styles.review}
      exit={{
        ...retire,
        y: -9,
        transition: { ...retire.transition, duration: 0.182 },
      }}
    >
      <motion.button
        className={`${controls.activity} ${styles.search}`}
        onClick={onSources}
        {...lift(6, 0, 265)}
      >
        <Icon name="search" />
        Searched the web
        <Icon name="next" size={14} />
      </motion.button>
      <motion.div className={styles.heading} {...lift(10, 38, 352, 1.6)}>
        <p>
          I found{' '}
          <strong>
            {review.total.toLocaleString('en')}{' '}
            {review.total === 1 ? 'source' : 'sources'}
          </strong>
          .
        </p>
        <div className={styles.layout} role="group" aria-label="Source layout">
          <button
            aria-pressed={!detail}
            aria-label="Compact"
            title="Compact"
            onClick={() => setDetail(false)}
          >
            <Icon name="brief" size={16} />
          </button>
          <button
            aria-pressed={detail}
            aria-label="Detailed"
            title="Detailed"
            onClick={() => setDetail(true)}
          >
            <Icon name="detail" size={16} />
          </button>
        </div>
      </motion.div>
      <motion.div
        className={styles.groups}
        data-detail={detail ? 'icons' : undefined}
        {...lift(16, 86, 350)}
      >
        {Object.keys(sourceKinds).map((id) => {
          const group = rows.filter((s) => s.kind === id);
          return group.length ? (
            <Group
              key={id}
              rows={group}
              kind={group[0].kind}
              actions={actions}
            />
          ) : null;
        })}
      </motion.div>
      {actions.error && (
        <p role="alert" className={controls.error}>
          {actions.error}
        </p>
      )}
      <motion.div className={styles.decision} {...lift(9, 128, 290)}>
        {!enabled && restore.length > 0 ? (
          <button
            disabled={actions.pending}
            className={`${controls.textButton} ${styles.toggle}`}
            onClick={() => void actions.select(restore, true).catch(() => {})}
          >
            Restore selection
          </button>
        ) : (
          !!videos.length &&
          !edited && (
            <button
              disabled={actions.pending}
              className={`${controls.textButton} ${styles.toggle}`}
              onClick={() =>
                void actions.select(videos, !included).catch(() => {})
              }
            >
              {included ? 'Skip YouTube' : 'Include YouTube'}
            </button>
          )
        )}
        {canSearch && !changedFiles && (edited || !enabled) && (
          <button
            disabled={actions.pending}
            className={`${controls.textButton} ${styles.pause}`}
            onClick={() => void actions.submit(draft, true).catch(() => {})}
          >
            Search again
          </button>
        )}
        {!edited && (
          <button
            disabled={actions.pending || !enabled}
            className={`${controls.textButton} ${styles.pause}`}
            onClick={() =>
              void (ticking ? actions.hold() : actions.resume()).catch(() => {})
            }
          >
            {ticking ? 'Pause auto-start' : 'Resume auto-start'}
          </button>
        )}
        <button
          className={`${controls.primary} ${styles.start}`}
          disabled={!ready}
          onClick={() => void actions.submit(draft).catch(() => {})}
        >
          {changedFiles && canSearch
            ? 'Search again'
            : edited
              ? 'Send and start'
              : 'Start now'}
          {!edited && <Countdown review={review} />}
        </button>
      </motion.div>
    </motion.section>
  );
}
