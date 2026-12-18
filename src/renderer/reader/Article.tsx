import {
  Fragment,
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { Popover } from '@base-ui/react/popover';
import { motion } from 'motion/react';
import { lift, moving, revealAnswer, settle } from '../ui/motion';
import { Markdown, type ReactiveIslands } from '@pierre/words/react';
import type {
  ArticlePart,
  ArticleRef,
  ReaderState,
  RunView,
  Source,
} from '../../engine/types';
import type { Draft as DraftSignal } from '../app/feeds';
import { useApi, useAction, useAppInfo } from '../app/api';
import { useDemo } from '../setup/Opening';
import { refreshSession } from '../app/queries';
import { useWorkspace } from '../app/workspace';
import { Icon, IconButton } from '../ui/Icon';
import { LoadError } from '../ui/LoadError';
import { SourceStack } from '../research/SourceArt';
import { Draft } from './Draft';
import { CitationChip, Evidence, type CitationHandle } from './Evidence';
import { Widget } from './Widget';
import { Photo } from './Photo';
import { annotate, safeMarkdown } from './markdown';
import controls from '../ui/Controls.module.css';
import styles from './Reader.module.css';

interface TextProps {
  part: ArticlePart;
  handle: CitationHandle;
  sources: Map<string, Source>;
}

const TextPart = memo(function TextPart({ part, handle, sources }: TextProps) {
  const { blocks, widgets } = part;
  const marked = blocks.map((block) => annotate(block, widgets));
  const unplaced = widgets.filter(
    (widget) => !marked.some((b) => b.embedded.has(widget.widgetId)),
  );
  return (
    <section data-part-id={part.partId}>
      {part.title && <h2>{part.title}</h2>}
      {blocks.map((block, i) => {
        const { markdown, summary, embedded, groups } = marked[i];
        const islands: ReactiveIslands = {
          cite: {
            inline: true,
            fallback: '?',
            render: ({ label }) => {
              const group = groups.get(Number(label));
              if (!group) return <></>;
              const citation = block.citations.find(
                (c) => c.occurrence === Number(label),
              );
              return citation ? (
                <CitationChip
                  handle={handle}
                  source={sources.get(citation.sourceId)}
                  citation={citation}
                  group={group}
                />
              ) : null;
            },
          },
          widget: {
            fallback: '',
            render: ({ id }) => {
              const widget =
                embedded.has(id) && widgets.find((w) => w.widgetId === id);
              return widget ? <Widget article={part} widget={widget} /> : null;
            },
          },
        };
        const content = (
          <Markdown mode="static" {...safeMarkdown} islands={islands}>
            {markdown}
          </Markdown>
        );
        return (
          <div data-block-id={block.blockId} key={block.blockId}>
            {block.imageAssetId && (
              <Photo assetId={block.imageAssetId} caption={block.imageAlt} />
            )}
            {summary ? (
              <details>
                <summary>{summary}</summary>
                {content}
              </details>
            ) : (
              content
            )}
          </div>
        );
      })}
      {unplaced.map((widget) => (
        <Widget article={part} widget={widget} key={widget.widgetId} />
      ))}
    </section>
  );
});

type Read = (partId?: string, from?: HTMLElement) => void;

const Finding = memo(function Finding({
  part,
  handle,
  sources,
  onRead,
}: TextProps & { onRead?: Read }) {
  const lead = part.blocks
    .map((block) => ({ block, marked: annotate(block, part.widgets) }))
    .find(({ block, marked }) => !marked.summary && !block.imageAssetId);
  const cited = new Map(
    lead?.block.citations.map((c) => [c.sourceId, c]) ?? [],
  );
  return (
    <motion.section
      layout="position"
      transition={moving(430)}
      className={styles.finding}
      data-part-id={part.partId}
    >
      <motion.h2 {...lift(13, 115, 373, 2)}>
        <button onClick={(e) => onRead?.(part.partId, e.currentTarget)}>
          {part.title}
          <Icon name="next" size={15} />
        </button>
      </motion.h2>
      {lead && (
        <motion.div
          data-block-id={lead.block.blockId}
          {...lift(8, 164, 338, 1)}
        >
          <div className={styles.lead}>
            <Markdown
              mode="static"
              {...safeMarkdown}
              islands={{
                cite: { inline: true, fallback: '', render: () => <></> },
                widget: { fallback: '', render: () => null },
              }}
            >
              {lead.marked.markdown}
            </Markdown>
          </div>
          <div className={styles.cited}>
            {[...cited.values()].slice(0, 3).map((citation) => (
              <CitationChip
                key={citation.sourceId}
                handle={handle}
                source={sources.get(citation.sourceId)}
                citation={citation}
                group={
                  lead.marked.groups.get(citation.occurrence) ?? [
                    citation.occurrence,
                  ]
                }
              />
            ))}
          </div>
        </motion.div>
      )}
    </motion.section>
  );
});

function Footer({ view, article }: { view: RunView; article: ArticleRef }) {
  const api = useApi();
  const cache = useQueryClient();
  const open = useWorkspace((s) => s.open);
  const action = useAction();
  const [copied, setCopied] = useState(false);
  const exportTo = (format: 'copy' | 'markdown' | 'bibtex') =>
    action.run(async () => {
      const result = await api.articles.export.mutate({
        articleId: article.articleId,
        revision: article.revision,
        format,
      });
      if (result.ok && format === 'copy') {
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      }
    });
  const exportPage = () =>
    action.run(async () => {
      const ref = {
        articleId: article.articleId,
        revision: article.revision,
      };
      const [page, { articleHtml }] = await Promise.all([
        api.articles.exportPage.query(ref),
        import('../export/page'),
      ]);
      await api.articles.saveHtml.mutate({
        title: page.title ?? 'Savtill',
        html: await articleHtml(page),
      });
    });
  const regenerate = () =>
    action.run(async () => {
      const next = await api.runs.regenerate.mutate({
        runId: view.runId,
        commandId: crypto.randomUUID(),
      });
      refreshSession(cache, next.sessionId);
      open(next.sessionId, next.runId);
    });
  return (
    <>
      <div className={styles.footer}>
        <IconButton
          disabled={action.pending}
          icon={copied ? 'check' : 'copy'}
          label={copied ? 'Copied' : 'Copy answer'}
          size={16}
          onClick={() => void exportTo('copy')}
        />
        <IconButton
          disabled={action.pending}
          icon="download"
          label="Export Markdown"
          size={16}
          onClick={() => void exportTo('markdown')}
        />
        <IconButton
          disabled={action.pending}
          icon="web"
          label="Export web page"
          size={16}
          onClick={() => void exportPage()}
        />
        <IconButton
          disabled={action.pending}
          icon="paper"
          label="Export BibTeX"
          size={16}
          onClick={() => void exportTo('bibtex')}
        />
        {view.mode === 'live' && (
          <IconButton
            disabled={action.pending}
            icon="refresh"
            label="Regenerate answer"
            size={16}
            onClick={regenerate}
          />
        )}
      </div>
      {action.error && (
        <p role="alert" className={controls.error}>
          {action.error}
        </p>
      )}
      {view.demoId && view.status === 'completed' && (
        <MoreDemos current={view.demoId} />
      )}
    </>
  );
}

function MoreDemos({ current }: { current: string }) {
  const info = useAppInfo();
  const demo = useDemo();
  const others = info.data?.demos.filter((d) => d.demoId !== current) ?? [];
  if (!others.length) return null;
  return (
    <div className={styles.demos}>
      <h2>More demos</h2>
      {others.map((d) => (
        <button
          key={d.demoId}
          className={controls.activity}
          disabled={demo.pending}
          onClick={() => void demo.start(d.demoId)}
        >
          <Icon name="play" size={16} />
          <span dir="auto">{d.title}</span>
        </button>
      ))}
      {demo.error && (
        <p role="alert" className={controls.error}>
          {demo.error}
        </p>
      )}
    </div>
  );
}

interface Props {
  view: RunView;
  reader: ReaderState;
  rows: Source[];
  draft?: DraftSignal;
  onSources: () => void;
  onOpening?: (article: HTMLElement) => void;
  reveal?: boolean;
  findings?: boolean;
  reading?: string;
  onRead?: Read;
}

interface VisibleEdition {
  reader: ReaderState;
  published: ArticlePart[];
  draft?: DraftSignal;
}

export function Article({
  view,
  reader,
  rows,
  draft,
  onSources,
  onOpening,
  reveal = false,
  findings = false,
  reading,
  onRead,
}: Props) {
  const [handle] = useState(() => Popover.createHandle());
  const api = useApi();
  const { articleId, revision, orderedPartIds } = reader;
  const element = useRef<HTMLElement>(null);
  const previous = useRef<VisibleEdition | undefined>(undefined);
  const [inspecting, setInspecting] = useState(false);
  const [selecting, setSelecting] = useState(false);
  useEffect(() => {
    function change() {
      const selection = window.getSelection();
      setSelecting(
        !!selection &&
          !selection.isCollapsed &&
          !!element.current?.contains(selection.anchorNode),
      );
    }
    document.addEventListener('selectionchange', change);
    return () => document.removeEventListener('selectionchange', change);
  }, []);
  const parts = useQueries({
    queries: orderedPartIds.map((partId) => ({
      queryKey: ['part', articleId, revision, partId],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api.articles.read.query({ articleId, revision, partId }, { signal }),
      staleTime: Infinity,
    })),
  });
  const sources = useMemo(
    () => new Map(rows.map((row) => [row.sourceId, row])),
    [rows],
  );
  const preview = useMemo(() => {
    const displayed = rows.filter((row) => row.status === 'included');
    return [
      ...displayed.filter((row) => row.kind === 'web').slice(0, 2),
      ...displayed.filter((row) => row.kind !== 'web'),
    ].slice(0, 3);
  }, [rows]);
  const published: ArticlePart[] = [];
  for (const part of parts) {
    if (!part.data) break;
    published.push(part.data);
  }
  const missing = parts[published.length];
  const currentDraft =
    !missing && draft && draft.partId === reader.draftPartId
      ? draft
      : undefined;
  const last = previous.current;
  const deferred =
    last &&
    last.reader.articleId === articleId &&
    ((missing && published.length <= last.published.length) ||
      ((inspecting || selecting) && last.reader.revision !== revision));
  const visible = deferred ? last : { reader, published, draft: currentDraft };
  useLayoutEffect(() => {
    previous.current = visible;
  }, [visible]);
  const firstPart = visible.published[0]?.partId;
  const opened = firstPart === 'opening';
  useLayoutEffect(() => {
    if (!opened || !element.current) return;
    if (reveal) revealAnswer(element.current);
    onOpening?.(element.current);
  }, [opened, reveal, onOpening]);
  const hidden = reveal && !opened;
  const edition = visible.reader;
  const pending = visible.draft;
  const evidence = (
    <Evidence
      handle={handle}
      article={edition}
      onOpenChange={setInspecting}
      runId={view.runId}
      citations={visible.published.flatMap((part) =>
        part.blocks.flatMap((block) => block.citations),
      )}
    />
  );
  if (reading) {
    const sections = visible.published.filter((p) => p.partId !== 'opening');
    const index = sections.findIndex((p) => p.partId === reading);
    const part = sections[index];
    const next = sections[index + 1];
    const total = Math.max(view.outline?.length ?? 0, sections.length);
    const back = (
      <button className={styles.back} onClick={() => onRead?.()}>
        <Icon name="prev" size={14} />
        {edition.final ? 'Read full answer' : 'Back to progress'}
      </button>
    );
    return (
      <>
        <motion.div key={reading} className={styles.reading} {...settle}>
          <div className={styles.head}>
            {back}
            {part && (
              <span>
                Section {index + 1} of {total}
              </span>
            )}
          </div>
          <article
            ref={element}
            className={styles.prose}
            data-article-id={articleId}
            data-revision={edition.revision}
            aria-label={part?.title || 'Section'}
          >
            {part && <TextPart part={part} handle={handle} sources={sources} />}
            {missing?.isError && (
              <LoadError
                what="this section"
                onRetry={() => void missing.refetch()}
              />
            )}
          </article>
          <div className={styles.end}>
            {back}
            {next && (
              <button
                className={styles.back}
                onClick={() => onRead?.(next.partId)}
              >
                Read section {index + 2}
                <Icon name="next" size={14} />
              </button>
            )}
          </div>
        </motion.div>
        {evidence}
      </>
    );
  }
  return (
    <>
      {view.counts.included > 0 && !findings && (
        <button
          onClick={onSources}
          className={`${controls.activity} ${styles.summary}`}
          style={hidden ? { visibility: 'hidden' } : undefined}
        >
          <Icon name="search" />
          Reviewed {view.counts.included}{' '}
          {view.counts.included === 1 ? 'source' : 'sources'}
          <SourceStack rows={preview} />
          <Icon name="next" size={14} />
        </button>
      )}
      <article
        ref={element}
        className={styles.prose}
        style={hidden ? { visibility: 'hidden' } : undefined}
        data-article-id={articleId}
        data-revision={edition.revision}
        aria-label={edition.title || 'Answer'}
      >
        {edition.title &&
          !findings &&
          view.intent !== 'chat' &&
          view.intent !== 'answer' && (
            <h1>
              {edition.title.split(' ').map((word, i) => (
                <Fragment key={i}>
                  {i > 0 && ' '}
                  <span>{word}</span>
                </Fragment>
              ))}
            </h1>
          )}
        {edition.subtitle && !findings && (
          <p className={styles.subtitle}>{edition.subtitle}</p>
        )}
        {findings
          ? visible.published
              .toReversed()
              .map((part) => (
                <Finding
                  key={part.partId}
                  part={part}
                  handle={handle}
                  sources={sources}
                  onRead={onRead}
                />
              ))
          : visible.published.map((part) => (
              <TextPart
                key={part.partId}
                part={part}
                handle={handle}
                sources={sources}
              />
            ))}
        {pending && !findings && (
          <Draft
            key={`${pending.partId}:${pending.generation}`}
            paused={view.status !== 'running'}
            markdown={pending.markdown}
          />
        )}
        {missing?.isError && (
          <LoadError
            what="this section"
            onRetry={() => void missing.refetch()}
          />
        )}
      </article>
      {evidence}
      {edition.final && !missing && !findings && (
        <Footer article={edition} view={view} />
      )}
    </>
  );
}
