import { AnimatePresence, motion } from 'motion/react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { RunId, RunView, Session, Turn } from '../../engine/types';
import { useApi } from '../app/api';
import { useSession, useSources } from '../app/queries';
import { useRun } from '../app/feeds';
import { useWorkspace } from '../app/workspace';
import { Article } from '../reader/Article';
import { Progress } from '../research/Progress';
import { Review } from '../research/Review';
import { useReview } from '../research/useReview';
import { SourceSheet } from '../research/SourceSheet';
import { Icon, IconButton } from '../ui/Icon';
import { LoadError } from '../ui/LoadError';
import { Composer } from './Composer';
import { land } from './launch';
import { Attachments } from './Attachments';
import { Header } from './Header';
import { QuoteSelection } from './QuoteSelection';
import { UsageButton } from './Usage';
import { useReadingPosition } from './useReadingPosition';
import controls from '../ui/Controls.module.css';
import styles from './Conversation.module.css';

function Failed({ what, onRetry }: { what: string; onRetry: () => void }) {
  return <LoadError what={what} onRetry={onRetry} className={styles.notice} />;
}

function Question({ turn, runId }: { turn: Turn; runId: RunId }) {
  return (
    <>
      <Attachments files={turn.files} />
      {(!!turn.prompt || turn.selection) && (
        <div className={styles.own} data-question>
          {turn.selection && <blockquote>{turn.selection.quote}</blockquote>}
          <span dir="auto">{turn.prompt}</span>
        </div>
      )}
      <UsageButton runId={runId} />
    </>
  );
}

type Locate = (sourceId: string, articleId?: string) => void;
type Show = (element: HTMLElement, at?: number) => void;

function useResponse(runId: RunId) {
  const query = useRun(runId);
  const state = query.data;
  const trace = state?.view;
  const tracing =
    (trace?.intent === 'research' || trace?.intent === 'research_more') &&
    !trace.reader?.final;
  const view = useMemo(
    () => (trace && tracing ? { ...trace, reader: null } : trace),
    [trace, tracing],
  );
  const rows = useSources(runId, !!view?.counts.found);
  const actions = useReview(
    runId,
    view?.review ?? null,
    !!view?.allowed.includes('refine_search'),
  );
  const readable =
    !tracing &&
    !!view?.reader &&
    (view.reader.final ||
      view.reader.orderedPartIds.length > 0 ||
      !!state?.draft?.markdown.trim());
  return { query, view, trace, rows, actions, readable };
}

function Response({
  response,
  locate,
  onOpening,
  show,
}: {
  response: ReturnType<typeof useResponse>;
  locate: Locate;
  onOpening?: (article: HTMLElement) => void;
  show: Show;
}) {
  const [listing, setListing] = useState(false);
  const { query, view, trace, rows, actions, readable } = response;
  const [reading, setReading] = useState<string>();
  const origin = useRef<{ from: HTMLElement; top: number }>(undefined);
  const page = useRef<HTMLDivElement>(null);
  const read = useCallback((partId?: string, from?: HTMLElement) => {
    if (from) origin.current = { from, top: from.getBoundingClientRect().top };
    setReading(partId);
  }, []);
  useLayoutEffect(() => {
    if (reading) {
      if (page.current) show(page.current);
      return;
    }
    const back = origin.current;
    origin.current = undefined;
    if (back?.from.isConnected) show(back.from, back.top);
  }, [reading, show]);
  const [traced, setTraced] = useState(false);
  if (
    !traced &&
    (view?.intent === 'research' || view?.intent === 'research_more') &&
    !view.reader?.final
  )
    setTraced(true);
  const showOpening = useCallback(
    (article: HTMLElement) => {
      if (traced) onOpening?.(article);
    },
    [traced, onOpening],
  );
  if (!view)
    return query.isError ? (
      <Failed what="this research" onRetry={() => void query.refetch()} />
    ) : null;
  const sources = rows.data ?? [];
  const onSources = () => setListing(true);
  return (
    <>
      {query.disconnected && (
        <p role="status" className={styles.notice}>
          Reconnecting…
        </p>
      )}
      {rows.isError && (
        <Failed what="the sources" onRetry={() => void rows.refetch()} />
      )}
      <AnimatePresence initial={false} mode="popLayout">
        {view.review && (
          <Review
            key="review"
            view={view}
            rows={sources}
            review={view.review}
            actions={actions}
            onSources={onSources}
          />
        )}
      </AnimatePresence>
      {!view.review && (
        <>
          {readable && view.reader && !reading && (
            <Article
              key={view.reader.articleId}
              reader={view.reader}
              draft={query.data?.draft}
              rows={sources}
              view={view}
              onSources={onSources}
              onOpening={showOpening}
              reveal={traced}
            />
          )}
          <div ref={page} className={styles.response}>
            {reading && trace?.reader && (
              <Article
                key={trace.reader.articleId}
                reader={trace.reader}
                rows={sources}
                view={trace}
                onSources={onSources}
                reading={reading}
                onRead={read}
              />
            )}
            <div
              className={reading ? styles.away : undefined}
              inert={!!reading}
            >
              <Progress
                inline={readable}
                view={trace ?? view}
                rows={sources}
                draft={query.data?.draft}
                onSources={onSources}
                onRead={read}
              />
            </div>
          </div>
        </>
      )}
      <AnimatePresence>
        {listing && (
          <SourceSheet
            view={view}
            rows={sources}
            close={() => setListing(false)}
            onLocate={(id) => {
              setListing(false);
              requestAnimationFrame(() => locate(id, view.reader?.articleId));
            }}
          />
        )}
      </AnimatePresence>
    </>
  );
}

