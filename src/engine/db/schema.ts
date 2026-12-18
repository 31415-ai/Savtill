import { sql } from 'drizzle-orm';
import {
  type AnySQLiteColumn,
  sqliteTable,
  text,
  integer,
  primaryKey,
  uniqueIndex,
  index,
  foreignKey,
  check,
} from 'drizzle-orm/sqlite-core';
import type {
  Attachment,
  Mode,
  Position,
  RunId,
  RunSignal,
  RunStatus,
  Selection,
  Stage,
  SourceKind,
  Location,
  Operation,
  Source,
  ReaderState,
} from '../types';
import type { Candidate, Work } from '../runs/state';
import type { ToolsView } from '../media';

const id = (name: string) => text(name).notNull();
const json = <T>(name: string) => text(name, { mode: 'json' }).$type<T>();
const time = (name: string) => integer(name).notNull();
const session = () =>
  id('session_id').references(() => sessions.id, { onDelete: 'cascade' });
const run = () =>
  id('run_id')
    .$type<RunId>()
    .references(() => runs.id, { onDelete: 'cascade' });
const turn = () =>
  id('turn_id').references(() => turns.id, { onDelete: 'cascade' });

export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    mode: id('mode').$type<Mode>(),
    title: id('title'),
    customTitle: integer('custom_title', { mode: 'boolean' })
      .notNull()
      .default(false),
    createdAt: time('created_at'),
    updatedAt: time('updated_at'),
    latestRunId: text('latest_run_id').$type<RunId>(),
    status: text('status').$type<RunStatus>(),
  },
  (t) => [
    index('sessions_recent').on(t.updatedAt, t.id),
    check('session_mode', sql`${t.mode} IN ('demo','live')`),
  ],
);

export const turns = sqliteTable(
  'turns',
  {
    id: text('id').primaryKey(),
    sessionId: session(),
    ordinal: integer('ordinal').notNull(),
    prompt: id('prompt'),
    selection: json<Selection>('selection'),
    createdAt: time('created_at'),
  },
  (t) => [uniqueIndex('turn_order').on(t.sessionId, t.ordinal)],
);

export const attachments = sqliteTable(
  'attachments',
  {
    id: text('id').primaryKey(),
    turnId: text('turn_id').references(() => turns.id, { onDelete: 'cascade' }),
    details: json<Attachment>('details').notNull(),
    digest: id('sha256'),
    createdAt: time('created_at'),
  },
  (t) => [index('attachment_turn').on(t.turnId)],
);

export const runs = sqliteTable(
  'runs',
  {
    id: text('id').$type<RunId>().primaryKey(),
    turnId: turn(),
    attempt: integer('attempt').notNull(),
    status: id('status').$type<RunStatus>(),
    stage: id('stage').$type<Stage>(),
    seq: integer('last_seq').notNull(),
    startedAt: time('started_at'),
    schemaVersion: integer('schema_version').notNull().default(1),
    state: json<Work>('state').notNull(),
  },
  (t) => [
    uniqueIndex('run_attempt').on(t.turnId, t.attempt),
    index('run_queue').on(t.status, t.startedAt),
    check(
      'run_status',
      sql`${t.status} IN ('queued','running','review','needs_input','pausing','paused','interrupted','failed','cancelling','cancelled','completed')`,
    ),
    check('run_seq', sql`${t.seq} >= 0`),
  ],
);

export const commands = sqliteTable('commands', {
  id: text('command_id').primaryKey(),
  name: id('name'),
  hash: id('payload_hash'),
  result: json<unknown>('result').notNull(),
  runId: text('run_id')
    .$type<RunId>()
    .references(() => runs.id, { onDelete: 'cascade' }),
  acceptedAt: time('accepted_at'),
});
export const events = sqliteTable(
  'events',
  {
    runId: run(),
    seq: integer('seq').notNull(),
    record:
      json<Extract<RunSignal, { kind: 'committed' }>>('payload').notNull(),
    schemaVersion: integer('schema_version').notNull().default(1),
    at: time('at'),
  },
  (t) => [primaryKey({ columns: [t.runId, t.seq] })],
);

