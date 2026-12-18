import { useEffect, useState, type ReactNode } from 'react';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import { Popover } from '@base-ui/react/popover';
import type { PlannedSection, RunView, Source } from '../../engine/types';
import type { Draft } from '../app/feeds';
import { useAction, useApi } from '../app/api';
import { Article } from '../reader/Article';
import { plainDraft } from '../reader/markdown';
import { Icon, IconButton, type IconName } from '../ui/Icon';
import { lift, moving, out, retire } from '../ui/motion';
import { Recovery, issueText } from './Recovery';
import { SourceMark, SourceStack, sourceTitle } from './SourceArt';
import controls from '../ui/Controls.module.css';
import evidence from '../reader/Evidence.module.css';
import styles from './Trace.module.css';

export function titleFor(view: RunView) {
  if (view.status === 'paused') return 'Research paused';
  if (view.status === 'pausing') return 'Pausing research';
  if (view.status === 'cancelling') return 'Stopping research';
  if (view.status === 'cancelled') return 'Research stopped';
  if (view.status === 'interrupted') return 'Research interrupted';
  if (view.status === 'failed') return 'Research failed';
  if (view.issue?.code === 'TOOL_REQUIRED') return 'Waiting for media tools';
  if (view.issue?.code === 'TOOL_OUTDATED') return 'Update media tools';
  if (view.issue?.code === 'MEDIA_TIMEOUT') return 'Video timed out';
  const { operation, taskId, part, parts } = view.primary;
  const section =
    part && parts && parts > 1 ? ` section ${part} of ${parts}` : '';
  switch (view.stage) {
    case 'queued':
      return 'Waiting to start';
    case 'searching':
      if (operation === 'routing') return 'Understanding your question';
      if (operation === 'selecting') return 'Choosing sources';
      return 'Finding sources';
    case 'reading':
      return 'Reading sources';
    case 'listening':
      return operation === 'transcription'
        ? 'Transcribing video'
        : operation === 'slides'
          ? 'Selecting slides'
          : 'Reading captions';
    case 'checking':
      if (taskId === 'insights') return 'Looking for connections';
      if (operation === 'planning') return 'Planning the answer';
      return section ? 'Checking' + section : 'Checking the evidence';
    case 'writing':
      return section ? 'Writing' + section : 'Writing your answer';
    case 'finishing':
      return 'Finishing your answer';
    default:
      return 'Preparing your answer';
  }
}

function iconFor(view: RunView): IconName {
  if (view.issue) return 'warning';
  if (view.status === 'paused' || view.status === 'pausing') return 'pause';
  const { operation, taskId } = view.primary;
  switch (view.stage) {
    case 'queued':
      return 'clock';
    case 'searching':
      return operation === 'routing' ? 'chat' : 'search';
    case 'reading':
      return 'paper';
    case 'listening':
      return 'video';
    case 'checking':
      if (taskId === 'insights') return 'focus';
      return operation === 'planning' ? 'brief' : 'detail';
    default:
      return 'edit';
  }
}

function Elapsed({ view }: { view: RunView }) {
  const { elapsedMs, asOf, timing, remainingMs } = view.estimate;
  const [now, tick] = useState(Date.now());
  useEffect(() => {
    if (timing !== 'running') return;
    const timer = setInterval(() => tick(Date.now()), 5000);
    return () => clearInterval(timer);
  }, [timing]);
  const since = timing === 'running' ? Math.max(now - asOf, 0) : 0;
  const minutes = Math.floor((elapsedMs + since) / 60000);
  const spent =
    minutes < 1
      ? 'Under a minute'
      : minutes < 60
        ? `${minutes} min`
        : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  const left = Math.max(1, Math.ceil((remainingMs - since) / 60000));
  const estimated =
    timing === 'running' &&
    view.stage !== 'searching' &&
    view.stage !== 'queued' &&
    (view.stage !== 'reading' || view.estimate.basis !== 'prototype');
  const live = timing === 'running' && !view.issue;
  return (
    <div className={styles.line}>
      <Icon name="clock" />
      <span className={live ? styles.shimmer : undefined}>
        {spent} of research
        {estimated && <span className={styles.left}>~{left} min left</span>}
      </span>
    </div>
  );
}

