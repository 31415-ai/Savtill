interface Launch {
  at: number;
  composer: DOMRect;
  button: DOMRect;
  input: DOMRect;
  line?: {
    text: string;
    style: Pick<
      CSSStyleDeclaration,
      'padding' | 'font' | 'letterSpacing' | 'lineHeight'
    >;
    box: DOMRect;
  };
  plane?: SVGSVGElement;
}

let pending: Launch | undefined;
const ns = 'http://www.w3.org/2000/svg';

function play(
  el: Element,
  frames: Keyframe[],
  duration: number,
  delay = 0,
  easing = 'cubic-bezier(.21,.83,.23,1)',
) {
  return el.animate(frames, { duration, delay, easing, fill: 'backwards' });
}

function leave(el: HTMLElement, dy: number, ms: number, delay: number) {
  const box = el.getBoundingClientRect();
  if (box.bottom < 0 || box.top > innerHeight) return;
  const copy = el.cloneNode(true) as HTMLElement;
  Object.assign(copy.style, {
    position: 'fixed',
    left: box.left + 'px',
    top: box.top + 'px',
    width: box.width + 'px',
    margin: '0',
    pointerEvents: 'none',
    zIndex: '8',
  });
  document.body.append(copy);
  copy
    .animate(
      [
        { opacity: 1, transform: 'none' },
        { opacity: 0, transform: `translateY(${dy}px)` },
      ],
      {
        duration: ms,
        delay,
        easing: 'cubic-bezier(.46,0,.75,.6)',
        fill: 'both',
      },
    )
    .finished.finally(() => copy.remove());
}

export function prepareLaunch(form: HTMLFormElement) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const input = form.querySelector('textarea');
  const button = form.querySelector<HTMLElement>('[data-send]');
  if (!input || !button) return;
  const text = input.value.trim();
  for (const el of document.querySelectorAll<HTMLElement>('[data-departs]'))
    if (el.dataset.departs === 'up') leave(el, -19, 272, 0);
    else leave(el, 12, 256, 42);
  pending = {
    at: performance.now(),
    composer: form.getBoundingClientRect(),
    button: button.getBoundingClientRect(),
    input: input.getBoundingClientRect(),
    line: text
      ? {
          text,
          style: (({ padding, font, letterSpacing, lineHeight }) => ({
            padding,
            font,
            letterSpacing,
            lineHeight,
          }))(getComputedStyle(input)),
          box: input.getBoundingClientRect(),
        }
      : undefined,
    plane: button.querySelector('svg')?.cloneNode(true) as SVGSVGElement,
  };
}

function depart({ text, style, box }: NonNullable<Launch['line']>) {
  const line = document.createElement('div');
  line.textContent = text;
  Object.assign(line.style, {
    position: 'fixed',
    left: box.left + 'px',
    top: box.top + 'px',
    width: box.width + 'px',
    maxHeight: box.height + 'px',
    overflow: 'hidden',
    padding: style.padding,
    font: style.font,
    letterSpacing: style.letterSpacing,
    lineHeight: style.lineHeight,
    color: '#fafafa',
    pointerEvents: 'none',
    zIndex: '9',
  });
  document.body.append(line);
  line
    .animate(
      [
        { opacity: 1, transform: 'none', filter: 'blur(0px)' },
        { opacity: 0.9, offset: 0.36 },
        {
          opacity: 0,
          transform: 'translate(5px,-42px) scale(.98)',
          filter: 'blur(3px)',
        },
      ],
      { duration: 155, easing: 'cubic-bezier(.45,.07,.7,.61)' },
    )
    .finished.finally(() => line.remove());
}

