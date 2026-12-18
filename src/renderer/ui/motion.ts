export const out = [0.21, 0.83, 0.23, 1] as const;
export const sweep = [0.22, 0.72, 0.17, 1] as const;

export const moving = (ms: number) => ({
  layout: { duration: ms / 1000, ease: sweep },
});

export function lift(dist = 10, delay = 0, ms = 340, blur = 0, move = 0) {
  return {
    initial: blur
      ? { opacity: 0, y: dist, filter: `blur(${blur}px)` }
      : { opacity: 0, y: dist },
    animate: { opacity: 1, y: 0, filter: 'blur(0px)' },
    transition: {
      duration: ms / 1000,
      delay: delay / 1000,
      ease: out,
      ...(move ? moving(move) : {}),
    },
  };
}

export const settle = {
  initial: { opacity: 0.3, y: 4 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.21, ease: [0.23, 1, 0.32, 1] as const },
};

export const retire = {
  opacity: 0,
  y: -7,
  filter: 'blur(1.6px)',
  transition: { duration: 0.15, ease: [0.3, 0.13, 0.41, 0.97] as const },
};

const reduced = () =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function rise(el: Element, dist: number, delay: number, ms: number, blur = 0) {
  el.animate(
    [
      {
        opacity: 0,
        transform: `translateY(${dist}px)`,
        filter: `blur(${blur}px)`,
      },
      { opacity: 1, transform: 'none', filter: 'blur(0px)' },
    ],
    {
      duration: ms,
      delay,
      easing: `cubic-bezier(${out.join(',')})`,
      fill: 'backwards',
    },
  );
}

export function revealAnswer(article: HTMLElement) {
  if (reduced()) return;
  const summary = article.previousElementSibling;
  if (summary) rise(summary, 5, 0, 265);
  const beats = [32, 84, 128, 166, 197, 222, 241];
  article.querySelectorAll(':scope > h1 > span').forEach((word, i) => {
    rise(
      word,
      15 - Math.min(i, 12) * 0.85,
      beats[i] ?? 253,
      518 - Math.min(i, 12) * 15,
      3.2,
    );
  });
  const times = [253, 328, 384, 425, 452, 470];
  [...article.querySelectorAll(':scope > p, :scope > section > *')]
    .slice(0, times.length)
    .forEach((block, i) => {
      rise(
        block,
        Math.max(9, 18 - 2 * i),
        times[i],
        498 - 20 * i,
        i < 2 ? 2.5 : 0,
      );
    });
}