export const artifacts = sqliteTable(
  'artifacts',
  {
    id: text('id').primaryKey(),
    runId: run(),
    kind: id('kind'),
    path: id('rel_path'),
    digest: id('sha256'),
    size: integer('byte_length').notNull(),
    schemaVersion: integer('schema_version').notNull().default(1),
    createdAt: time('created_at'),
  },
  (t) => [uniqueIndex('artifact_path').on(t.runId, t.path)],
);

export const tasks = sqliteTable(
  'tasks',
  {
    id: text('id').primaryKey(),
    runId: run(),
    key: id('item_key'),
    kind: id('kind').$type<Operation>(),
    hash: id('input_hash'),
    state: id('state').$type<
      'working' | 'done' | 'error' | 'unknown' | 'retry_authorized'
    >(),
    outputId: text('output_id').references(() => artifacts.id),
    startedAt: time('started_at'),
    endedAt: integer('ended_at'),
  },
  (t) => [
    uniqueIndex('task_identity').on(t.runId, t.key, t.hash),
    index('task_state').on(t.runId, t.state),
  ],
);

export const calls = sqliteTable(
  'model_calls',
  {
    id: text('id').primaryKey(),
    runId: run(),
    taskId: id('task_id').references(() => tasks.id, { onDelete: 'cascade' }),
    operation: id('operation').$type<Operation>(),
    model: id('model'),
    effort: id('effort'),
    sourceCount: integer('source_count').notNull(),
    startedAt: time('started_at'),
    firstSignalAt: integer('first_signal_at'),
    firstTextAt: integer('first_text_at'),
    endedAt: integer('ended_at'),
    status: id('status').$type<
      'started' | 'stop' | 'error' | 'unknown' | 'cancelled' | 'length'
    >(),
    finishReason: text('finish_reason'),
    requestHash: id('request_hash'),
    inputEstimate: integer('input_estimate').notNull(),
    input: integer('input'),
    cached: integer('cached'),
    output: integer('output'),
    reasoning: integer('reasoning'),
    estimatedNanoUsd: integer('estimated_nano_usd'),
  },
  (t) => [
    index('calls_latest').on(t.runId, t.startedAt),
    index('calls_status').on(t.status, t.startedAt),
    check(
      'usage_cache',
      sql`${t.input} >= 0 AND ${t.cached} BETWEEN 0 AND ${t.input}`,
    ),
    check(
      'usage_reasoning',
      sql`${t.output} >= 0 AND ${t.reasoning} BETWEEN 0 AND ${t.output}`,
    ),
  ],
);

export const discovery = sqliteTable(
  'discovery_checkpoints',
  {
    runId: run(),
    round: integer('round').notNull(),
    outputId: id('output_id').references(() => artifacts.id),
    createdAt: time('created_at'),
  },
  (t) => [primaryKey({ columns: [t.runId, t.round] })],
);

export const sources = sqliteTable(
  'sources',
  {
    runId: run(),
    id: id('id'),
    kind: id('kind').$type<SourceKind>(),
    canonical: id('canonical'),
    rank: integer('rank').notNull(),
    selected: integer('selected', { mode: 'boolean' }).notNull(),
    details: json<Candidate>('metadata').notNull(),
    artifactId: text('artifact_id').references(() => artifacts.id),
    parser: text('parser_version'),
  },
  (t) => [
    primaryKey({ columns: [t.runId, t.id] }),
    uniqueIndex('source_identity').on(t.runId, t.canonical),
    index('source_selection').on(t.runId, t.selected, t.rank),
  ],
);
const source = () => ({ runId: run(), sourceId: id('source_id') });
const sourceFk = (t: { runId: AnySQLiteColumn; sourceId: AnySQLiteColumn }) =>
  foreignKey({
    columns: [t.runId, t.sourceId],
    foreignColumns: [sources.runId, sources.id],
  }).onDelete('cascade');