function OtherTurn({
  turn,
  locate,
  show,
}: {
  turn: Turn;
  locate: Locate;
  show: Show;
}) {
  const [index, setIndex] = useState(turn.runIds.length - 1);
  const runId = turn.runIds[index];
  const response = useResponse(runId);
  return (
    <>
      <Question turn={turn} runId={runId} />
      <Response key={runId} response={response} locate={locate} show={show} />
      {turn.runIds.length > 1 && (
        <Versions turn={turn} index={index} setIndex={setIndex} />
      )}
    </>
  );
}

function Versions({
  turn,
  index,
  setIndex,
  ongoing,
}: {
  turn: Turn;
  index: number;
  setIndex: (index: number) => void;
  ongoing?: boolean;
}) {
  return (
    <div className={styles.versions}>
      <IconButton
        label="Previous answer"
        icon="prev"
        disabled={!index}
        onClick={() => setIndex(index - 1)}
      />
      {index + 1} / {turn.runIds.length}
      <IconButton
        label="Next answer"
        icon="next"
        disabled={index === turn.runIds.length - 1}
        onClick={() => setIndex(index + 1)}
      />
      {ongoing && index < turn.runIds.length - 1 && (
        <button
          className={controls.textButton}
          onClick={() => setIndex(turn.runIds.length - 1)}
        >
          Back to research
        </button>
      )}
    </div>
  );
}

function Suggestions({ view, close }: { view: RunView; close: () => void }) {
  const prompts = view.reader
    ? [
        'Explain this in simpler terms',
        'What is still uncertain?',
        'Show me a concrete example',
      ]
    : [
        'Focus on the key findings',
        'Use primary sources',
        'Include more recent papers',
      ];
  const choose = (text: string) => {
    const target = view.review ? `review:${view.runId}` : view.sessionId;
    const current = useWorkspace.getState();
    current.draft(target, {
      ...(current.drafts[target] ?? { fileIds: [] }),
      text,
    });
    close();
  };
  return (
    <div className={styles.prompts}>
      <div className={styles.choices}>
        {prompts.map((text) => (
          <button
            key={text}
            onClick={() => choose(text)}
            onFocus={(e) => {
              const button = e.currentTarget;
              if (button.matches(':focus-visible'))
                button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            }}
          >
            {text}
          </button>
        ))}
      </div>
      <IconButton icon="close" label="Close suggestions" onClick={close} />
    </div>
  );
}

