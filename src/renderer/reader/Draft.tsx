import { memo, useEffect, useMemo, useState } from 'react';
import { Markdown } from '@pierre/words/react';
import { useReducedMotion } from 'motion/react';
import { draftStops, plainDraft, safeMarkdown } from './markdown';

const animation = { duration: 1080 };

export const Draft = memo(function Draft({
  markdown,
  paused,
}: {
  markdown: string;
  paused: boolean;
}) {
  const text = useMemo(() => plainDraft(markdown), [markdown]);
  const stops = useMemo(() => draftStops(text), [text]);
  const reduced = useReducedMotion();
  const [shown, setShown] = useState('');
  useEffect(() => {
    if (reduced || document.hidden) {
      setShown(text);
      return;
    }
    if (paused) return;
    const start = text.startsWith(shown) ? shown.length : 0;
    const cuts = stops.filter((offset) => offset > start);
    if (!cuts.length) return;
    const began = performance.now();
    const duration = Math.min(cuts.length * 72, 1150);
    let frame = 0;
    const reveal = (now: number) => {
      const n = Math.min(
        cuts.length,
        Math.max(1, Math.ceil((cuts.length * (now - began)) / duration)),
      );
      setShown(text.slice(0, cuts[n - 1]));
      if (n < cuts.length) frame = requestAnimationFrame(reveal);
    };
    frame = requestAnimationFrame(reveal);
    return () => cancelAnimationFrame(frame);
  }, [text, stops, reduced, paused]);
  return (
    <Markdown
      {...safeMarkdown}
      mode="streaming"
      isAnimating={!paused}
      animated={animation}
      parseIncompleteMarkdown={false}
      aria-busy="true"
    >
      {reduced ? text : text.startsWith(shown) ? shown : ''}
    </Markdown>
  );
});
