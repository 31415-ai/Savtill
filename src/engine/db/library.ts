import { isAttachmentId } from '../artifacts/formats';
import { DatabaseSync, backup } from 'node:sqlite';
import { existsSync, chmodSync, readdirSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, gt, inArray, isNull, lt, sql } from 'drizzle-orm';
import { drizzle, type NodeSQLiteDatabase } from 'drizzle-orm/node-sqlite';
import { migrate } from 'drizzle-orm/node-sqlite/migrator';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import {
  digest,
  Files,
  safePath,
  type BlobKind,
  type BlobRow,
} from '../artifacts/files';
import {
  found,
  diskFull,
  outOfSpace,
  requireState,
  refreshAllowed,
  estimate,
  type Changed,
  type Commit,
  type Work,
  type Candidate,
} from '../runs/state';
import type {
  Command,
  RunId,
  Session,
  SessionRow,
  SessionsQuery,
  SourceQuery,
  Source,
  RunView,
} from '../types';
import type { SessionEvent } from '../desktop';
import * as t from './schema';

export interface StorageOptions {
  root: string;
  migrationsFolder: string;
}

export async function openLibrary(options: StorageOptions) {
  const files = new Files(options.root);
  const path = safePath(files.root, 'library.sqlite');
  const known = readMigrationFiles({
    migrationsFolder: options.migrationsFolder,
  });
  requireState(known.length > 0, 'MISSING_MIGRATIONS');
  const existed = existsSync(path);
  const client = new DatabaseSync(path, { allowExtension: false });
  try {
    const version = Number(
      client.prepare('PRAGMA user_version').get()?.user_version,
    );
    requireState(version <= known.length, 'NEWER_LIBRARY');
    const applied = client
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='__drizzle_migrations'",
      )
      .get()
      ? client
          .prepare('SELECT name,hash FROM __drizzle_migrations ORDER BY id')
          .all()
      : [];
    requireState(
      applied.length >= version &&
        applied.every(
          (row, i) =>
            known[i]?.hash === row.hash && known[i]?.name === row.name,
        ),
      'MIGRATION_MISMATCH',
    );
    if (existed && applied.length < known.length) {
      const target = safePath(files.root, 'backups', randomUUID() + '.sqlite');
      await backup(client, target);
      const copy = new DatabaseSync(target, { readOnly: true });
      try {
        requireState(
          copy.prepare('PRAGMA quick_check').get()?.quick_check === 'ok',
          'BACKUP_FAILED',
        );
      } finally {
        copy.close();
      }
    }
    chmodSync(path, 0o600);
    client.exec(
      'PRAGMA foreign_keys=ON; PRAGMA busy_timeout=2500; PRAGMA synchronous=FULL;',
    );
    requireState(
      client.prepare('PRAGMA journal_mode=WAL').get()?.journal_mode === 'wal' &&
        client.prepare('PRAGMA foreign_keys').get()?.foreign_keys === 1 &&
        client.prepare('PRAGMA synchronous').get()?.synchronous === 2 &&
        client.prepare('PRAGMA busy_timeout').get()?.timeout === 2500,
      'DB_CONFIGURATION',
    );
    const db = drizzle({ client });
    migrate(db, { migrationsFolder: options.migrationsFolder });
    client.exec('PRAGMA user_version=' + known.length);
    requireState(
      client.prepare('PRAGMA quick_check').get()?.quick_check === 'ok' &&
        !client.prepare('PRAGMA foreign_key_check').get(),
      'CORRUPT_LIBRARY',
    );
    const library = new Library(client, db, files);
    library.clean(true);
    return library;
  } catch (error) {
    client.close();
    throw error;
  }
}

function offset(cursor?: string) {
  const n = Number(cursor ?? 0);
  requireState(Number.isSafeInteger(n) && n >= 0, 'INVALID_CURSOR');
  return n;
}
function page<T>(items: T[], cursor = 0, limit = 50) {
  return {
    items: items.slice(0, limit),
    nextCursor: items.length > limit ? String(cursor + limit) : null,
  };
}

