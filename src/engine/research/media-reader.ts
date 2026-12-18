import type { Candidate } from '../runs/state';
import type { RunContext } from '../runs/context';
import type { Fragment } from '../artifacts/documents';

export interface MediaReader {
  describe(
    source: Candidate,
    signal: AbortSignal,
    preview?: boolean,
  ): Promise<string | undefined>;
  search(query: string, signal: AbortSignal): Promise<Candidate[]>;
  read(
    ctx: RunContext,
    source: Candidate,
    selected: Candidate[],
  ): Promise<Fragment[]>;
}