function SourceLine({ view, row }: { view: RunView; row: Source }) {
  const api = useApi();
  const action = useAction();
  const content = (
    <>
      <SourceMark row={row} size={16} />
      <span dir="auto">{sourceTitle(row)}</span>
    </>
  );
  if (view.mode !== 'live')
    return <div className={styles.source}>{content}</div>;
  return (
    <button
      className={styles.source}
      disabled={action.pending}
      title="Open original"
      onClick={() =>
        void action.run(async () => {
          await api.links.openSource.mutate({
            runId: view.runId,
            sourceId: row.sourceId,
          });
        })
      }
    >
      {content}
      <Icon name="external" size={14} />
    </button>
  );
}

function PlannedSource({
  view,
  row,
  role,
  what,
}: {
  view: RunView;
  row: Source;
  role: string;
  what: string;
}) {
  const api = useApi();
  const action = useAction();
  return (
    <Popover.Root>
      <Popover.Trigger className={styles.source}>
        <SourceMark row={row} size={16} />
        <span dir="auto">{sourceTitle(row)}</span>
        <Icon name="next" size={14} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner
          className={evidence.layer}
          align="start"
          sideOffset={9}
          collisionPadding={13}
        >
          <Popover.Popup
            aria-label="Planned use"
            className={`${controls.popup} ${evidence.popup}`}
          >
            <div className={controls.popupBody}>
              <div className={evidence.top}>
                <SourceMark row={row} size={18} />
                <Popover.Title>
                  {row.label ?? 'Source'}
                  {row.year ? ` (${row.year})` : ''}
                </Popover.Title>
                <Popover.Close
                  render={
                    <IconButton icon="close" size={15} label="Close source" />
                  }
                />
              </div>
              <h3 dir="auto">{sourceTitle(row)}</h3>
              <p className={evidence.location}>Planned use in this section</p>
              <p dir="auto">{role}</p>
              <p dir="auto" className={styles.plan}>
                {what}
              </p>
              {view.mode === 'live' && (
                <div className={evidence.links}>
                  <button
                    className={controls.textButton}
                    disabled={action.pending}
                    onClick={() =>
                      void action.run(async () => {
                        await api.links.openSource.mutate({
                          runId: view.runId,
                          sourceId: row.sourceId,
                        });
                      })
                    }
                  >
                    Open original <Icon name="external" size={14} />
                  </button>
                </div>
              )}
              {action.error && (
                <p className={controls.error} role="alert">
                  {action.error}
                </p>
              )}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function List({ children }: { children: ReactNode[] }) {
  return (
    <ul className={styles.list}>
      <AnimatePresence initial={false} mode="popLayout">
        {children}
      </AnimatePresence>
    </ul>
  );
}

function Count({ value }: { value: number }) {
  return (
    <motion.span
      key={value}
      className={styles.roll}
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.227, ease: out }}
    >
      {value.toLocaleString('en')}
    </motion.span>
  );
}

const arriving = (i: number) =>
  lift(i ? -7 : -9, [57, 81, 103][i] ?? 29, 249, i ? 0 : 1.5, 275);

function useFacets(view: RunView) {
  const [facets, setFacets] = useState<{ taskId: string; label: string }[]>([]);
  const { operation, taskId, label } = view.primary;
  if (
    operation === 'discovering' &&
    taskId.startsWith('search-') &&
    label &&
    !facets.some((f) => f.taskId === taskId)
  )
    setFacets([...facets, { taskId, label }]);
  return facets;
}

function Searching({ view }: { view: RunView }) {
  const facets = useFacets(view).slice(-3).reverse();
  const { found } = view.counts;
  return (
    <motion.div {...lift(8, 70, 310)}>
      {found > 0 && (
        <p className={styles.count}>
          <Count value={found} /> {found === 1 ? 'source' : 'sources'} found
        </p>
      )}
      <List>
        {facets.map((f, i) => (
          <motion.li
            key={f.taskId}
            layout="position"
            {...arriving(i)}
            exit={retire}
            className={styles.facet}
          >
            <Icon name={i ? 'check' : 'search'} size={15} />
            <span>{f.label}</span>
          </motion.li>
        ))}
      </List>
    </motion.div>
  );
}

