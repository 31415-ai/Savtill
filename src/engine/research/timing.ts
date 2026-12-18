export function articleTiming(estimate: number) {
  const duration =
    estimate > 1_000_000 ? 720000 : Math.min(540000, 35000 + estimate * 0.8);
  return {
    duration,
    remaining: Math.round(duration * (estimate > 1_000_000 ? 5.5 : 4.2)),
  };
}

export function readingTime(
  elapsed: number,
  completed: number,
  remaining: number,
  tokens: number,
) {
  if (completed <= 0 || !tokens) return;
  const reading = (elapsed / completed) * remaining;
  return Math.round(reading + articleTiming(tokens).remaining);
}
