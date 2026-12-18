import { eq } from 'drizzle-orm';
import type { Tokens, Usage } from '../desktop';
import type { RunId } from '../types';
import type { Library } from '../db/library';
import { calls, runs, turns } from '../db/schema';
import { MAX_INPUT } from './scheduler';

type CallRow = typeof calls.$inferSelect;
type Amounts = Pick<
  CallRow,
  'input' | 'cached' | 'output' | 'reasoning' | 'estimatedNanoUsd'
>;
const fields = [
  'input',
  'cached',
  'output',
  'reasoning',
  'estimatedNanoUsd',
] as const;
function sum(rows: CallRow[]): Tokens {
  const totals: Amounts = {
    input: null,
    cached: null,
    output: null,
    reasoning: null,
    estimatedNanoUsd: null,
  };
  let unknownCalls = 0;
  for (const row of rows) {
    if (row.status === 'unknown' || row.input === null || row.output === null)
      unknownCalls++;
    for (const key of fields) {
      const n = row[key];
      if (n !== null) totals[key] = (totals[key] ?? 0) + n;
    }
  }
  return { ...totals, unknownCalls };
}
export function usage(library: Library, runId: RunId): Usage {
  const { sessionId } = library.work(runId).view;
  const rows = library.db
    .select({ row: calls })
    .from(calls)
    .innerJoin(runs, eq(runs.id, calls.runId))
    .innerJoin(turns, eq(turns.id, runs.turnId))
    .where(eq(turns.sessionId, sessionId))
    .all()
    .map((r) => r.row);
  const largest = rows.reduce<CallRow | undefined>(
    (best, row) => ((row.input ?? -1) > (best?.input ?? -1) ? row : best),
    undefined,
  );
  return {
    context:
      largest?.input == null
        ? null
        : {
            input: largest.input,
            limit: MAX_INPUT,
            operation: largest.operation,
            sourceCount: largest.sourceCount,
          },
    requests: rows.length,
    total: sum(rows),
  };
}