function Reading({ view, rows }: { view: RunView; rows: Source[] }) {
  const ids = [view.primary, ...view.secondary].map((a) => a.sourceId);
  const current = ids.flatMap(
    (id) => rows.find((r) => r.sourceId === id) ?? [],
  );
  const { acquired, selected } = view.counts;
  return (
    <motion.div {...lift(7, 186, 265)}>
      <p className={styles.count}>
        <Count value={acquired} /> of {selected} sources ready
      </p>
      <List>
        {current.slice(0, 3).map((row, i) => (
          <motion.li
            key={row.sourceId}
            layout="position"
            {...arriving(i)}
            exit={retire}
          >
            <SourceLine view={view} row={row} />
          </motion.li>
        ))}
      </List>
    </motion.div>
  );
}

function Questions({ questions }: { questions: string[] }) {
  return (
    <>
      <ol className={styles.questions}>
        <AnimatePresence initial={false}>
          {questions.map((q, i) => (
            <motion.li
              key={q}
              {...lift(
                Math.max(6, 10 - i),
                110 + Math.min(i, 6) * 45,
                380 - Math.min(i, 6) * 12,
                i < 2 ? 1.5 : 0,
              )}
            >
              <span>{String(i + 1).padStart(2, '0')}</span>
              <span dir="auto">{q}</span>
            </motion.li>
          ))}
        </AnimatePresence>
      </ol>
    </>
  );
}

function Section({
  view,
  rows,
  section,
  draft,
}: {
  view: RunView;
  rows: Source[];
  section: PlannedSection;
  draft: string;
}) {
  const [all, setAll] = useState(false);
  const planned = section.sources.flatMap((s) => {
    const row = rows.find((r) => r.sourceId === s.sourceId);
    return row ? [{ ...s, row }] : [];
  });
  const shown = all ? planned : planned.slice(0, 3);
  const writing = view.primary.operation === 'drafting';
  const paragraphs = plainDraft(draft)
    .split(/\n{2,}/)
    .filter((p) => p.trim());
  const text = (writing ? paragraphs.at(-1) : paragraphs[0]) ?? '';
  const label = writing ? 'Draft' : 'Draft, before checking';
  return (
    <>
      <motion.p className={styles.label} {...lift(7, 106, 280)}>
        Sources for this section
      </motion.p>
      <List>
        {shown.map((s, i) => (
          <motion.li
            key={s.sourceId}
            layout="position"
            {...lift(6, i < 3 ? 130 + i * 40 : (i - 3) * 40, 279, 0, 275)}
          >
            <PlannedSource
              view={view}
              row={s.row}
              role={s.role}
              what={s.what}
            />
          </motion.li>
        ))}
      </List>
      {planned.length > shown.length && (
        <motion.button
          className={styles.more}
          onClick={() => setAll(true)}
          {...lift(6, 250, 279)}
          exit={retire}
        >
          +{planned.length - shown.length} more{' '}
          {planned.length - shown.length === 1 ? 'source' : 'sources'}
          <Icon name="down" size={13} />
        </motion.button>
      )}
      <motion.div layout="position" {...lift(10, 160, 345, 1.8, 300)}>
        <AnimatePresence initial={false} mode="popLayout">
          <motion.p
            key={label}
            className={styles.label}
            {...lift(5, 0, 260, 1.7)}
            exit={retire}
          >
            {label}
          </motion.p>
        </AnimatePresence>
        <p
          className={styles.draft}
          data-writing={writing || undefined}
          dir="auto"
        >
          {text || 'Starting the draft…'}
        </p>
      </motion.div>
    </>
  );
}

