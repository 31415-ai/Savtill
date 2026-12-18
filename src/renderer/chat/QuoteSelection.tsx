import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react';
import { Icon } from '../ui/Icon';
import type { Selection } from '../../engine/types';
import { useWorkspace } from '../app/workspace';
import styles from './Conversation.module.css';

const bubble = { width: 128, height: 39 };
const gap = 11;
const edge = 8;

interface FloatingQuote {
  left: number;
  top: number;
  tip: number;
  below: boolean;
  selection: Selection;
}

const clamp = (value: number, min: number, max: number) =>
  Math.round(Math.max(min, Math.min(value, max)));

function lineAround(boxes: DOMRect[], box: DOMRect) {
  const line = boxes.filter((b) => b.top < box.bottom && b.bottom > box.top);
  const left = Math.min(...line.map((b) => b.left));
  const right = Math.max(...line.map((b) => b.right));
  return {
    center: (left + right) / 2,
    top: Math.min(...line.map((b) => b.top)),
    bottom: Math.max(...line.map((b) => b.bottom)),
  };
}

function place(range: Range, view: DOMRect) {
  const boxes = Array.from(range.getClientRects()).filter(
    (b) => b.width && b.bottom > view.top && b.top < view.bottom,
  );
  if (!boxes.length) return;
  const first = lineAround(boxes, boxes[0]);
  const last = lineAround(boxes, boxes[boxes.length - 1]);
  const above = first.top - gap - bubble.height;
  const under = last.bottom + gap;
  const below =
    above < view.top + edge && under + bubble.height <= view.bottom - edge;
  const { center } = below ? last : first;
  const half = bubble.width / 2;
  const left = clamp(center, edge + half, window.innerWidth - edge - half);
  return {
    left,
    top: Math.round(below ? under : Math.max(above, view.top + edge)),
    tip: clamp(center - left, 17 - half, half - 17),
    below,
  };
}

export function QuoteSelection({
  viewport,
  sessionId,
}: {
  viewport: RefObject<HTMLDivElement | null>;
  sessionId: string;
}) {
  const [value, setValue] = useState<FloatingQuote | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const container = viewport.current;
    if (!container) return;
    const hide = () => setValue(null);
    let dragging = false;
    function update() {
      const selection = window.getSelection();
      if (dragging || !selection?.rangeCount || selection.isCollapsed)
        return hide();
      const range = selection.getRangeAt(0);
      const owner = range.commonAncestorContainer;
      const element = owner instanceof Element ? owner : owner.parentElement;
      const block = element?.closest<HTMLElement>('[data-block-id]');
      if (!block || !container?.contains(block) || element?.closest('button'))
        return hide();
      const { articleId, revision } =
        block.closest<HTMLElement>('[data-article-id]')?.dataset ?? {};
      const partId =
        block.closest<HTMLElement>('[data-part-id]')?.dataset.partId;
      const blockId = block.dataset.blockId;
      const quote = selection.toString().trim();
      if (!articleId || !revision || !blockId || !partId || !quote)
        return hide();
      const position = place(range, container.getBoundingClientRect());
      if (!position) return hide();
      setValue({
        ...position,
        selection: {
          articleId,
          revision: Number(revision),
          partId,
          blockId,
          quote,
        },
      });
    }
    const press = () => (dragging = true);
    function release() {
      if (!dragging) return;
      dragging = false;
      requestAnimationFrame(update);
    }
    function key(event: KeyboardEvent) {
      if (event.key === 'Escape') hide();
      if (event.key === 'Tab' && button.current) {
        event.preventDefault();
        button.current.focus();
      }
    }
    document.addEventListener('selectionchange', update);
    container.addEventListener('pointerdown', press);
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    container.addEventListener('scroll', hide);
    window.addEventListener('resize', hide);
    container.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('selectionchange', update);
      container.removeEventListener('pointerdown', press);
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
      container.removeEventListener('scroll', hide);
      window.removeEventListener('resize', hide);
      container.removeEventListener('keydown', key);
    };
  }, [viewport]);
  function quote() {
    if (!value) return;
    const workspace = useWorkspace.getState();
    const current = workspace.drafts[sessionId] ?? { text: '', fileIds: [] };
    workspace.draft(sessionId, { ...current, selection: value.selection });
    window.getSelection()?.removeAllRanges();
    setValue(null);
  }
  if (!value) return null;
  const { left, top, tip, below } = value;
  return (
    <button
      ref={button}
      className={styles.ask}
      data-below={below || undefined}
      style={{ ...bubble, left, top, '--tip': `${tip}px` } as CSSProperties}
      onMouseDown={(e) => e.preventDefault()}
      onClick={quote}
    >
      <Icon name="guide" size={21} />
      Ask Savtill
      <svg viewBox="0 0 20 9" aria-hidden="true">
        <path
          stroke="none"
          d="M0 1H20V1.5H19Q16 1.5 14.5 3.5L11.8 7.1Q10 9.5 8.2 7.1L5.5 3.5Q4 1.5 1 1.5H0Z"
        />
        <path
          fill="none"
          d="M0 1.5H1Q4 1.5 5.5 3.5L8.2 7.1Q10 9.5 11.8 7.1L14.5 3.5Q16 1.5 19 1.5H20"
        />
      </svg>
    </button>
  );
}