function takeOff(button: DOMRect, target: DOMRect, icon: SVGSVGElement) {
  const start = {
    x: button.left + button.width / 2,
    y: button.top + button.height / 2,
  };
  const end = { x: target.right - 21, y: target.bottom - 13 };
  const d = start.y - end.y;
  if (d < 100) return;
  const side = Math.min(innerWidth - 11, Math.max(start.x, end.x) + 54);
  const route = `M${start.x} ${start.y} C${side} ${start.y - d * 0.26} ${side + 6} ${end.y + d * 0.23} ${end.x} ${end.y}`;
  const layer = document.createElementNS(ns, 'svg');
  Object.assign(layer.style, {
    position: 'fixed',
    inset: '0',
    width: '100%',
    height: '100%',
    pointerEvents: 'none',
    zIndex: '9',
    color: '#fafafa',
    overflow: 'visible',
  });
  const mask = document.createElementNS(ns, 'mask');
  mask.id = 'launch-arc';
  mask.setAttribute('maskUnits', 'userSpaceOnUse');
  const reveal = document.createElementNS(ns, 'path');
  for (const [k, v] of Object.entries({
    d: route,
    fill: 'none',
    stroke: 'white',
    'stroke-width': '6',
    pathLength: '1',
    'stroke-dasharray': '1',
  }))
    reveal.setAttribute(k, v);
  mask.append(reveal);
  const trail = document.createElementNS(ns, 'path');
  for (const [k, v] of Object.entries({
    d: route,
    fill: 'none',
    stroke: 'currentColor',
    'stroke-linecap': 'round',
    'stroke-width': '1.5',
    'stroke-dasharray': '2 7',
    mask: 'url(#launch-arc)',
  }))
    trail.setAttribute(k, v);
  const plane = document.createElementNS(ns, 'g');
  icon.setAttribute('width', '21');
  icon.setAttribute('height', '21');
  icon.setAttribute('x', '-10.5');
  icon.setAttribute('y', '-10.5');
  plane.append(icon);
  layer.append(mask, trail, plane);
  document.body.append(layer);
  const length = trail.getTotalLength();
  const keys = Array.from({ length: 41 }, (_, i) => {
    const at = (i / 40) * length;
    const p = trail.getPointAtLength(at);
    const a = trail.getPointAtLength(Math.max(0, at - 2));
    const b = trail.getPointAtLength(Math.min(length, at + 2));
    const angle = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI + 45;
    const scale =
      1 + 0.21 * Math.sin((i / 40) * Math.PI) - 0.35 * (i / 40) ** 6;
    return {
      transform: `translate(${p.x}px,${p.y}px) rotate(${angle}deg) scale(${scale})`,
      opacity: Math.min(1, i / 2, (40 - i) / 8),
    };
  });
  const easing = 'cubic-bezier(.38,.04,.18,1)';
  plane.animate(keys, { duration: 520, easing, fill: 'both' });
  reveal.animate([{ strokeDashoffset: '1' }, { strokeDashoffset: '0' }], {
    duration: 520,
    delay: 10,
    easing,
    fill: 'both',
  });
  trail
    .animate(
      [
        { opacity: 0 },
        { opacity: 0.5, offset: 0.31 },
        { opacity: 0.28, offset: 0.68 },
        { opacity: 0 },
      ],
      { duration: 620, easing: 'linear', fill: 'both' },
    )
    .finished.finally(() => layer.remove());
}

export function land(question: HTMLElement, form: HTMLFormElement) {
  const launch = pending;
  pending = undefined;
  if (!launch || performance.now() - launch.at > 2500) return;
  if (launch.line) depart(launch.line);
  const dock = form.getBoundingClientRect();
  const { composer: old } = launch;
  const dx = old.left + old.width / 2 - dock.left - dock.width / 2;
  const dy = old.top + old.height / 2 - dock.top - dock.height / 2;
  if (Math.abs(dx) + Math.abs(dy) > 1)
    play(
      form,
      [
        {
          transform: `translate(${dx}px,${dy}px) scale(${old.width / dock.width},${old.height / dock.height})`,
        },
        { transform: 'none' },
      ],
      630,
      0,
      'cubic-bezier(.22,.77,.18,1)',
    );
  const field = form.querySelector('textarea');
  if (field)
    play(
      field,
      [
        { opacity: 0, transform: 'translateY(3px)' },
        { opacity: 1, transform: 'none' },
      ],
      280,
      205,
    );
  const send = form.querySelector('[data-send] svg');
  if (send)
    play(
      send,
      [
        { opacity: 0, transform: 'translateY(5px)' },
        { opacity: 1, transform: 'none' },
      ],
      250,
      134,
    );
  const goal = question.getBoundingClientRect();
  const entry = launch.input;
  const x = entry.left + entry.width / 2 - goal.left - goal.width / 2;
  const y = entry.top + entry.height / 2 - goal.top - goal.height / 2;
  play(
    question,
    [
      {
        opacity: 0,
        transform: `translate(${x}px,${y}px) scale(.95)`,
        backgroundColor: '#303030',
      },
      { opacity: 0.8, offset: 0.28 },
      {
        opacity: 1,
        transform: 'none',
        backgroundColor: getComputedStyle(question).backgroundColor,
      },
    ],
    624,
    55,
    'cubic-bezier(.32,.84,.15,1)',
  );
  if (launch.plane) takeOff(launch.button, goal, launch.plane);
}