function Mark({ state }: { state: 'done' | 'current' | 'planned' }) {
  const done = state === 'done';
  return (
    <motion.span
      className={styles.mark}
      initial={false}
      animate={
        done
          ? {
              scale: [0.77, 1.16, 1],
              backgroundColor: ['#ffffff45', '#ffffff30', '#ffffff1a'],
            }
          : { scale: 1, backgroundColor: '#ffffff00' }
      }
      transition={{ duration: 0.355, ease: [0.24, 0.6, 0.25, 1] }}
    >
      <svg viewBox="0 0 24 24" width={13} height={13} aria-hidden="true">
        <motion.path
          d="m4 12.5 5.1 5.1L20 6.4"
          fill="none"
          stroke="currentColor"
          strokeWidth={2.2}
          strokeLinecap="round"
          strokeLinejoin="round"
          initial={false}
          animate={{ pathLength: done ? 1 : 0, opacity: done ? 1 : 0 }}
          transition={{ duration: 0.255, delay: 0.048, ease: out }}
        />
      </svg>
      {state === 'current' && (
        <motion.span
          layoutId="dot"
          transition={{ duration: 0.395, ease: [0.28, 0.6, 0.2, 1] }}
        />
      )}
      {state === 'planned' && <span />}
    </motion.span>
  );
}

function Outline({
  outline,
  done,
  current,
}: {
  outline: PlannedSection[];
  done: number;
  current: number;
}) {
  return (
    <motion.ol
      id="sections"
      className={styles.sections}
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: 'auto', opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={{ duration: 0.39, ease: [0.22, 0.72, 0.17, 1] }}
    >
      {outline.map((s, i) => {
        const state =
          i < done ? 'done' : i + 1 === current ? 'current' : 'planned';
        const n = Math.min(i, 3);
        return (
          <motion.li
            key={s.title}
            data-state={state}
            {...lift(
              -[8, 10, 10, 8][n],
              [60, 114, 152, 184][n] + Math.max(0, i - 3) * 24,
              269 - n * 8,
            )}
          >
            <Mark state={state} />
            <motion.span
              key={state === 'done' ? 'done' : 'open'}
              dir="auto"
              initial={state === 'done' ? { opacity: 0, x: -4 } : false}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.26, delay: 0.128, ease: out }}
            >
              {s.title}
            </motion.span>
          </motion.li>
        );
      })}
    </motion.ol>
  );
}

