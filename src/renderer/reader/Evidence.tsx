import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { animate } from 'motion';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Popover } from '@base-ui/react/popover';
import { Markdown } from '@pierre/words/react';
import { safeMarkdown } from './markdown';
import type {
  ArticleRef,
  Citation,
  Location,
  RunId,
  Source,
} from '../../engine/types';
import { useApi, useAction } from '../app/api';
import { SourceMark, sourceLabel, sourceTitle } from '../research/SourceArt';
import { IconButton, Icon } from '../ui/Icon';
import { LoadError } from '../ui/LoadError';
import { assetUrl } from './Photo';
import controls from '../ui/Controls.module.css';
import styles from './Evidence.module.css';

export type CitationHandle = Popover.Handle<unknown>;

export function CitationChip({
  handle,
  source,
  citation,
  group,
}: {
  handle: CitationHandle;
  source?: Source;
  citation: Citation;
  group: number[];
}) {
  const { occurrence, sourceId } = citation;
  return (
    <Popover.Trigger
      handle={handle}
      data-citations={group.join(' ')}
      data-source-id={sourceId}
      data-citation={occurrence}
      className={styles.chip}
      aria-label={`Source ${occurrence}${source ? ', ' + sourceTitle(source) : ''}`}
    >
      {source ? (
        <SourceMark row={source} size={14} />
      ) : (
        <Icon name="paper" size={13} />
      )}
      <span>{source ? sourceLabel(source) : occurrence}</span>
    </Popover.Trigger>
  );
}

export function where(location: Location) {
  switch (location.kind) {
    case 'paragraph':
      return [
        location.page !== undefined && `Page ${location.page}`,
        location.locator,
      ]
        .filter(Boolean)
        .join(', ');
    case 'time': {
      const seconds = Math.floor(location.startMs / 1000);
      return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    }
    case 'rows':
      return `Rows ${location.from}–${location.to}`;
    case 'image':
      return 'Image';
  }
}

interface Props {
  article: ArticleRef;
  runId: RunId;
  citations: Citation[];
  handle: CitationHandle;
}