export const locations = sqliteTable(
  'locations',
  {
    ...source(),
    locator: id('locator'),
    ordinal: integer('ordinal').notNull(),
    location: json<Location>('location').notNull(),
    start: integer('start_byte').notNull(),
    end: integer('end_byte').notNull(),
    digest: id('text_hash'),
    appendix: integer('appendix', { mode: 'boolean' }).notNull().default(false),
    included: integer('included', { mode: 'boolean' }).notNull().default(false),
    assetId: text('asset_id').references(() => artifacts.id),
  },
  (t) => [
    primaryKey({ columns: [t.runId, t.sourceId, t.locator] }),
    sourceFk(t),
    uniqueIndex('nearby').on(t.runId, t.sourceId, t.ordinal),
    check('byte_range', sql`${t.start} >= 0 AND ${t.end} > ${t.start}`),
  ],
);

export const articles = sqliteTable(
  'articles',
  {
    runId: run(),
    id: id('id'),
    revision: integer('revision').notNull(),
    reader: json<ReaderState>('reader').notNull(),
    createdAt: time('created_at'),
  },
  (t) => [
    primaryKey({ columns: [t.id, t.revision] }),
    uniqueIndex('article_version').on(t.runId, t.revision),
  ],
);
const article = () => ({
  articleId: id('article_id'),
  revision: integer('revision').notNull(),
});
const articleFk = (t: {
  articleId: AnySQLiteColumn;
  revision: AnySQLiteColumn;
}) =>
  foreignKey({
    columns: [t.articleId, t.revision],
    foreignColumns: [articles.id, articles.revision],
  }).onDelete('cascade');
export const parts = sqliteTable(
  'article_parts',
  {
    ...article(),
    partId: id('part_id'),
    ordinal: integer('ordinal').notNull(),
    artifactId: id('artifact_id').references(() => artifacts.id),
  },
  (t) => [
    primaryKey({ columns: [t.articleId, t.revision, t.partId] }),
    articleFk(t),
    uniqueIndex('part_order').on(t.articleId, t.revision, t.ordinal),
  ],
);
export const citations = sqliteTable(
  'citations',
  {
    ...article(),
    ...source(),
    occurrence: integer('occurrence').notNull(),
    partId: id('part_id'),
    locator: id('locator'),
  },
  (t) => [
    primaryKey({ columns: [t.articleId, t.revision, t.occurrence] }),
    articleFk(t),
    foreignKey({
      columns: [t.runId, t.sourceId, t.locator],
      foreignColumns: [locations.runId, locations.sourceId, locations.locator],
    }).onDelete('cascade'),
    index('citations_at').on(t.runId, t.sourceId, t.locator),
  ],
);
export const reviews = sqliteTable(
  'source_reviews',
  {
    ...source(),
    result: json<NonNullable<Source['review']>>('result').notNull(),
    checkedAt: time('checked_at'),
  },
  (t) => [primaryKey({ columns: [t.runId, t.sourceId] }), sourceFk(t)],
);
export const widgets = sqliteTable(
  'widgets',
  {
    runId: run(),
    widgetId: id('widget_id'),
    state: id('state').$type<'pending' | 'approved' | 'omitted'>(),
    partId: id('part_id'),
    fallbackText: id('fallback_text'),
    specId: id('spec_id').references(() => artifacts.id),
    resultId: text('result_id').references(() => artifacts.id),
    reportId: text('report_id').references(() => artifacts.id),
  },
  (t) => [primaryKey({ columns: [t.runId, t.widgetId] })],
);
export const positions = sqliteTable(
  'reading_positions',
  {
    ...article(),
    sessionId: session(),
    value: json<Position>('value').notNull(),
    updatedAt: time('updated_at'),
  },
  (t) => [
    primaryKey({ columns: [t.articleId, t.revision] }),
    articleFk(t),
    index('position_recent').on(t.sessionId, t.updatedAt),
  ],
);
export const tools = sqliteTable('media_tools', {
  platform: text('platform').primaryKey(),
  view: json<
    ToolsView & { installations?: import('../media/installer').Installations }
  >('view').notNull(),
  updatedAt: time('updated_at'),
});
export const cleanup = sqliteTable('cleanup_jobs', {
  id: text('id').primaryKey(),
  kind: id('kind').$type<'run' | 'file'>(),
});
