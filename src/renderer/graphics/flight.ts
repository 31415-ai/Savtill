export function animateFlight(art: SVGSVGElement) {
  const route = art.querySelector<SVGPathElement>('#flight-route');
  const plane = art.querySelector('[data-part="flight"]');
  const trail = art.querySelector('[data-part="trail-reveal"]');
  if (!route?.getTotalLength || !plane || !trail) return;
  const length = route.getTotalLength(),
    frames = [];
  let bearing = 0;
  for (let i = 0; i <= 88; i++) {
    const t = i / 88,
      d = length * t;
    const p = route.getPointAtLength(d),
      a = route.getPointAtLength(Math.max(0, d - 1)),
      b = route.getPointAtLength(Math.min(length, d + 1));
    let turn = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI + 39;
    while (turn - bearing > 180) turn -= 360;
    while (turn - bearing < -180) turn += 360;
    bearing = turn;
    const size = 0.5 + 0.5 * Math.min(1, Math.max(0, (t - 0.45) / 0.48));
    frames.push({
      transform:
        'translate(' +
        (p.x - 297) +
        'px,' +
        (p.y - 47) +
        'px) rotate(' +
        turn +
        'deg) scale(' +
        size +
        ')',
      opacity: Math.min(t * 9, 1),
    });
  }
  const timing: KeyframeAnimationOptions = {
    duration: 1570,
    fill: 'backwards',
    easing: 'ease-in-out',
  };
  const planeAnimation = plane.animate(frames, timing);
  const trailAnimation = trail.animate(
    [{ strokeDashoffset: '1' }, { strokeDashoffset: '0' }],
    timing,
  );
  return () => {
    planeAnimation.cancel();
    trailAnimation.cancel();
  };
}
