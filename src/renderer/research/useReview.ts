import { useCallback, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Review, RunId, Source } from '../../engine/types';
import type { Composition } from '../app/workspace';
import { useWorkspace } from '../app/workspace';
import { useApi, messageFor } from '../app/api';
import { refreshRun } from '../app/feeds';

interface CurrentReview {
  runId: RunId;
  rev: number;
  held: boolean;
}

export function useReview(
  runId: RunId,
  review: Review | null,
  canRefine: boolean,
) {
  const api = useApi();
  const cache = useQueryClient();
  const current = useRef<CurrentReview | null>(null);
  const queue = useRef(Promise.resolve());
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!review) current.current = null;
  else if (
    current.current?.runId !== runId ||
    current.current.rev < review.rev
  ) {
    current.current = {
      runId,
      rev: review.rev,
      held: review.timer.state === 'held',
    };
  }
  const perform = useCallback(
    (operation: (state: CurrentReview) => Promise<void>) => {
      setPending(true);
      setError(null);
      const task = queue.current.then(async () => {
        const state = current.current;
        if (state?.runId !== runId) throw new Error('REVIEW_STALE');
        await operation(state);
      });
      const settled = task
        .catch((error) => {
          setError(messageFor(error));
          refreshRun(cache, runId);
        })
        .finally(() => {
          if (queue.current === settled) setPending(false);
        });
      queue.current = settled;
      return task;
    },
    [runId, cache],
  );
  const freeze = useCallback(
    async (state: CurrentReview) => {
      if (state.held) return;
      const ack = await api.runs.holdReview.mutate({
        runId,
        commandId: crypto.randomUUID(),
        rev: state.rev,
      });
      state.rev = ack.rev;
      state.held = true;
    },
    [api, runId],
  );
  const hold = useCallback(() => perform(freeze), [perform, freeze]);
  const select = (sources: Source[], selected: boolean) =>
    perform(async (state) => {
      const changes = sources
        .filter((row) => !row.pinned && row.selected !== selected)
        .map((row) => ({ sourceId: row.sourceId, selected }));
      if (!changes.length) return;
      await freeze(state);
      const ack = await api.runs.updateSelection.mutate({
        runId,
        rev: state.rev,
        commandId: crypto.randomUUID(),
        changes,
      });
      state.rev = ack.rev;
      await cache.invalidateQueries({ queryKey: ['sources', runId] });
    });
  const resume = () =>
    perform(async (state) => {
      const ack = await api.runs.resumeReview.mutate({
        runId,
        rev: state.rev,
        commandId: crypto.randomUUID(),
      });
      state.rev = ack.rev;
      state.held = false;
    });
  const submit = useCallback(
    (draft?: Composition, searchAgain = false) =>
      perform(async (state) => {
        const instructions = draft?.text.trim();
        const fileIds = draft?.fileIds ?? [];
        if (instructions || fileIds.length || searchAgain) await freeze(state);
        if (fileIds.length) {
          const files = await api.files.status.query({ fileIds });
          if (
            files.length !== fileIds.length ||
            files.some((file) => file.state !== 'ready')
          )
            throw new Error('ATTACHMENT_PENDING');
        }
        const request = {
          runId,
          commandId: crypto.randomUUID(),
          rev: state.rev,
        };
        if (canRefine && (fileIds.length || searchAgain)) {
          await api.runs.refineSearch.mutate({
            ...request,
            instructions: instructions ?? '',
            fileIds,
          });
        } else {
          await api.runs.confirm.mutate({
            ...request,
            ...(instructions ? { instructions } : {}),
            ...(fileIds.length ? { fileIds } : {}),
          });
        }
        useWorkspace.getState().draft(`review:${runId}`, undefined);
      }),
    [api, runId, perform, freeze, canRefine],
  );
  return { pending, error, hold, resume, select, submit, refine: canRefine };
}
export type ReviewCommands = ReturnType<typeof useReview>;
