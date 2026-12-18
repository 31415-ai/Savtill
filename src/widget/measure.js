(() => {
  const root = document.querySelector('main');
  const grip = document.querySelector('[data-grip="x"]');
  const svg = document.querySelector('svg');
  if (!root || root.dataset.state !== 'ready' || !svg || !grip)
    throw new Error('Study missing');
  const errors = [];
  const bounds = svg.getBoundingClientRect();
  const elements = [...document.querySelectorAll('dt,dd,svg text')].filter(
    (e) => e.textContent.trim(),
  );
  const boxes = elements.map((e) => e.getBoundingClientRect());
  for (const [i, el] of elements.entries()) {
    const a = boxes[i];
    const name = el.id || el.tagName;
    const style = getComputedStyle(el);
    if (
      !a.width ||
      a.height < 9 ||
      (el.matches('svg text') && a.height < 11) ||
      style.visibility !== 'visible' ||
      Number(style.opacity) < 0.25
    )
      errors.push(name + ' is hidden');
    if (
      a.left < -0.5 ||
      a.right > innerWidth + 0.5 ||
      a.top < -0.5 ||
      a.bottom > innerHeight + 0.5 ||
      (el instanceof SVGElement
        ? a.left < bounds.left - 0.5 ||
          a.right > bounds.right + 0.5 ||
          a.top < bounds.top - 0.5 ||
          a.bottom > bounds.bottom + 0.5
        : el.scrollWidth > el.clientWidth + 1)
    )
      errors.push(name + ' is clipped');
    for (let j = 0; j < i; j++) {
      const b = boxes[j];
      if (
        Math.min(b.right, a.right) - Math.max(b.left, a.left) > 1 &&
        Math.min(b.bottom, a.bottom) - Math.max(b.top, a.top) > 1
      )
        errors.push(name + ' overlaps ' + elements[j].id);
    }
  }
  const center = (el) => {
    const rect = el.getBoundingClientRect();
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  };
  const text = (id) => document.getElementById(id).textContent;
  const control = (el, name) => {
    const knob = center(el.querySelector('.glow'));
    const track = document
      .querySelector('[data-track=' + name + ']')
      .getBoundingClientRect();
    if (
      document.elementFromPoint(knob.x, knob.y)?.closest('[data-grip]') !== el
    )
      errors.push(
        'Slider ' + name + ' cannot receive input at its visual center',
      );
    if (
      el.tabIndex !== 0 ||
      el.getAttribute('role') !== 'slider' ||
      document.querySelectorAll('[data-grip=' + name + ']').length !== 1
    )
      errors.push('Missing or duplicate keyboard slider ' + name);
    return {
      knob,
      left: track.left,
      right: track.right,
      min: Number(el.getAttribute('aria-valuemin')),
      max: Number(el.getAttribute('aria-valuemax')),
      value: el.getAttribute('aria-valuetext'),
    };
  };
  const second = document.querySelector('[data-grip=z]');
  const graph = document.querySelector('[data-result]');
  const matrix = svg.getScreenCTM();
  const drawing = [...svg.querySelectorAll('[data-sketch]')].map((el, i) => {
    const frame = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    if (
      Number(el.dataset.sketch) !== i ||
      style.visibility !== 'visible' ||
      Number(style.opacity) < 0.25 ||
      frame.left < bounds.left - 1 ||
      frame.right > bounds.right + 1 ||
      frame.top < bounds.top - 1 ||
      frame.bottom > bounds.bottom + 1
    )
      errors.push('Diagram shape ' + (i + 1) + ' is hidden or clipped');
    if (el.tagName === 'path') {
      const a = el.getPointAtLength(0),
        b = el.getPointAtLength(el.getTotalLength());
      return { kind: 'line', coords: [a.x, a.y, b.x, b.y] };
    }
    const { x, y, width, height } = el.getBBox();
    if (el.tagName === 'circle') {
      const cx = x + width / 2,
        cy = y + height / 2;
      return { kind: 'point', coords: [cx, cy, cx, cy] };
    }
    return {
      kind: el.tagName === 'rect' ? 'box' : 'unknown',
      coords: [x, y, x + width, y + height],
    };
  });
  const point =
    graph &&
    new DOMPoint(
      Number(graph.getAttribute('cx')),
      Number(graph.getAttribute('cy')),
    ).matrixTransform(matrix);
  const plotTop = new DOMPoint(0, 12).matrixTransform(matrix).y;
  const plotBottom = new DOMPoint(0, 135).matrixTransform(matrix).y;
  if (
    root.getBoundingClientRect().bottom > innerHeight + 0.5 ||
    document.body.scrollWidth > innerWidth + 1
  )
    errors.push('Frame overflow');
  if (
    document.querySelectorAll('#input,#parameter,#output').length !== 3 ||
    document.querySelectorAll('[data-grip]').length !== (second ? 2 : 1) ||
    document.querySelector(
      'svg text:not([data-note], [data-row], [data-row] text),iframe,object,embed,form,[src],a[href]',
    )
  )
    errors.push('Unexpected active element or duplicate readout');
  return {
    errors,
    drawing,
    height: Math.ceil(root.getBoundingClientRect().height),
    width: innerWidth,
    ...control(grip, 'x'),
    secondary: second
      ? {
          ...control(second, 'z'),
          z: Number(second.getAttribute('aria-valuenow')),
          display: text('parameter'),
          label: text('z-label'),
        }
      : null,
    annotations: [...svg.querySelectorAll('[data-note]')].map(
      (el) => el.textContent,
    ),
    relation: svg.querySelector('.term')
      ? {
          names: [text('first-label'), text('second-label')],
          values: [text('first'), text('second')],
          signs: [...svg.querySelectorAll('text[data-row]')].map(
            (el) => el.textContent,
          ),
        }
      : null,
    point: point ? { x: point.x, y: point.y } : null,
    plotTop,
    plotBottom,
    input: text('input'),
    output: text('output'),
    formula: root.getAttribute('aria-description'),
    labelX: text('x-label'),
    labelY: text('y-label'),
    x: Number(grip.getAttribute('aria-valuenow')),
  };
})();
