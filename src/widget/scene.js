(() => {
  'use strict';
  const root = document.querySelector('main');
  if (
    parent !== window &&
    (location.protocol === 'savtill-widget:' ||
      location.href === 'about:srcdoc')
  )
    document.documentElement.classList.add('reader');
  const frameToken = location.pathname.slice(1);
  const byId = (id) => document.getElementById(id);
  let finished = false,
    previous = 0,
    resizeCount = 0;
  const send = (kind, height) => {
    if (parent !== window)
      parent.postMessage({ frameToken, kind, height }, '*');
  };
  const fail = () => {
    if (finished) return;
    finished = true;
    root.dataset.state = 'failed';
    send('failed');
  };
  window.addEventListener('error', fail);
  window.addEventListener('unhandledrejection', fail);
  const fmt = (n, precision) => {
    const value = Number(n.toPrecision(precision));
    const rounded = Math.abs(n - value) > 8 * Number.EPSILON * Math.abs(n);
    return (rounded ? '≈' : '') + value.toString().replace(/^-/, '−');
  };
  const display = (number, unit, precision = 7) =>
    fmt(number, precision) +
    (!unit ? '' : /^(?:[×%°]|k(?: |$))/.test(unit) ? unit : ' ' + unit);
  try {
    const s = JSON.parse(
      new TextDecoder().decode(
        Uint8Array.from(atob(root.dataset.scene), (c) => c.charCodeAt(0)),
      ),
    );
    delete root.dataset.scene;
    byId('x-label').textContent = s.xLabel;
    byId('y-label').textContent = s.yLabel;
    root.setAttribute(
      'aria-description',
      'y = ' +
        s.formula.replace(/\*\*/g, '^').replace(/\*/g, '×').replace(/-/g, '−'),
    );
    if (s.relation) {
      byId('result').remove();
      root.classList.add('with-equation');
    }
    const study = globalThis.Study;
    const secondary = s.secondary;
    if (secondary) {
      byId('secondary').hidden = false;
      byId('z-label').textContent = secondary.label;
      root.classList.add('dual');
    }
    const n = s.values.length - 1;
    const left = 25,
      right = 239,
      track = s.drawing.length ? 130 : 184,
      trackZ = track + 56,
      lastTrack = secondary ? trackZ : track,
      top = 12,
      bottom = 135;
    const x = (i) => left + ((right - left) * i) / n;
    const results = secondary?.rows.flat() ?? s.values;
    const min = Math.min(0, ...results);
    const max = Math.max(0, ...results);
    const y = (value) =>
      bottom - ((value - min) * (bottom - top)) / (max - min);

    study.define('relationship', {
      title: s.title,
      description: s.description,
      initial: { index: s.start, slice: secondary?.start ?? 0 },
      create(w) {
        w.svg.setAttribute(
          'viewBox',
          '0 0 264 ' + (lastTrack + (s.relation ? 96 : 24)),
        );
        const set = (idx) => {
          w.state.index = study.clamp(Math.round(idx), 0, n);
        };
        const move = ([px]) => set(((px - left) * n) / (right - left));
        const surface = w.rect(
          [left, s.drawing.length ? track - 22 : 0],
          [right - left, s.drawing.length ? 44 : track + 22],
          'transparent',
          0,
          {},
          w.overlay,
        );
        w.surface(surface, move, move);
        const coords = (a, b) => [left + (right - left) * a, 11 + 68 * b];
        const ink = {
          input: 'blue',
          parameter: 'gold',
          output: 'green',
          guide: 'axis',
        };
        let equation;
        if (s.relation) {
          const [a, b] = s.relation.terms;
          const term = (t, key) => ({
            key,
            sym: t.label,
            ink: t.ink === 'guide' ? 'ink' : ink[t.ink],
          });
          equation = w.equation(
            [
              term(a, 'first'),
              s.relation.operator,
              term(b, 'second'),
              '=',
              { key: 'result', sym: s.yLabel },
            ],
            { y: lastTrack + 49 },
          );
          for (const key of ['first', 'second', 'result']) {
            const group = w.overlay.querySelector('[data-key=' + key + ']');
            const name = group.querySelector('.formula');
            const value = group.querySelector('.number');
            name.id = key === 'result' ? 'y-label' : key + '-label';
            value.id = key === 'result' ? 'output' : key;
            if (key === 'result') value.setAttribute('aria-live', 'polite');
          }
        }
        const receivers = s.drawing.filter(
          (d) =>
            d.kind === 'point' &&
            d.ink === 'input' &&
            d.frames.some(
              ([x, y]) => x !== d.frames[0][0] || y !== d.frames[0][1],
            ),
        );
        const targets = new Map();
        const hasBars = s.drawing.some((shape) => shape.kind === 'box');
        if (receivers.length) {
          const distance = ([a, b], [px, py]) => {
            const [cx, cy] = coords(a, b);
            return (cx - px) ** 2 + (cy - py) ** 2;
          };
          const movePoint = (p, initial, start) => {
            const offset = initial.slice * (n + 1);
            const chosen = receivers.reduce((a, b) =>
              distance(a.frames[offset + initial.index], start) <=
              distance(b.frames[offset + initial.index], start)
                ? a
                : b,
            );
            let nearest = w.state.index;
            for (let i = 0; i <= n; i++)
              if (
                distance(chosen.frames[offset + i], p) <
                distance(chosen.frames[offset + nearest], p)
              )
                nearest = i;
            set(nearest);
          };
          for (const point of receivers) {
            const hit = w.circle([0, 0], 18, 'transparent', {}, w.overlay);
            w.surface(hit, movePoint);
            targets.set(point, hit);
          }
        }
        const handle = w.handle('x', {
          label: s.xLabel,
          move,
          nudge: (dx) => set(w.state.index + dx),
          range: [s.min, s.max],
          ink: 'blue',
        });
        const directions = (i, max) =>
          i === 0 ? [0] : i === max ? [Math.PI] : [Math.PI, 0];
        let drawParameter;
        if (secondary) {
          const last = secondary.rows.length - 1;
          const setZ = (idx) => {
            w.state.slice = study.clamp(Math.round(idx), 0, last);
          };
          const moveZ = ([px]) => setZ(((px - left) * last) / (right - left));
          const target = w.rect(
            [left, trackZ - 22],
            [right - left, 44],
            'transparent',
            0,
            {},
            w.overlay,
          );
          w.surface(target, moveZ, moveZ);
          const handleZ = w.handle('z', {
            label: secondary.label,
            move: moveZ,
            nudge: (dx) => setZ(w.state.slice + dx),
            range: [secondary.min, secondary.max],
            ink: 'gold',
          });
          drawParameter = (slice) => {
            const z = secondary.min + slice * secondary.step;
            const value = display(z, secondary.unit);
            byId('parameter').textContent = value;
            const position = [left + ((right - left) * slice) / last, trackZ];
            w.line([left, trackZ], [right, trackZ], 'axis', 1.6, {
              'data-track': 'z',
            });
            w.line([left, trackZ], position, 'gold', 1.9);
            handleZ(position, directions(slice, last), z, value);
          };
        }
        return () => {
          const { index: i, slice } = w.state;
          const row = secondary?.rows[slice] ?? s.values;
          const points = row.map((v, j) => [x(j), y(v)]);
          const path = 'M' + points.join('L');
          const input = s.min + i * s.step,
            output = row[i];
          const shownX = display(input, s.xUnit),
            shownY = display(output, s.yUnit, s.outputPrecision);
          byId('input').textContent = shownX;
          const frame = slice * (n + 1) + i;
          if (equation) {
            const [a, b] = s.relation.terms;
            equation
              .set('first', display(a.values[frame], a.unit, 4))
              .set('second', display(b.values[frame], b.unit, 4))
              .set('result', shownY);
          } else byId('output').textContent = shownY;
          for (const [j, shape] of s.drawing.entries()) {
            const [a, b, c, d] = shape.frames[frame];
            const start = coords(a, b),
              end = coords(c, d);
            const attrs = { 'data-sketch': j };
            const color = ink[shape.ink];
            const termIndex = s.relation?.terms.findIndex(
              (t) => t.ink === shape.ink,
            );
            const part =
              termIndex === 0
                ? w.part('first')
                : termIndex === 1
                  ? w.part('second')
                  : w.drawing;
            if (shape.kind === 'point') {
              const target = targets.get(shape);
              if (target) {
                target.setAttribute('cx', start[0]);
                target.setAttribute('cy', start[1]);
              }
              const ring = target && hasBars;
              w.circle(
                start,
                ring ? 5.5 : 4.5,
                ring ? 'none' : color,
                {
                  ...attrs,
                  stroke: ring ? 'var(--blue)' : 'var(--paper)',
                  'stroke-width': ring ? 1.8 : 1.5,
                },
                part,
              );
            } else if (shape.kind === 'line')
              w.line(
                start,
                end,
                color,
                shape.ink === 'guide' ? 1.2 : 2,
                attrs,
                part,
              );
            else
              w.rect(
                start,
                [end[0] - start[0], end[1] - start[1]],
                color,
                shape.ink === 'guide' ? 0.7 : 0.9,
                attrs,
                part,
              );
          }
          for (const [j, note] of s.annotations.entries()) {
            const label = w.label(
              coords(note.x, note.y),
              note.text,
              note.ink === 'guide' ? 'muted' : ink[note.ink],
              note.anchor,
              'number note',
            );
            label.dataset.note = j;
          }
          if (!s.drawing.length) {
            w.line([left, y(0)], [right, y(0)], 'axis', 0.9);
            if (s.style === 'bars') {
              const width = Math.min(20, ((right - left) / (n + 1)) * 0.75);
              for (const [j, [px, py]] of points.entries()) {
                w.rect(
                  [px - width / 2, Math.min(py, y(0))],
                  [width, Math.abs(y(0) - py)],
                  'green',
                  j === i ? 1 : 0.35,
                );
              }
            } else {
              if (s.style === 'area')
                w.path(
                  path +
                    'L' +
                    right +
                    ',' +
                    y(0) +
                    'L' +
                    left +
                    ',' +
                    y(0) +
                    'Z',
                  'none',
                  0,
                  { fill: 'var(--green)', 'fill-opacity': 0.12 },
                );
              w.path(path, 'green', 2.2);
            }
            w.line([x(i), bottom], points[i], 'blue', 1.1, {
              'stroke-dasharray': '2.5 3',
            });
            w.circle(points[i], 5, 'green', {
              stroke: 'var(--paper)',
              'stroke-width': 1.5,
              'data-result': 'y',
            });
          }
          w.line([left, track], [right, track], 'axis', 1.6, {
            'data-track': 'x',
          });
          w.line([left, track], [x(i), track], 'blue', 1.9);
          handle([x(i), track], directions(i, n), input, shownX);
          drawParameter?.(slice);
        };
      },
    });
    study.mount(byId('plot'), 'relationship');
    const report = () => {
      if (finished || !innerWidth || !innerHeight) return;
      const height = Math.ceil(root.getBoundingClientRect().height);
      if (
        !Number.isFinite(height) ||
        height < 100 ||
        height > 1200 ||
        resizeCount >= 120
      ) {
        fail();
        return;
      }
      if (height === previous) return;
      root.dataset.state = 'ready';
      send(previous ? 'resize' : 'ready', height);
      previous = height;
      resizeCount++;
    };
    const observer = new ResizeObserver(report);
    observer.observe(root);
    document.fonts.ready.then(report);
  } catch {
    fail();
  }
})();
