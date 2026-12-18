import { useEffect, useState } from 'react';
import {
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { useApi } from './api';
import { useWorkspace } from './workspace';
import { refreshSession } from './queries';
import type { RunId, RunSignal, RunView } from '../../engine/types';
import type { ToolsView } from '../../engine/media';

export type Draft = Extract<RunSignal, { kind: 'draft' }>;
export interface RunState {
  view: RunView;
  draft?: Draft;
}

export function applySignal(
  state: RunState,
  event: RunSignal,
): RunState | null {
  const { view, draft } = state;
  switch (event.kind) {
    case 'resync':
      return null;
    case 'committed':
      if (event.view.runId !== view.runId || event.view.seq <= view.seq)
        return state;
      if (event.view.seq !== view.seq + 1) return null;
      return {
        view: event.view,
        draft:
          event.view.reader?.draftPartId === draft?.partId ? draft : undefined,
      };
    case 'estimate':
      if (
        event.runId !== view.runId ||
        event.baseSeq !== view.seq ||
        event.estimate.asOf <= view.estimate.asOf
      )
        return state;
      return { ...state, view: { ...view, estimate: event.estimate } };
    case 'draft':
      if (
        event.runId !== view.runId ||
        event.baseSeq !== view.seq ||
        event.partId !== view.reader?.draftPartId
      )
        return state;
      if (
        draft &&
        (draft.generation > event.generation ||
          (draft.generation === event.generation &&
            draft.position >= event.position))
      )
        return state;
      return { view, draft: event };
  }
}

type Connection = { unsubscribe(): void };
type Connect = (
  retry: () => void,
  active: () => boolean,
) => Promise<Connection | undefined>;

function subscribe(connect: Connect) {
  let closed = false;
  let subscription: Connection | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let attempts = 0;
  function start() {
    let stale = false;
    const active = () => !stale && !closed;
    const retry = () => {
      if (!active()) return;
      stale = true;
      subscription?.unsubscribe();
      timer = setTimeout(start, Math.min(8000, 300 * 2 ** attempts++));
    };
    void connect(retry, active)
      .then((next) => {
        if (!active()) next?.unsubscribe();
        else subscription = next;
      })
      .catch(retry);
  }
  start();
  return () => {
    closed = true;
    clearTimeout(timer);
    subscription?.unsubscribe();
  };
}

export function useLiveSessions() {
  const api = useApi();
  const cache = useQueryClient();
  useEffect(
    () =>
      subscribe(async (retry, active) => {
        if (!active()) return;
        void cache.invalidateQueries({ queryKey: ['sessions'] });
        void cache.invalidateQueries({ queryKey: ['session'] });
        return api.sessions.watch.subscribe(undefined, {
          onData: ({ sessionId, reason }) => {
            if (!active()) return;
            if (reason === 'deleted') {
              const current = useWorkspace.getState();
              if (current.sessionId === sessionId) current.navigate('home');
              current.draft(sessionId, undefined);
              cache.removeQueries({ queryKey: ['session', sessionId] });
            }
            refreshSession(cache, sessionId);
          },
          onError: retry,
          onComplete: retry,
        });
      }),
    [api, cache],
  );
}

export function useTools() {
  const api = useApi();
  return useQuery({
    queryKey: ['tools'],
    queryFn: () => api.tools.status.query(),
    staleTime: Infinity,
  });
}

export function useLiveTools() {
  const api = useApi();
  const cache = useQueryClient();
  useEffect(
    () =>
      subscribe(async (retry, active) => {
        const current = await cache.fetchQuery({
          queryKey: ['tools'],
          queryFn: () => api.tools.status.query(),
          staleTime: 0,
        });
        if (!active()) return;
        return api.tools.watch.subscribe(
          { afterSeq: current.seq },
          {
            onData(next) {
              if (!active()) return;
              cache.setQueryData<ToolsView>(['tools'], (prev) =>
                prev && prev.seq > next.seq ? prev : next,
              );
              if (next.job?.state === 'ready') {
                void cache.invalidateQueries({
                  queryKey: ['run'],
                  type: 'active',
                });
                void cache.invalidateQueries({ queryKey: ['installPlan'] });
              }
            },
            onError: retry,
            onComplete: retry,
          },
        );
      }),
    [api, cache],
  );
}

export function refreshRun(cache: QueryClient, runId: RunId) {
  void cache.invalidateQueries({ queryKey: ['run', runId] });
  void cache.invalidateQueries({ queryKey: ['sources', runId] });
  void cache.invalidateQueries({ queryKey: ['usage', runId] });
}

export function useRun(runId: RunId) {
  const api = useApi();
  const cache = useQueryClient();
  const [disconnected, setDisconnected] = useState(false);
  const query = useQuery<RunState>({
    queryKey: ['run', runId],
    queryFn: async ({ signal }) => {
      const view = await api.runs.snapshot.query({ runId }, { signal });
      const previous = cache.getQueryData<RunState>(['run', runId]);
      if (previous && previous.view.seq >= view.seq) return previous;
      return {
        view,
        draft:
          previous?.draft?.partId === view.reader?.draftPartId
            ? previous?.draft
            : undefined,
      };
    },
    staleTime: 0,
  });
  const view = query.data?.view;
  const live =
    !!view &&
    view.status !== 'cancelled' &&
    (view.status !== 'completed' || view.allowed.includes('cancel'));
  useEffect(() => {
    if (!live) return;
    const key = ['run', runId];
    let first = true;
    return subscribe(async (retry, active) => {
      if (!first) {
        await cache.invalidateQueries(
          { queryKey: key },
          { throwOnError: true },
        );
        const snapshot = cache.getQueryData<RunState>(key);
        if (!active() || !snapshot) return;
        refreshSession(cache, snapshot.view.sessionId);
        void cache.invalidateQueries({ queryKey: ['sources', runId] });
        void cache.invalidateQueries({ queryKey: ['usage', runId] });
      }
      first = false;
      const latest = cache.getQueryData<RunState>(key);
      if (!active() || !latest) return;
      function failed() {
        if (!active()) return;
        setDisconnected(true);
        retry();
      }
      return api.runs.watch.subscribe(
        { runId, afterSeq: latest.view.seq },
        {
          onStarted() {
            if (active()) setDisconnected(false);
          },
          onData(event) {
            if (!active()) return;
            const current = cache.getQueryData<RunState>(key);
            if (!current) return;
            const next = applySignal(current, event);
            if (!next) return failed();
            if (next === current) return;
            cache.setQueryData(key, next);
            setDisconnected(false);
            if (event.kind === 'committed') {
              for (const change of event.changed) {
                if (change === 'sessions')
                  refreshSession(cache, event.view.sessionId);
                else if (change === 'widgets') {
                  const reader = event.view.reader;
                  if (reader)
                    void cache.invalidateQueries({
                      queryKey: ['part', reader.articleId, reader.revision],
                    });
                } else if (change !== 'article')
                  void cache.invalidateQueries({ queryKey: [change, runId] });
              }
            }
          },
          onError: failed,
          onComplete() {
            const status = cache.getQueryData<RunState>(key)?.view.status;
            if (
              status !== 'completed' &&
              status !== 'cancelled' &&
              status !== 'failed'
            )
              failed();
          },
        },
      );
    });
  }, [live, api, cache, runId]);
  return { ...query, disconnected: live && disconnected };
}
