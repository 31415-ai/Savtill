import {
  useInfiniteQuery,
  useQuery,
  type QueryClient,
} from '@tanstack/react-query';
import type { Api } from './api';
import { useApi } from './api';
import type {
  RunId,
  SessionsQuery,
  Source,
  SourceQuery,
} from '../../engine/types';

export function useSessions({
  search,
  status,
  limit = 30,
}: SessionsQuery = {}) {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: ['sessions', { search, status, limit }],
    queryFn: ({ pageParam }) =>
      api.sessions.list.query({ search, status, limit, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
}

const sessionQuery = (api: Api, sessionId: string) => ({
  queryKey: ['session', sessionId],
  queryFn: () => api.sessions.open.query({ sessionId }),
  staleTime: 0,
});

export function useSession(sessionId: string) {
  const api = useApi();
  return useQuery(sessionQuery(api, sessionId));
}

export function loadSession(api: Api, cache: QueryClient, sessionId: string) {
  return cache.fetchQuery(sessionQuery(api, sessionId));
}

export function refreshSession(cache: QueryClient, sessionId: string) {
  void cache.invalidateQueries({ queryKey: ['sessions'] });
  void cache.invalidateQueries({ queryKey: ['session', sessionId] });
}

export function useUsage(runId: RunId) {
  const api = useApi();
  return useQuery({
    queryKey: ['usage', runId],
    queryFn: () => api.runs.usage.query({ runId }),
  });
}

async function listSources(api: Api, query: SourceQuery, signal: AbortSignal) {
  const rows: Source[] = [];
  let cursor: string | undefined;
  do {
    const page = await api.runs.sources.query(
      { ...query, cursor, limit: 200 },
      { signal },
    );
    rows.push(...page.items);
    cursor = page.nextCursor ?? undefined;
  } while (cursor !== undefined);
  return rows;
}

export function useSources(runId: RunId, enabled = true) {
  const api = useApi();
  return useQuery({
    queryKey: ['sources', runId],
    queryFn: ({ signal }) => listSources(api, { runId }, signal),
    enabled,
  });
}
