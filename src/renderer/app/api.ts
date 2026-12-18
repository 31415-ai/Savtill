import { createContext, use, useCallback, useRef, useState } from 'react';
import { QueryClient, useQuery } from '@tanstack/react-query';
import type { TRPCClient } from '@trpc/client';
import type { EngineRouter } from '../../engine/router';
import { maxFiles } from '../../engine/limits';

export type Api = TRPCClient<EngineRouter>;
export const ApiContext = createContext<Api | null>(null);

export function useApi() {
  const api = use(ApiContext);
  if (!api) throw new Error('The engine is disconnected.');
  return api;
}

export function createCache() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 60_000,
        gcTime: 10 * 60_000,
        refetchOnWindowFocus: false,
        networkMode: 'always',
        retry: false,
      },
      mutations: { retry: false, networkMode: 'always' },
    },
  });
}

export function useAppInfo() {
  const api = useApi();
  return useQuery({
    queryKey: ['app'],
    queryFn: () => api.app.info.query(),
    staleTime: Infinity,
  });
}

export function useKeyStatus() {
  const api = useApi();
  return useQuery({
    queryKey: ['keyStatus'],
    queryFn: () => api.keys.status.query(),
    staleTime: Infinity,
  });
}

const messages: Record<string, string> = {
  KEY_REQUIRED: 'Add your SubQ API key to continue.',
  REVIEW_STALE: 'The selection changed. The latest sources are shown.',
  NO_SOURCES: 'Choose at least one source to continue.',
  STALE_INSTALL: 'The download changed. Check its current status.',
  PLAN_STALE: 'The installation plan changed. Please check it again.',
  INSTALL_BUSY: 'A download is already in progress.',
  ENGINE_OFFLINE: 'Savtill couldn’t reach the research engine.',
  NOT_FOUND: 'This item is no longer available.',
  DESKTOP_REQUIRED: 'Savtill couldn’t reach the desktop service.',
  ACTION_NOT_ALLOWED: 'This action is no longer available.',
  FORBIDDEN: 'This action is unavailable.',
  INVALID_REQUEST: 'Check your input and try again.',
  TOO_MANY_FILES: `You can attach up to ${maxFiles} files to one message.`,
  ATTACHMENT_PENDING:
    'Wait for your files to finish processing or remove unavailable files.',
};

export function messageFor(error: unknown) {
  if (error instanceof Error) {
    const known = messages[error.message];
    if (known) return known;
    const data = 'data' in error ? error.data : null;
    if (
      data &&
      typeof data === 'object' &&
      'issue' in data &&
      data.issue &&
      typeof data.issue === 'object' &&
      'safeMessage' in data.issue &&
      typeof data.issue.safeMessage === 'string'
    )
      return data.issue.safeMessage;
  }
  return 'Something went wrong. Please try again.';
}

export function useAction() {
  const active = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async (fn: () => Promise<void>) => {
    if (active.current) return;
    active.current = true;
    setPending(true);
    setError(null);
    try {
      await fn();
    } catch (cause) {
      setError(messageFor(cause));
    } finally {
      active.current = false;
      setPending(false);
    }
  }, []);
  return { pending, error, run, clear: useCallback(() => setError(null), []) };
}