export function Trace({
  view,
  rows,
  draft,
  onSources,
  onRead,
}: {
  view: RunView;
  rows: Source[];
  draft?: Draft;
  onSources: () => void;
  onRead?: (partId?: string, from?: HTMLElement) => void;
}) {
  const [open, setOpen] = useState(true);
  const { stage, issue, allowed, counts, reader, outline, insights } = view;
  const held =
    !issue && (view.status === 'paused' || view.status === 'pausing');
  const search = stage === 'searching' || stage === 'queued';
  const done =
    reader?.orderedPartIds.filter((id) => id !== 'opening').length ?? 0;
  const part = view.primary.part ?? 0;
  const section =
    (view.primary.operation === 'drafting' || stage === 'checking') && part
      ? outline?.[part - 1]
      : undefined;
  const text =
    draft && draft.partId === reader?.draftPartId ? draft.markdown : '';
  const sections = !!outline && !!reader;
  const selected = rows.filter((s) => s.selected);
  const group = [
    ...selected.filter((s) => s.kind === 'web').slice(0, 2),
    ...selected.filter((s) => s.kind === 'video'),
    ...selected.filter((s) => s.kind !== 'web' && s.kind !== 'video'),
  ];
  const title = issue ? issueText(view) : titleFor(view);
  const icon = iconFor(view);
  const live =
    !issue && (view.status === 'running' || view.status === 'queued');
  const scene = search
    ? 'search'
    : stage === 'reading' || stage === 'listening'
      ? 'reading'
      : section
        ? 'section-' + part
        : insights && !reader
          ? 'questions'
          : 'none';
  const step = (
    <>
      <span className={styles.icon}>
        <AnimatePresence initial={false} mode="popLayout">
          <motion.span
            key={icon}
            initial={{ opacity: 0, rotate: -14, scale: 0.73 }}
            animate={{ opacity: 1, rotate: 0, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.28, ease: out }}
          >
            <Icon name={icon} />
          </motion.span>
        </AnimatePresence>
      </span>
      <AnimatePresence initial={false} mode="popLayout">
        <motion.span
          key={title}
          className={`${styles.title} ${live ? styles.shimmer : ''}`}
          {...lift(5, 0, 260, 1.7)}
          exit={retire}
        >
          {title}
        </motion.span>
      </AnimatePresence>
    </>
  );
  const line = { layout: 'position' as const, transition: moving(330) };
  return (
    <LayoutGroup id={view.runId}>
      <section className={styles.trace} aria-label="Research">
        <motion.div layout="position" {...lift(6, 0, 280, 0, 330)}>
          <Elapsed view={view} />
        </motion.div>
        {!search && counts.selected > 0 && (
          <motion.button
            className={`${styles.line} ${styles.link}`}
            onClick={onSources}
            layout="position"
            {...lift(9, 99, 285, 0, 330)}
          >
            <Icon name="paper" />
            <span>
              {stage === 'reading' || stage === 'listening'
                ? 'Selected'
                : 'Read'}
            </span>
            <motion.span
              key={insights ? 'connected' : 'reading'}
              className={styles.pill}
              initial={insights ? { opacity: 0.32, scale: 0.96 } : false}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.29, ease: out }}
            >
              <SourceStack rows={group} size={15} />
              {counts.selected} {counts.selected === 1 ? 'source' : 'sources'}
            </motion.span>
            <Icon name="next" size={13} />
          </motion.button>
        )}
        {sections ? (
          <motion.button
            className={`${styles.line} ${styles.link}`}
            aria-expanded={open}
            aria-controls="sections"
            aria-live="polite"
            onClick={() => setOpen(!open)}
            {...line}
          >
            {step}
            <motion.span
              className={styles.disclose}
              initial={false}
              animate={{ rotate: open ? 90 : 0 }}
              transition={{ duration: 0.27, ease: out }}
            >
              <Icon name="next" size={13} />
            </motion.span>
          </motion.button>
        ) : (
          <motion.div
            className={styles.line}
            aria-live="polite"
            layout="position"
            {...lift(9, 60, 325, 2, 330)}
          >
            {step}
          </motion.div>
        )}
        <AnimatePresence initial={false}>
          {outline && reader && open && (
            <Outline outline={outline} done={done} current={part} />
          )}
        </AnimatePresence>
        {!allowed.includes('pause') && !held && (
          <motion.div className={styles.controls} {...line}>
            <Recovery view={view} key={issue?.taskId ?? view.runId} />
          </motion.div>
        )}
        <AnimatePresence initial={false} mode="popLayout">
          {(scene === 'questions' || section) && (
            <motion.h3
              key="heading"
              className={section ? styles.question : styles.heading}
              dir="auto"
              layout="position"
              {...lift(15, 25, 445, 3, 500)}
              exit={retire}
            >
              {section ? section.question : 'Questions worth checking'}
            </motion.h3>
          )}
        </AnimatePresence>
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div
            key={scene}
            className={styles.stage}
            exit={retire}
            {...line}
          >
            {scene === 'search' && <Searching view={view} />}
            {scene === 'reading' && <Reading view={view} rows={rows} />}
            {scene === 'questions' && insights && (
              <Questions questions={insights} />
            )}
            {section && (
              <Section view={view} rows={rows} section={section} draft={text} />
            )}
          </motion.div>
        </AnimatePresence>
        {reader && done > 0 && (
          <motion.div
            className={styles.findings}
            layout="position"
            {...lift(9, 92, 320, 0, 388)}
          >
            <p className={styles.label}>
              <Count value={done} /> checked{' '}
              {done === 1 ? 'finding' : 'findings'}
            </p>
            <Article
              view={view}
              reader={reader}
              rows={rows}
              onSources={onSources}
              onRead={onRead}
              findings
            />
          </motion.div>
        )}
      </section>
    </LayoutGroup>
  );
}
