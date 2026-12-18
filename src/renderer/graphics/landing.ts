export const marks = [0.47, 0.94];

type Step = [x: number, y: number, turn: number, size: number, at: number];
const cards: { part: string; path: Step[] }[] = [
  {
    part: 'tile-b',
    path: [
      [295, 59, 15, 1, 0],
      [284, 49, 21, 0.99, 0.26],
      [250, 77, 10, 0.95, 0.62],
      [220, 154, 0, 0.82, 1],
    ],
  },
  {
    part: 'tile-a',
    path: [
      [104, 74, -18, 1, 0],
      [116, 61, -23, 0.99, 0.26],
      [148, 84, -10, 0.95, 0.62],
      [180, 154, 0, 0.82, 1],
    ],
  },
];

export function dropCard(art: SVGSVGElement, index: number) {
  const { part, path } = cards[index];
  const card = art.querySelector(`[data-part~="${part}"]`);
  const lip = art.querySelector('[data-part="kit-lip"]');
  if (!card?.animate || !lip) return;
  const duration = 500;
  card.animate(
    path.map(([x, y, turn, size, offset]) => ({
      transform: `translate(${x}px, ${y}px) rotate(${turn}deg) scale(${size})`,
      offset,
    })),
    { duration, fill: 'backwards' },
  );
  card.animate([{ opacity: 1 }, { opacity: 1, offset: 0.92 }, { opacity: 0 }], {
    duration,
    fill: 'backwards',
  });
  lip.animate(
    [
      { transform: 'translateY(0)' },
      { transform: 'translateY(3px)', offset: 0.23 },
      { transform: 'translateY(0)' },
    ],
    { duration: 250, delay: 393, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' },
  );
}