export class Library {
  readonly files: Files;
  readonly db: NodeSQLiteDatabase;
  readonly client: DatabaseSync;
  private effects?: Array<() => void>;
  private listeners = new Set<(event: Commit | SessionEvent) => void>();
  constructor(client: DatabaseSync, db: NodeSQLiteDatabase, files: Files) {
    this.client = client;
    this.db = db;
    this.files = files;
  }
  subscribe(listener: (event: Commit | SessionEvent) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  after(fn: () => void) {
    if (this.effects) this.effects.push(fn);
    else fn();
  }
  transaction<T>(fn: () => T): T {
    if (this.effects) return fn();
    const effects: Array<() => void> = [];
    this.effects = effects;
    let result: T;
    try {
      result = this.db.transaction(() => {
        const value = fn();
        requireState(!(value instanceof Promise), 'ASYNC_TRANSACTION');
        return { value };
      }).value;
    } catch (error) {
      if (!outOfSpace(error)) throw error;
      this.files.releaseLedgerSpace();
      throw diskFull();
    } finally {
      this.effects = undefined;
    }
    for (const effect of effects) effect();
    return result;
  }
  command<T>(name: string, input: Command, fn: () => T): T {
    return this.transaction(() => {
      const hash = digest(input);
      const previous = this.db
        .select()
        .from(t.commands)
        .where(eq(t.commands.id, input.commandId))
        .get();
      if (previous) {
        requireState(
          previous.name === name && previous.hash === hash,
          'COMMAND_CONFLICT',
        );
        return previous.result as T;
      }
      const result = fn();
      const runId = (result as { runId?: RunId }).runId ?? null;
      this.db
        .insert(t.commands)
        .values({
          id: input.commandId,
          name,
          hash,
          result,
          acceptedAt: Date.now(),
          runId,
        })
        .run();
      return result;
    });
  }
  sessionEvent(event: SessionEvent) {
    this.after(() => {
      for (const fn of this.listeners) fn(event);
    });
  }
  hasUnconfirmedRequest(runId: RunId, settled = false) {
    return !!this.db
      .select({ id: t.tasks.id })
      .from(t.tasks)
      .where(
        and(
          eq(t.tasks.runId, runId),
          settled
            ? inArray(t.tasks.state, ['working', 'unknown'])
            : eq(t.tasks.state, 'unknown'),
        ),
      )
      .get();
  }
  authorizeRetry(runId: RunId) {
    this.db
      .update(t.calls)
      .set({ status: 'unknown', endedAt: Date.now() })
      .where(and(eq(t.calls.runId, runId), eq(t.calls.status, 'started')))
      .run();
    this.db
      .update(t.tasks)
      .set({ state: 'retry_authorized' })
      .where(
        and(
          eq(t.tasks.runId, runId),
          inArray(t.tasks.state, ['working', 'unknown']),
        ),
      )
      .run();
  }
  work(runId: RunId): Work {
    const row = found(
      this.db
        .select({ state: t.runs.state, schema: t.runs.schemaVersion })
        .from(t.runs)
        .where(eq(t.runs.id, runId))
        .get(),
    );
    requireState(
      row.schema === 1 &&
        row.state.view.v === 1 &&
        row.state.view.runId === runId,
      'INCOMPATIBLE_STATE',
    );
    return row.state;
  }
  snapshot(runId: RunId): RunView {
    const work = this.work(runId);
    const v = work.view;
    if (['running', 'review', 'queued'].includes(v.status)) {
      v.asOf = Date.now();
      v.estimate = estimate(work, v.asOf);
    }
    return v;
  }
  commit(work: Work, changed: Changed = []) {
    return this.transaction(() => {
      const view = work.view;
      const { runId, sessionId, status, stage } = view;
      const old = view.seq;
      view.seq++;
      view.asOf = Date.now();
      refreshAllowed(work, () => this.candidates(runId, true));
      view.estimate = estimate(work, view.asOf);
      const written = this.db
        .update(t.runs)
        .set({ state: work, status, stage, seq: view.seq })
        .where(and(eq(t.runs.id, runId), eq(t.runs.seq, old)))
        .run();
      requireState(written.changes === 1, 'STALE_RUN');
      const record: Commit = {
        kind: 'committed',
        view: structuredClone(view),
        changed,
      };
      this.db
        .insert(t.events)
        .values({ runId, seq: view.seq, record, at: view.asOf })
        .run();
      if (changed.includes('sessions')) {
        this.db
          .update(t.sessions)
          .set({ status, updatedAt: view.asOf })
          .where(
            and(
              eq(t.sessions.id, sessionId),
              eq(t.sessions.latestRunId, runId),
            ),
          )
          .run();
        this.sessionEvent({ sessionId, reason: 'changed' });
      }
      this.after(() => {
        for (const fn of this.listeners) fn(record);
      });
      return { runId, seq: view.seq };
    });
  }
  edit(runId: RunId, fn: (work: Work) => void, changed: Changed = []) {
    return this.transaction(() => {
      const work = this.work(runId);
      fn(work);
      return this.commit(work, changed);
    });
  }
  replaySince(runId: RunId, seq: number) {
    const rows = this.db
      .select()
      .from(t.events)
      .where(and(eq(t.events.runId, runId), gt(t.events.seq, seq)))
      .orderBy(asc(t.events.seq))
      .limit(129)
      .all();
    return rows.map((row) => (row.schemaVersion === 1 ? row.record : null));
  }
  list(input: SessionsQuery) {
    const cursor = offset(input.cursor);
    const limit = input.limit ?? 50;
    const search = input.search?.toLowerCase().trim();
    const rows = this.db
      .select({
        sessionId: t.sessions.id,
        title: t.sessions.title,
        mode: t.sessions.mode,
        updatedAt: t.sessions.updatedAt,
        latestRunId: t.sessions.latestRunId,
        status: t.sessions.status,
      })
      .from(t.sessions)
      .where(
        and(
          input.status ? eq(t.sessions.status, input.status) : undefined,
          search
            ? sql`(instr(lower(${t.sessions.title}), ${search}) OR EXISTS (
        SELECT 1 FROM ${t.turns} WHERE ${t.turns.sessionId}=${t.sessions.id} AND instr(lower(${t.turns.prompt}), ${search})
      ))`
            : undefined,
        ),
      )
      .orderBy(desc(t.sessions.updatedAt), desc(t.sessions.id))
      .limit(limit + 1)
      .offset(cursor)
      .all();
    return page<SessionRow>(rows, cursor, limit);
  }
  open(sessionId: string): Session {
    const s = found(
      this.db
        .select()
        .from(t.sessions)
        .where(eq(t.sessions.id, sessionId))
        .get(),
    );
    const turns = this.db
      .select()
      .from(t.turns)
      .where(eq(t.turns.sessionId, sessionId))
      .orderBy(t.turns.ordinal)
      .all();
    const runs = this.db
      .select({ id: t.runs.id, turnId: t.runs.turnId })
      .from(t.runs)
      .innerJoin(t.turns, eq(t.runs.turnId, t.turns.id))
      .where(eq(t.turns.sessionId, sessionId))
      .orderBy(t.runs.attempt)
      .all();
    const files = this.db
      .select({ turnId: t.attachments.turnId, details: t.attachments.details })
      .from(t.attachments)
      .innerJoin(t.turns, eq(t.attachments.turnId, t.turns.id))
      .where(eq(t.turns.sessionId, sessionId))
      .all();
    const position = this.db
      .select()
      .from(t.positions)
      .where(eq(t.positions.sessionId, sessionId))
      .orderBy(desc(t.positions.updatedAt))
      .get()?.value;
    return {
      sessionId,
      title: s.title,
      mode: s.mode,
      updatedAt: s.updatedAt,
      status: s.status,
      latestRunId: s.latestRunId,
      turns: turns.map((row) => ({
        turnId: row.id,
        prompt: row.prompt,
        ...(row.selection ? { selection: row.selection } : {}),
        files: files.filter((x) => x.turnId === row.id).map((x) => x.details),
        runIds: runs.filter((x) => x.turnId === row.id).map((x) => x.id),
      })),
      ...(position ? { position } : {}),
    };
  }

  sources(input: SourceQuery) {
    const cursor = offset(input.cursor);
    const limit = input.limit ?? 50;
    const items = this.candidates(input.runId)
      .map((c) => c.public)
      .filter((s) => {
        if (input.kind && input.kind !== s.kind) return false;
        switch (input.filter) {
          case 'selected':
            return s.selected;
          case 'unused':
            return s.status === 'included' && !s.cited;
          case 'cited':
            return s.cited;
          case 'included':
          case 'failed':
            return s.status === input.filter;
          default:
            return true;
        }
      });
    return page<Source>(items.slice(cursor, cursor + limit + 1), cursor, limit);
  }
  candidates(runId: RunId, selected = false) {
    return this.db
      .select({ details: t.sources.details })
      .from(t.sources)
      .where(
        and(
          eq(t.sources.runId, runId),
          selected ? eq(t.sources.selected, true) : undefined,
        ),
      )
      .orderBy(t.sources.rank, t.sources.id)
      .all()
      .map((row) => row.details);
  }
  source(runId: RunId, sourceId: string) {
    return found(
      this.db
        .select()
        .from(t.sources)
        .where(and(eq(t.sources.runId, runId), eq(t.sources.id, sourceId)))
        .get(),
      'SOURCE_NOT_FOUND',
    );
  }
  saveCandidate(runId: RunId, details: Candidate, artifactId?: string) {
    const { public: row, rank, canonical } = details;
    const fields = {
      details,
      rank,
      canonical,
      kind: row.kind,
      selected: row.selected,
      ...(artifactId ? { artifactId, parser: '1' } : {}),
    };
    this.db
      .insert(t.sources)
      .values({ runId, id: row.sourceId, ...fields })
      .onConflictDoUpdate({
        target: [t.sources.runId, t.sources.id],
        set: fields,
      })
      .run();
  }
  counts(work: Work) {
    const items = this.candidates(work.view.runId).map((c) => c.public);
    work.view.counts = {
      found: items.length,
      recommended: items.filter((s) => s.recommended).length,
      selected: items.filter((s) => s.selected).length,
      acquired: items.filter(
        (s) => s.status === 'included' || s.status === 'available',
      ).length,
      included: items.filter((s) => s.status === 'included').length,
      cited: items.filter((s) => s.cited).length,
      failed: items.filter((s) => s.status === 'failed').length,
    };
    if (work.view.review)
      Object.assign(work.view.review, {
        selected: work.view.counts.selected,
        total: items.length,
      });
  }
  register(row: BlobRow) {
    this.db.insert(t.artifacts).values(row).onConflictDoNothing().run();
    return row.id;
  }
  saveJson(runId: RunId, kind: BlobKind, value: unknown) {
    return this.register(
      this.files.prepare(runId, kind, JSON.stringify(value)),
    );
  }
  artifact(id: string, runId?: RunId) {
    return found(
      this.db
        .select()
        .from(t.artifacts)
        .where(
          and(
            eq(t.artifacts.id, id),
            runId ? eq(t.artifacts.runId, runId) : undefined,
          ),
        )
        .get(),
      'ARTIFACT_MISSING',
    );
  }
  json<T>(runId: RunId, id: string): T {
    return JSON.parse(
      this.files.read(this.artifact(id, runId)).toString('utf8'),
    ) as T;
  }
  clean(startup = false) {
    if (startup) {
      const expired = this.db
        .select()
        .from(t.attachments)
        .where(
          and(
            isNull(t.attachments.turnId),
            lt(t.attachments.createdAt, Date.now() - 86400000),
          ),
        )
        .all();
      this.transaction(() => {
        for (const row of expired)
          this.db
            .insert(t.cleanup)
            .values({ id: row.id, kind: 'file' })
            .onConflictDoNothing()
            .run();
        if (expired.length)
          this.db
            .delete(t.attachments)
            .where(
              inArray(
                t.attachments.id,
                expired.map((x) => x.id),
              ),
            )
            .run();
      });
      this.sweepFiles();
    }
    for (const item of this.db.select().from(t.cleanup).all()) {
      try {
        if (item.kind === 'run' && /^run-[0-9a-f-]{36}$/.test(item.id))
          rmSync(safePath(this.files.root, 'runs', item.id), {
            recursive: true,
            force: true,
          });
        else if (item.kind === 'file')
          rmSync(this.files.attachment(item.id), { force: true });
        this.db.delete(t.cleanup).where(eq(t.cleanup.id, item.id)).run();
      } catch {}
    }
  }
  private sweepFiles() {
    const runs = new Set(
      this.db
        .select({ id: t.runs.id })
        .from(t.runs)
        .all()
        .map((x) => x.id),
    );
    const artifacts = new Set(
      this.db
        .select({ run: t.artifacts.runId, path: t.artifacts.path })
        .from(t.artifacts)
        .all()
        .map((x) => x.run + '/' + x.path),
    );
    for (const run of readdirSync(safePath(this.files.root, 'runs'))) {
      if (!/^run-[a-f0-9-]{36}$/.test(run)) continue;
      if (!runs.has(run as RunId)) {
        this.db
          .insert(t.cleanup)
          .values({ id: run, kind: 'run' })
          .onConflictDoNothing()
          .run();
        continue;
      }
      for (const kind of [
        'tmp',
        'sources',
        'research',
        'articles',
        'parts',
        'widgets',
        'image',
      ]) {
        const dir = safePath(this.files.root, 'runs', run, kind);
        if (!existsSync(dir)) continue;
        if (kind === 'tmp') {
          rmSync(dir, { recursive: true, force: true });
          continue;
        }
        for (const file of readdirSync(dir)) {
          if (
            /^[a-f0-9-]{36,64}\.(?:json|txt|jpg|tmp)$/.test(file) &&
            !artifacts.has([run, kind, file].join('/'))
          )
            rmSync(safePath(dir, file), { force: true });
        }
      }
    }
    const tracked = new Set(
      this.db
        .select({ id: t.attachments.id })
        .from(t.attachments)
        .all()
        .map((x) => x.id),
    );
    for (const id of readdirSync(safePath(this.files.root, 'files'))) {
      if (isAttachmentId(id) && !tracked.has(id))
        rmSync(this.files.attachment(id), { force: true });
    }
  }
  close() {
    this.listeners.clear();
    this.files.releaseLedgerSpace();
    this.client.close();
  }
}
