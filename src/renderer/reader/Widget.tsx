import { useLayoutEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ArticlePart, ArticleRef } from '../../engine/types';
import { useApi } from '../app/api';
import styles from './Reader.module.css';

interface Props {
  article: ArticleRef;
  widget: ArticlePart['widgets'][number];
}

export function Widget({ article, widget }: Props) {
  const api = useApi();
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(320);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const { articleId, revision } = article;
  const { widgetId, fallbackText, state } = widget;
  const grant = useQuery({
    queryKey: ['widget', articleId, revision, widgetId],
    enabled: state === 'approved',
    queryFn: () => api.articles.widget.query({ articleId, revision, widgetId }),
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: 'always',
  });
  const token = grant.isFetching ? undefined : grant.data?.frameToken;
  useLayoutEffect(() => {
    if (!token || state !== 'approved') return;
    setReady(false);
    setFailed(false);
    const timeout = setTimeout(() => setFailed(true), 12000);
    const onMessage = (event: MessageEvent) => {
      if (
        !frame.current ||
        event.source !== frame.current.contentWindow ||
        !event.data ||
        typeof event.data !== 'object' ||
        event.data.frameToken !== token
      )
        return;
      const { kind, height } = event.data;
      if (kind === 'failed') {
        setFailed(true);
        return;
      }
      if (kind !== 'ready' && kind !== 'resize') return;
      const measured =
        typeof height === 'number' && Number.isFinite(height) && height > 0;
      if (measured) setHeight(Math.max(48, Math.min(Math.ceil(height), 8192)));
      if (kind === 'ready' || measured) {
        setReady(true);
        clearTimeout(timeout);
      }
    };
    window.addEventListener('message', onMessage);
    return () => {
      clearTimeout(timeout);
      window.removeEventListener('message', onMessage);
    };
  }, [token, state]);
  if (state !== 'approved' || failed || grant.isError)
    return fallbackText ? <p>{fallbackText}</p> : null;
  if (!token) return null;
  return (
    <iframe
      ref={frame}
      className={styles.widget}
      sandbox="allow-scripts"
      title={fallbackText || 'Interactive figure'}
      src={`savtill-widget://study/${encodeURIComponent(token)}`}
      height={height}
      style={{ visibility: ready ? 'visible' : 'hidden' }}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
}