function PassageText({ text }: { text: string }) {
  if (!/\$\S[^$\n]*\$/u.test(text)) return <p dir="auto">{text}</p>;
  const content = text
    .replace(/^\|\s*(\$[^$\n]+\$)\s*\|\s*\|\s*(\(\d+[a-z]?\))\s*$/iu, '$1 $2')
    .replace(/\$\$[^$]+\$\$|\$\S[^$\n]*?\$|[\\`*_~[\]<>#!|{}+-]/gu, (token) =>
      token.length === 1 ? '\\' + token : token,
    );
  return (
    <Markdown {...safeMarkdown} mode="static" dir="auto">
      {content}
    </Markdown>
  );
}

function Passage({ text, context }: { text: string; context?: boolean }) {
  const rows =
    text.includes(' | ') && text.includes('\n')
      ? text.split('\n').map((row) => row.split(' | '))
      : [];
  const rectangular =
    rows.length > 1 &&
    rows[0].length > 1 &&
    rows.every((row) => row.length === rows[0].length);
  return (
    <div className={context ? styles.context : undefined}>
      {rectangular ? (
        <div className={styles.table}>
          <table>
            <tbody>
              {rows.map((row, i) => (
                <tr key={i}>
                  {row.map((cell, j) => (
                    <td key={j}>
                      <PassageText text={cell} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <PassageText text={text} />
      )}
    </div>
  );
}

function Excerpt({
  article,
  runId,
  citations,
  start,
  navigate,
}: {
  start: number;
  navigate: (occurrence: number, pointer: boolean) => void;
} & Omit<Props, 'handle'>) {
  const api = useApi();
  const action = useAction();
  const [occurrence, setOccurrence] = useState(start);
  const [expanded, setExpanded] = useState(false);
  const index = citations.findIndex((c) => c.occurrence === occurrence);
  const { articleId, revision } = article;
  const query = useQuery({
    queryKey: ['evidence', articleId, revision, occurrence],
    queryFn: ({ signal }) =>
      api.articles.evidence.query(
        { articleId, revision, occurrence },
        { signal },
      ),
    staleTime: Infinity,
    placeholderData: keepPreviousData,
  });
  const evidence = query.data;
  const source = evidence?.source;
  const location = evidence?.location;
  const asset =
    evidence?.localAssetId ??
    (location?.kind === 'image'
      ? location.assetId
      : location?.kind === 'time'
        ? location.frameId
        : undefined);
  const canOpen = source && evidence?.canOpenOriginal;
  function change(delta: number, pointer: boolean) {
    const next = citations[index + delta];
    if (!next) return;
    navigate(next.occurrence, pointer);
    setOccurrence(next.occurrence);
    setExpanded(false);
    action.clear();
  }
  return (
    <>
      <div className={styles.top}>
        {source && <SourceMark row={source} size={18} />}
        <Popover.Title>
          {source?.label ?? 'Source'}
          {source?.year ? ` (${source.year})` : ''}
        </Popover.Title>
        {index >= 0 && citations.length > 1 && (
          <>
            <IconButton
              icon="prev"
              size={15}
              label="Previous citation"
              disabled={index === 0}
              onClick={(event) => change(-1, event.detail > 0)}
            />
            <IconButton
              icon="next"
              size={15}
              label="Next citation"
              disabled={index === citations.length - 1}
              onClick={(event) => change(1, event.detail > 0)}
            />
          </>
        )}
        <Popover.Close
          render={<IconButton icon="close" size={15} label="Close source" />}
        />
      </div>
      {query.isError && (
        <LoadError what="this passage" onRetry={() => void query.refetch()} />
      )}
      {evidence && source && (
        <>
          <h3 dir="auto">{sourceTitle(source)}</h3>
          <p className={styles.location}>{where(evidence.location)}</p>
          {asset && (
            <img
              alt="Source excerpt"
              className={styles.image}
              src={assetUrl(asset)}
            />
          )}
          {evidence.state === 'missing' && (
            <p>The original passage is unavailable.</p>
          )}
          {evidence.state === 'changed' && (
            <p>The original source has changed.</p>
          )}
          {expanded && evidence.previous && (
            <Passage text={evidence.previous} context />
          )}
          {evidence.text && <Passage text={evidence.text} />}
          {expanded && evidence.next && (
            <Passage text={evidence.next} context />
          )}
          <div className={styles.links} inert={query.isPlaceholderData}>
            {(evidence.next || evidence.previous) && (
              <button
                className={controls.textButton}
                onClick={() => setExpanded(!expanded)}
              >
                {expanded ? 'Hide context' : 'Show context'}
              </button>
            )}
            {canOpen && (
              <button
                className={controls.textButton}
                disabled={action.pending}
                onClick={() =>
                  void action.run(async () => {
                    await api.links.openSource.mutate({
                      runId,
                      sourceId: source.sourceId,
                      occurrence,
                    });
                  })
                }
              >
                Open original <Icon name="external" size={14} />
              </button>
            )}
          </div>
          {action.error && (
            <p className={controls.error} role="alert">
              {action.error}
            </p>
          )}
        </>
      )}
    </>
  );
}

export function Evidence({
  handle,
  article,
  runId,
  citations,
  onOpenChange,
}: Props & { onOpenChange: (open: boolean) => void }) {
  const ordered = useMemo(
    () => citations.toSorted((a, b) => a.occurrence - b.occurrence),
    [citations],
  );
  const [start, setStart] = useState<{
    key: number;
    occurrence: number;
    top: number;
    container: HTMLElement | null;
  }>();
  const body = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const [travel, setTravel] = useState<{
    viewport: Element;
    from: number;
    to: number;
    origin: DOMRect;
    anchor: { getBoundingClientRect: () => DOMRect };
  }>();

  useLayoutEffect(() => {
    const card = layer.current;
    if (!travel || !card) return;
    const { viewport, from, to, origin } = travel;
    const finish = () => setTravel(undefined);
    const hold = card.animate(
      { transform: `translate(${origin.left}px, ${origin.top}px)` },
      { fill: 'forwards' },
    );
    let destination: DOMRect | undefined;
    const motion = animate(0, 1, {
      duration: Math.min(0.3, 0.18 + Math.abs(to - from) / 4000),
      ease: [0.25, 0.46, 0.22, 1],
      onUpdate(progress) {
        if (!destination) {
          hold.cancel();
          destination = card.getBoundingClientRect();
        }
        const x = (origin.left - destination.left) * (1 - progress);
        const y = (origin.top - destination.top) * (1 - progress);
        card.style.translate = `${x}px ${y}px`;
        viewport.scrollTop = from + (to - from) * progress;
      },
      onComplete: finish,
    });
    viewport.addEventListener('wheel', finish, { passive: true });
    viewport.addEventListener('touchstart', finish, { passive: true });
    window.addEventListener('resize', finish);
    return () => {
      motion.stop();
      hold.cancel();
      card.style.removeProperty('translate');
      viewport.removeEventListener('wheel', finish);
      viewport.removeEventListener('touchstart', finish);
      window.removeEventListener('resize', finish);
    };
  }, [travel]);

  function navigate(occurrence: number, pointer: boolean) {
    if (body.current) body.current.scrollTop = 0;
    if (!start) return;
    const chip = start.container?.querySelector<HTMLButtonElement>(
      `[data-citations~="${occurrence}"]`,
    );
    if (!chip || chip.getAttribute('aria-expanded') === 'true') return;
    const details = chip.closest('details');
    if (details) details.open = true;
    const smooth =
      pointer && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    const compact = matchMedia('(max-width: 620px)').matches;
    const viewport = chip.closest('[role="region"]');
    const origin = layer.current?.getBoundingClientRect();
    if (viewport) {
      const view = viewport.getBoundingClientRect();
      const padding =
        parseFloat(getComputedStyle(viewport).scrollPaddingTop) || 0;
      const bottom =
        compact && origin ? Math.min(view.bottom, origin.top) : view.bottom;
      const top = Math.min(
        start.top,
        bottom - padding - chip.getBoundingClientRect().height,
      );
      chip.style.scrollMarginTop = `${Math.max(0, top - view.top - padding)}px`;
    }
    const from = viewport?.scrollTop ?? 0;
    chip.scrollIntoView({
      block: 'start',
      inline: 'nearest',
      behavior: 'instant',
    });
    chip.style.removeProperty('scroll-margin-top');
    if (smooth && viewport && origin) {
      const to = viewport.scrollTop;
      const landing = chip.getBoundingClientRect();
      viewport.scrollTop = from;
      setTravel({
        viewport,
        from,
        to,
        origin,
        anchor: { getBoundingClientRect: () => landing },
      });
    } else {
      setTravel(undefined);
    }
    handle.open(chip.id);
  }
  return (
    <Popover.Root
      handle={handle}
      onOpenChange={(open, { trigger, reason }) => {
        if (open && trigger && reason !== 'imperative-action') {
          const top = trigger.getBoundingClientRect().top;
          setStart((previous) => ({
            key: (previous?.key ?? 0) + 1,
            occurrence: Number(trigger.getAttribute('data-citation')),
            top,
            container: trigger.closest('article'),
          }));
        }
        if (!open || reason !== 'imperative-action') setTravel(undefined);
        onOpenChange(open);
      }}
    >
      <Popover.Portal>
        <Popover.Positioner
          className={styles.layer}
          ref={layer}
          anchor={travel?.anchor}
          align="start"
          sideOffset={9}
          collisionPadding={13}
        >
          <Popover.Popup
            aria-label="Citation"
            className={`${controls.popup} ${styles.popup}`}
          >
            <div ref={body} className={controls.popupBody}>
              {start && (
                <Excerpt
                  key={start.key}
                  start={start.occurrence}
                  navigate={navigate}
                  citations={ordered}
                  article={article}
                  runId={runId}
                />
              )}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