function Thread({
  session,
  turn,
  runId,
  index,
  setIndex,
}: {
  session: Session;
  turn: Turn;
  runId: RunId;
  index: number;
  setIndex: (index: number) => void;
}) {
  const response = useResponse(runId);
  const { view, actions, readable } = response;
  const review = view?.review;
  const [prompts, setPrompts] = useState(false);
  const { viewport, content, below, above, onScroll, jump, locate, reveal } =
    useReadingPosition(session.position);
  const currentTurn = useRef<HTMLDivElement>(null);
  const reply = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const question =
      currentTurn.current?.querySelector<HTMLElement>('[data-question]');
    const form = reply.current?.querySelector('form');
    if (question && form) land(question, form);
  }, [turn.turnId]);
  const openArticle = useCallback(
    (article: HTMLElement) => {
      const bounds = viewport.current?.getBoundingClientRect();
      const turn = currentTurn.current?.getBoundingClientRect();
      if (
        bounds &&
        turn &&
        turn.top < bounds.bottom &&
        turn.bottom > bounds.top
      )
        reveal(article);
    },
    [reveal, viewport],
  );
  const previous = useRef(session.latestRunId);
  useLayoutEffect(() => {
    if (previous.current === session.latestRunId) return;
    previous.current = session.latestRunId;
    if (currentTurn.current) reveal(currentTurn.current);
  }, [session.latestRunId, reveal]);
  const reviewing = !!review;
  useLayoutEffect(() => {
    if (!reviewing) return;
    const show = () => {
      const section = currentTurn.current?.querySelector('section');
      const buttons = section?.lastElementChild?.getBoundingClientRect();
      const bounds = viewport.current?.getBoundingClientRect();
      if (section && buttons && bounds && buttons.bottom > bounds.bottom)
        reveal(section);
    };
    show();
    window.addEventListener('resize', show);
    return () => window.removeEventListener('resize', show);
  }, [reviewing, reveal, viewport]);
  const suggest = () => {
    if (review && !prompts) void actions.hold().catch(() => {});
    setPrompts(!prompts);
  };
  const working = !!view && !review && !readable;
  return (
    <>
      <Header view={view} suggest={working ? undefined : suggest} />
      <motion.div
        layoutScroll
        aria-label="Conversation"
        role="region"
        className={`${controls.scroll} ${styles.chat}`}
        ref={viewport}
        onScroll={onScroll}
        data-above={above || undefined}
        data-below={(below && !review) || undefined}
      >
        <div
          ref={content}
          className={styles.content}
          data-working={working || undefined}
          data-review={!!review || undefined}
        >
          {session.turns.map((item) => {
            if (!item.runIds.length) return null;
            const current = item.turnId === turn.turnId;
            return (
              <div
                key={item.turnId}
                className={styles.turn}
                ref={current ? currentTurn : undefined}
                data-current={current || undefined}
              >
                {current ? (
                  <>
                    <Question turn={turn} runId={runId} />
                    <Response
                      key={runId}
                      response={response}
                      locate={locate}
                      onOpening={openArticle}
                      show={reveal}
                    />
                    {turn.runIds.length > 1 && (
                      <Versions
                        turn={turn}
                        index={index}
                        setIndex={setIndex}
                        ongoing={
                          session.status !== 'completed' &&
                          session.status !== 'cancelled'
                        }
                      />
                    )}
                  </>
                ) : (
                  <OtherTurn
                    key={item.runIds.at(-1)}
                    turn={item}
                    locate={locate}
                    show={reveal}
                  />
                )}
              </div>
            );
          })}
        </div>
      </motion.div>
      {!review && (
        <QuoteSelection viewport={viewport} sessionId={session.sessionId} />
      )}
      <div className={styles.reply} ref={reply}>
        {below && !prompts && !review && (
          <button
            className={styles.jump}
            aria-label="Jump to latest"
            title="Jump to latest"
            onClick={jump}
          >
            <Icon name="down" size={18} />
          </button>
        )}
        {prompts && view && (
          <Suggestions view={view} close={() => setPrompts(false)} />
        )}
        <Composer
          sessionId={session.sessionId}
          view={view}
          editor={review ? actions : undefined}
          onSend={() => setPrompts(false)}
        />
      </div>
    </>
  );
}

export function Conversation({ sessionId }: { sessionId: string }) {
  const api = useApi();
  const submitted = useWorkspace((s) => s.submittedRunId);
  const query = useSession(sessionId);
  const selected = useRef<string | null>(null);
  const [version, setVersion] = useState<RunId | null>(null);
  const session = query.data;
  useEffect(() => {
    if (
      !submitted ||
      !session ||
      query.isFetching ||
      session.turns.some((item) => item.runIds.includes(submitted))
    )
      return;
    const controller = new AbortController();
    void api.runs.snapshot
      .query({ runId: submitted }, { signal: controller.signal })
      .then((view) => {
        const current = useWorkspace.getState();
        if (
          !controller.signal.aborted &&
          current.sessionId === sessionId &&
          current.submittedRunId === submitted &&
          view.sessionId !== sessionId
        )
          current.open(view.sessionId);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [api, submitted, session, sessionId, query.isFetching]);
  const turn =
    session?.turns.find((item) => item.runIds.at(-1) === session.latestRunId) ??
    session?.turns.at(-1);
  if (!session || !turn?.runIds.length)
    return (
      <>
        <Header />
        {(query.isError || session) && (
          <Failed what="this chat" onRetry={() => void query.refetch()} />
        )}
      </>
    );
  const index =
    selected.current === session.latestRunId &&
    version &&
    turn.runIds.includes(version)
      ? turn.runIds.indexOf(version)
      : turn.runIds.length - 1;
  const setIndex = (index: number) => {
    selected.current = session.latestRunId;
    setVersion(turn.runIds[index]);
  };
  return (
    <Thread
      session={session}
      turn={turn}
      runId={turn.runIds[index]}
      index={index}
      setIndex={setIndex}
    />
  );
}
