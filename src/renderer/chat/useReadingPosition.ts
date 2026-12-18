import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { Position } from '../../engine/types';
import { useApi } from '../app/api';

function positionOf(
  block: HTMLElement,
  viewport: HTMLElement,
): Position | undefined {
  const { articleId, revision } =
    block.closest<HTMLElement>('[data-article-id]')?.dataset ?? {};
  const partId = block.closest<HTMLElement>('[data-part-id]')?.dataset.partId;
  const blockId = block.dataset.blockId;
  if (!articleId || !partId || !blockId || !revision) return;
  return {
    articleId,
    revision: Number(revision),
    partId,
    blockId,
    offsetPx:
      block.getBoundingClientRect().top - viewport.getBoundingClientRect().top,
  };
}

function findBlock(viewport: HTMLElement, anchor: Position) {
  const { articleId, partId, blockId } = anchor;
  return [
    ...viewport.querySelectorAll<HTMLElement>(
      `[data-article-id="${CSS.escape(articleId)}"] [data-part-id="${CSS.escape(partId)}"] [data-block-id="${CSS.escape(blockId)}"]`,
    ),
  ].find((block) => !block.closest('[inert]'));
}

export function useReadingPosition(saved?: Position) {
  const api = useApi();
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const initial = useRef(saved);
  const anchor = useRef<Position | undefined>(undefined);
  const follow = useRef(false);
  const [below, setBelow] = useState(false);
  const [above, setAbove] = useState(false);
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const persist = useCallback(() => {
    if (!dirty.current || !anchor.current) return;
    dirty.current = false;
    void api.articles.savePosition.mutate(anchor.current).catch(() => {
      dirty.current = true;
    });
  }, [api]);

  const measure = useCallback(
    (manual = false) => {
      const view = viewport.current;
      if (!view) return;
      const remaining = view.scrollHeight - view.clientHeight - view.scrollTop;
      setBelow(remaining > 24);
      setAbove(view.scrollTop > 6);
      if (manual) {
        follow.current = remaining <= 24;
        initial.current = undefined;
      }
      if (!view.scrollTop && !manual) return;
      const top = view.getBoundingClientRect().top;
      for (const block of view.querySelectorAll<HTMLElement>(
        '[data-block-id]',
      )) {
        const bounds = block.getBoundingClientRect();
        if (bounds.bottom <= top || !bounds.height || block.closest('[inert]'))
          continue;
        if (bounds.top >= top + view.clientHeight) break;
        anchor.current = positionOf(block, view);
        if (manual) {
          dirty.current = true;
          clearTimeout(timer.current);
          timer.current = setTimeout(persist, 350);
        }
        return;
      }
    },
    [persist],
  );

  useLayoutEffect(() => {
    const view = viewport.current;
    const body = content.current;
    if (!view || !body) return;
    const restore = () => {
      const marker = initial.current ?? anchor.current;
      if (
        follow.current &&
        window.getSelection()?.isCollapsed &&
        !view.querySelector('[aria-expanded=true]') &&
        !document.querySelector('[role=dialog]')
      ) {
        view.scrollTop = view.scrollHeight;
      } else if (marker) {
        const element = findBlock(view, marker);
        if (element) {
          const delta =
            element.getBoundingClientRect().top -
            view.getBoundingClientRect().top -
            marker.offsetPx;
          if (Math.abs(delta) >= 1) view.scrollTop += delta;
          initial.current = undefined;
        }
      }
      measure();
    };
    restore();
    const observer = new ResizeObserver(restore);
    observer.observe(body);
    observer.observe(view);
    return () => observer.disconnect();
  }, [measure]);

  useEffect(
    () => () => {
      clearTimeout(timer.current);
      persist();
    },
    [persist],
  );
  const reveal = useCallback(
    (element: HTMLElement, at?: number) => {
      clearTimeout(timer.current);
      persist();
      initial.current = undefined;
      anchor.current = undefined;
      follow.current = false;
      const view = viewport.current;
      if (at === undefined || !view) element.scrollIntoView({ block: 'start' });
      else view.scrollTop += element.getBoundingClientRect().top - at;
    },
    [persist],
  );
  function jump() {
    follow.current = true;
    const view = viewport.current;
    if (view) view.scrollTop = view.scrollHeight;
  }
  function locate(sourceId: string, articleId?: string) {
    const prefix = articleId
      ? `[data-article-id="${CSS.escape(articleId)}"] `
      : '';
    const trigger = viewport.current?.querySelector<HTMLElement>(
      `${prefix}[data-source-id="${CSS.escape(sourceId)}"]`,
    );
    const detail = trigger?.closest('details');
    if (detail) detail.open = true;
    trigger?.scrollIntoView({ block: 'center' });
    trigger?.focus({ preventScroll: true });
  }
  return {
    viewport,
    content,
    below,
    above,
    jump,
    locate,
    reveal,
    onScroll: () => measure(true),
  };
}
