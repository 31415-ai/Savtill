globalThis.Study = (() => {
  const registry = new Map();
  let serial = 0;
  const NS = 'http://www.w3.org/2000/svg';
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  const shift = (p, d, k = 1) => [p[0] + k * d[0], p[1] + k * d[1]];
  const polar = (p, r, t) => shift(p, [Math.cos(t), Math.sin(t)], r);
  const fmt = (v, n = 2) =>
    (Math.abs(v) < 0.5 * 10 ** -n ? 0 : v).toFixed(n).replace('-', '−');
  const color = (c) =>
    c === 'none' || c === 'transparent' || c === 'currentColor'
      ? c
      : 'var(--' + c + ')';
  const translate = (p) => 'translate(' + p + ')';
  const alpha = (c) => {
    if (!c || c === 'none' || c === 'transparent') return 0;
    const m =
      c.match(/\/\s*([\d.]+)\s*\)/) ||
      c.match(/^rgba\((?:[^,]+,){3}\s*([\d.]+)\)/);
    return m ? +m[1] : 1;
  };
  function set(el, attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null) el.removeAttribute(k);
      else el.setAttribute(k, v);
    }
    return el;
  }
  function add(parent, tag, attrs = {}) {
    const el = set(document.createElementNS(NS, tag), attrs);
    parent.append(el);
    return el;
  }
  function mount(host, name, options = {}) {
    const spec = registry.get(name);
    if (!spec) throw Error('Unknown widget ' + name);
    const id = 'sw' + ++serial;
    const svg = document.createElementNS(NS, 'svg');
    set(svg, {
      class: 'sw',
      viewBox: '0 0 264 286',
      role: 'group',
      'aria-label': spec.title,
      'data-widget': name,
    });
    add(svg, 'desc').textContent = spec.description;
    const defs = add(svg, 'defs');
    const drawing = add(svg, 'g');
    const overlay = add(svg, 'g');
    const controls = add(svg, 'g');
    const defaults = structuredClone({ ...spec.initial, ...options });
    const state = structuredClone(defaults);
    let active = null,
      locked = null,
      hover = null,
      gesture = null,
      draw;
    const actions = [],
      afters = [],
      drags = new Map();
    const api = {
      state,
      svg,
      defs,
      drawing,
      overlay,
      controls,
      id,
      path(d, c = 'ink', w = 1.5, attrs = {}, parent = drawing) {
        return add(parent, 'path', {
          d,
          fill: 'none',
          stroke: color(c),
          'stroke-width': w,
          ...attrs,
        });
      },
      line(p, q, ...args) {
        return api.path('M' + p + 'L' + q, ...args);
      },
      circle(p, r, c = 'ink', attrs = {}, parent = drawing) {
        return add(parent, 'circle', {
          cx: p[0],
          cy: p[1],
          r,
          fill: color(c),
          ...attrs,
        });
      },
      text(p, value, c = 'ink', cls = '', parent = drawing) {
        const el = add(parent, 'text', {
          x: p[0],
          y: p[1],
          class: cls,
          color: color(c),
        });
        el.textContent = value;
        return el;
      },
      label(
        p,
        value,
        c = 'muted',
        anchor = 'middle',
        cls = 'number',
        parent = drawing,
      ) {
        const el = api.text(p, value, c, cls, parent);
        if (anchor !== 'middle') el.style.textAnchor = anchor;
        return el;
      },
      rect(p, size, c = 'ink', opacity = 1, attrs = {}, parent = drawing) {
        return add(parent, 'rect', {
          x: p[0],
          y: p[1],
          width: Math.max(0, size[0]),
          height: Math.max(0, size[1]),
          rx: 2,
          fill: color(c),
          'fill-opacity': opacity,
          ...attrs,
        });
      },
      part(k) {
        return add(drawing, 'g', { 'data-part': k });
      },
      clip(key, x, y, w, h) {
        const ref = id + '-' + key;
        add(add(defs, 'clipPath', { id: ref }), 'rect', {
          x,
          y,
          width: w,
          height: h,
        });
        return 'url(#' + ref + ')';
      },
      term(key, x, label, c, opts = {}) {
        const y = opts.y ?? (opts.value ? 244 : 254),
          w = opts.width ?? 52;
        const tag = opts.tag;
        const node = add(overlay, 'g', {
          class: tag ? 'tag' : 'term',
          role: 'button',
          tabindex: 0,
          'aria-label': opts.aria || label,
          transform: translate([x, y]),
          color: color(c),
          'data-key': key,
        });
        const height = tag ? 28 : (opts.height ?? 54);
        add(node, 'rect', {
          class: 'hit',
          x: -w / 2,
          y: -height / 2 + (tag ? 0 : 3),
          width: w,
          height,
          rx: 8,
          fill: 'transparent',
        });
        const text = api.text([0, 0], label, c, tag ? 'halo' : 'formula', node);
        const value = opts.value
          ? api.text([0, 23], '', c, 'number', node)
          : null;
        if (!tag && !value) {
          const n = opts.bars || 1;
          for (let i = 0; i < n; i++)
            api.line(
              [i * 21 - n * 10.5 + 2.5, 15],
              [i * 21 - n * 10.5 + 18.5, 15],
              c,
              2.6,
              { class: 'rule' },
              node,
            );
        }
        function toggle() {
          locked = locked === key ? null : key;
          hover = null;
          render();
        }
        let touch;
        node.onpointerdown = (e) => {
          if (e.pointerType === 'touch' && e.isPrimary && !gesture) touch = e;
        };
        node.onpointercancel = () => {
          touch = null;
        };
        node.onpointerup = (e) => {
          if (!touch || touch.pointerId !== e.pointerId) return;
          const distance = Math.hypot(
            e.clientX - touch.clientX,
            e.clientY - touch.clientY,
          );
          touch = null;
          if (distance < 10) toggle();
        };
        node.onclick = (e) => {
          if (
            e.pointerType !== 'touch' &&
            !e.sourceCapabilities?.firesTouchEvents
          )
            toggle();
        };
        node.onkeydown = (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            toggle();
          }
        };
        node.onpointerenter = (e) => {
          if (!gesture && e.pointerType === 'mouse') {
            hover = key;
            render();
          }
        };
        node.onpointerleave = () => {
          if (hover === key) {
            hover = null;
            render();
          }
        };
        actions.push({ key, node });
        return (p, s, v) => {
          if (p) set(node, { transform: translate(p) });
          if (s != null) text.textContent = s;
          if (value && v != null) value.textContent = v;
          if (value || s != null)
            node.setAttribute(
              'aria-label',
              [opts.aria || label, text.textContent, value?.textContent]
                .filter(Boolean)
                .join(' '),
            );
        };
      },
      handle(key, opts) {
        const { label, move, nudge, tap, ink = 'gold' } = opts;
        const node = add(controls, 'g', {
          class: 'grip',
          tabindex: 0,
          role: opts.range ? 'slider' : 'button',
          'aria-label': label,
          'data-grip': key,
          color: color(ink),
        });
        if (opts.range)
          set(node, {
            'aria-valuemin': opts.range[0],
            'aria-valuemax': opts.range[1],
          });
        api.circle([0, 0], 24, 'transparent', { class: 'hit' }, node);
        api.circle([0, 0], 14, 'currentColor', { class: 'glow' }, node);
        api.circle(
          [0, 0],
          7,
          'currentColor',
          { stroke: 'var(--paper)', 'stroke-width': 2.1 },
          node,
        );
        api.circle([0, 0], 1.7, 'paper', {}, node);
        const arrows = add(node, 'g');
        let pos = [0, 0],
          angles = [];
        function step(x, y, scale = 1, source = 'key') {
          nudge(x * scale, y * scale, source);
          render();
        }
        function press(d) {
          const dir = angles.find(
            (a) => d[0] * Math.cos(a) + d[1] * Math.sin(a) > 12,
          );
          if (dir != null) step(Math.cos(dir), Math.sin(dir), 1, 'arrow');
          else if (tap) {
            tap();
            render();
          }
        }
        bindDrag(
          node,
          () => pos,
          (point, start) => move(point, start),
          press,
          true,
        );
        node.onkeydown = (e) => {
          if (opts.range && (e.key === 'Home' || e.key === 'End')) {
            e.preventDefault();
            const sign = e.key === 'Home' ? -1 : 1;
            step(sign, 0, Number.MAX_SAFE_INTEGER);
            return;
          }
          const direction = {
            ArrowLeft: [-1, 0],
            ArrowRight: [1, 0],
            ArrowUp: [0, -1],
            ArrowDown: [0, 1],
          }[e.key];
          if (direction) {
            e.preventDefault();
            if (opts.range && opts.axis === 'y') {
              const up = direction[0] > 0 || direction[1] < 0;
              step(0, up ? -1 : 1, e.shiftKey ? 5 : 1);
            } else if (opts.range && direction[1])
              step(-direction[1], 0, e.shiftKey ? 5 : 1);
            else step(...direction, e.shiftKey ? 5 : 1);
          }
          if (tap && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            tap();
            render();
          }
        };
        return (p, dirs = [], value = null, desc = null) => {
          pos = p;
          angles = dirs;
          set(node, {
            transform: translate(p),
            'aria-valuenow': value,
            'aria-valuetext': desc,
          });
          arrows.replaceChildren();
          for (const a of dirs)
            api.path(
              'M16 -3l3 3 -3 3',
              'ink',
              1.45,
              {
                class: 'arrow',
                transform: 'rotate(' + (a * 180) / Math.PI + ')',
              },
              arrows,
            );
        };
      },
      surface(node, move, tap) {
        node.classList.add('surface');
        bindDrag(node, () => null, move, tap);
      },
      equation(items, o = {}) {
        const y = o.y ?? 244,
          nodes = [];
        for (const it of items) {
          if (typeof it === 'string')
            nodes.push({
              op: true,
              el: api.text([0, 0], it, 'ink', 'formula roman', overlay),
            });
          else {
            const upd = api.term(it.key, 0, it.sym ?? '', it.ink ?? 'ink', {
              value: true,
              width: 48,
              aria: it.aria || it.sym || it.key,
              y: 0,
            });
            nodes.push({ key: it.key, upd, node: overlay.lastElementChild });
          }
        }
        const eq = {
          set(key, value, sym) {
            const n = nodes.find((x) => x.key === key);
            if (!n) throw Error('Unknown equation term ' + key);
            n.upd(null, sym ?? null, value == null ? null : String(value));
            return eq;
          },
        };
        for (const n of nodes) (n.node ?? n.el).setAttribute('data-row', '');
        afters.push(() => spaceRow(nodes, y));
        return eq;
      },
      render,
    };
    function spaceRow(items, y) {
      const raw = items.map((n) => {
        if (n.el) return n.el.getBBox().width;
        let m = 0;
        for (const t of n.node.querySelectorAll('text'))
          m = Math.max(m, t.getBBox().width);
        return m;
      });
      const room = 248;
      const widths = (pad) =>
        raw.map((w, i) => w + (items[i].el ? 14 : 16) * pad);
      let wid = widths(1);
      if (wid.reduce((a, b) => a + b, 0) > room) wid = widths(0.45);
      const total = wid.reduce((a, b) => a + b, 0),
        k = Math.min(1, room / total);
      let x = (264 - total * k) / 2;
      items.forEach((n, i) => {
        const cx = x + (wid[i] * k) / 2;
        x += wid[i] * k;
        const t = 'translate(' + [cx, y] + ') scale(' + k + ')';
        if (n.el) set(n.el, { x: 0, y: 0, transform: t });
        else {
          set(n.node, { transform: t });
          const hit = n.node.querySelector('.hit');
          if (hit) set(hit, { x: -wid[i] / 2, width: wid[i] });
        }
      });
    }
    function rescueRows() {
      const at = (el) => {
        const m = el
          .getAttribute('transform')
          ?.match(/translate\(\s*([-\d.]+)[ ,]+([-\d.]+)/);
        return m
          ? [+m[1], +m[2]]
          : [+el.getAttribute('x'), +el.getAttribute('y')];
      };
      const span = (el, x) => {
        let w = 0;
        for (const t of el.tagName === 'text'
          ? [el]
          : el.querySelectorAll('text'))
          w = Math.max(w, t.getBBox().width);
        return [x - w / 2, x + w / 2];
      };
      const terms = [...svg.querySelectorAll('.term:not([data-row])')];
      const ops = [
        ...svg.querySelectorAll('text.formula:not([data-row])'),
      ].filter((t) => !t.closest('.term,.tag,[data-fixed]'));
      const done = new Set();
      for (const first of terms) {
        if (done.has(first)) continue;
        const y = at(first)[1];
        const row = [...terms, ...ops]
          .filter((el) => !done.has(el) && Math.abs(at(el)[1] - y) <= 7)
          .sort((a, b) => at(a)[0] - at(b)[0]);
        row.forEach((el) => done.add(el));
        const spans = row.map((el) => span(el, at(el)[0]));
        const bad = spans.some(
          ([l, r], i) => l < 3 || r > 261 || (i && l < spans[i - 1][1] + 1),
        );
        if (!bad) continue;
        const before = row.map((el) => ({
          x: el.getAttribute('x'),
          y: el.getAttribute('y'),
          transform: el.getAttribute('transform'),
        }));
        spaceRow(
          row.map((el) => (el.tagName === 'text' ? { el } : { node: el })),
          y,
        );
        row.forEach((el, i) => {
          const applied = {
            x: el.getAttribute('x'),
            y: el.getAttribute('y'),
            transform: el.getAttribute('transform'),
          };
          moved.set(el, { attrs: before[i], applied });
        });
      }
    }
    function point(e) {
      const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(
        svg.getScreenCTM().inverse(),
      );
      return [p.x, p.y];
    }
    function bindDrag(node, origin, move, tap, isGrip = false) {
      const drag = { origin, move, tap, isGrip };
      drags.set(node, drag);
      node.onpointerdown = (e) => {
        if (e.button || gesture) return;
        const start = point(e);
        let chosen = drag;
        if (isGrip)
          for (const [el, other] of drags) {
            if (
              other.isGrip &&
              el.style.display !== 'none' &&
              dist(start, other.origin()) < dist(start, chosen.origin())
            )
              chosen = other;
          }
        gesture = {
          node,
          id: e.pointerId,
          start,
          pos: chosen.origin() || start,
          chosen,
          initial: structuredClone(state),
          moved: false,
        };
        hover = null;
        node.setPointerCapture(e.pointerId);
      };
      node.onpointermove = (e) => {
        const g = gesture;
        if (!g || node !== g.node || g.id !== e.pointerId) return;
        const p = point(e);
        if (!g.moved && dist(p, g.start) < 1.8) return;
        g.moved = true;
        g.chosen.move(shift(g.pos, shift(p, g.start, -1)), g.initial, g.start);
        render();
      };
      node.onpointerup = (e) => {
        const g = gesture;
        if (!g || g.id !== e.pointerId) return;
        gesture = null;
        if (!g.moved && g.chosen.tap) {
          g.chosen.tap(g.chosen.isGrip ? shift(g.start, g.pos, -1) : g.start);
          render();
        }
      };
      node.onlostpointercapture = () => {
        if (gesture?.node === node) gesture = null;
      };
    }
    const moved = new Map(),
      memory = new Map();
    const LIMIT = 34;
    const offsets = [[0, 0]];
    for (let d = 2; d <= LIMIT; d += 2)
      for (const [x, y] of [
        [0, -1],
        [0, 1],
        [-1, 0],
        [1, 0],
        [-0.75, -0.75],
        [0.75, -0.75],
        [-0.75, 0.75],
        [0.75, 0.75],
      ])
        offsets.push([x * d, y * d]);
    const inked = new Set();
    function restore() {
      for (const el of inked) el.style.fill = '';
      inked.clear();
      for (const [el, was] of moved) {
        for (const [k, v] of Object.entries(was.attrs))
          if (el.getAttribute(k) === was.applied[k]) set(el, { [k]: v });
        el.style.fontSize = '';
        if (was.halo) {
          el.classList.remove('halo');
          el.removeAttribute('data-crowded');
        }
      }
      moved.clear();
    }
    const curves = new Map();
    function sample(el) {
      const d = el.tagName === 'path' ? el.getAttribute('d') : null;
      const out = [];
      if (d && /^[ML\d\s.,+-]*$/.test(d)) {
        for (const run of d.split('M')) {
          const v = run.match(/[-+]?(\d*\.)?\d+/g)?.map(Number) ?? [];
          for (let i = 0; i + 3 < v.length; i += 2) {
            const n = Math.max(
              1,
              Math.ceil(Math.hypot(v[i + 2] - v[i], v[i + 3] - v[i + 1]) / 1.5),
            );
            for (let k = 0; k <= n && out.length < 1200; k++)
              out.push(
                new DOMPoint(
                  v[i] + ((v[i + 2] - v[i]) * k) / n,
                  v[i + 1] + ((v[i + 3] - v[i + 1]) * k) / n,
                ),
              );
          }
        }
        return out;
      }
      const known = d && curves.get(d);
      if (known) return known;
      const length = el.getTotalLength(),
        count = Math.max(1, Math.min(400, Math.ceil(length / 2)));
      for (let i = 0; i <= count; i++) {
        const p = el.getPointAtLength((length * i) / count);
        out.push(new DOMPoint(p.x, p.y));
      }
      if (d) {
        if (curves.size > 40) curves.clear();
        curves.set(d, out);
      }
      return out;
    }
    function declutter() {
      const m = svg.getScreenCTM();
      if (!m) return;
      rescueRows();
      const inv = m.inverse();
      const user = (x, y) => new DOMPoint(x, y).matrixTransform(inv);
      const box = (el) => {
        const r = el.getBoundingClientRect(),
          a = user(r.left, r.top),
          b = user(r.right, r.bottom);
        return { l: a.x, t: a.y, r: b.x, b: b.y };
      };
      const ink = (el) => {
        const b = box(el),
          h = b.b - b.t;
        return { l: b.l, r: b.r, t: b.t + h * 0.11, b: b.b - h * 0.11 };
      };
      const lines = [],
        solids = [],
        placed = [];
      for (const el of svg.querySelectorAll(
        'path,line,polyline,polygon,rect,circle,ellipse',
      )) {
        if (
          el.closest('defs,[data-grip],[display=none]') ||
          el.classList.contains('hit')
        )
          continue;
        const st = getComputedStyle(el);
        let opacity = 1;
        for (let n = el; n && n !== svg; n = n.parentElement)
          opacity *= +getComputedStyle(n).opacity;
        const b = box(el),
          fa = alpha(st.fill) * +st.fillOpacity * opacity;
        const round = el.tagName === 'circle' || el.tagName === 'ellipse',
          small = b.r - b.l <= 12 && b.b - b.t <= 12;
        if (
          (fa >= 0.45 || el.hasAttribute('data-sketch')) &&
          (round || el.tagName === 'rect')
        ) {
          solids.push({
            ...b,
            dot: small,
            term: el.closest('.term'),
            fill: st.fill,
            fa,
          });
          continue;
        }
        const sa = alpha(st.stroke) * +st.strokeOpacity * opacity,
          half = parseFloat(st.strokeWidth) / 2;
        if (sa >= 0.45 && half >= 3 && (b.b - b.t < 1 || b.r - b.l < 1)) {
          const flat = b.b - b.t < 1;
          solids.push({
            l: b.l - (flat ? 0 : half),
            r: b.r + (flat ? 0 : half),
            t: b.t - (flat ? half : 0),
            b: b.b + (flat ? half : 0),
            dot: false,
            term: el.closest('.term'),
            fill: st.stroke,
            fa: sa,
          });
          continue;
        }
        if (sa < 0.25 || !el.getTotalLength) continue;
        const ctm = el.getScreenCTM();
        if (!ctm) continue;
        let clip = null;
        for (let n = el; n && n !== svg; n = n.parentElement) {
          const ref = n.getAttribute('clip-path')?.match(/#([^)'"]+)/)?.[1];
          const cr = ref && document.getElementById(ref)?.querySelector('rect');
          if (cr) {
            const x = +cr.getAttribute('x'),
              y = +cr.getAttribute('y');
            clip = {
              l: x,
              t: y,
              r: x + +cr.getAttribute('width'),
              b: y + +cr.getAttribute('height'),
            };
            break;
          }
        }
        const points = [];
        for (const local of sample(el)) {
          const s = local.matrixTransform(ctm),
            p = user(s.x, s.y);
          if (
            !clip ||
            (p.x >= clip.l && p.x <= clip.r && p.y >= clip.t && p.y <= clip.b)
          )
            points.push(p);
        }
        for (const p of points) lines.push(p);
      }
      const W = 266,
        H = 288,
        sum = new Int32Array(W * H);
      const cell = (v, max) =>
        Math.min(max - 1, Math.max(0, Math.floor(v) + 1));
      for (const p of lines) sum[cell(p.y, H) * W + cell(p.x, W)]++;
      for (let y = 1; y < H; y++)
        for (let x = 1, row = 0; x < W; x++) {
          row += sum[y * W + x];
          sum[y * W + x] = sum[(y - 1) * W + x] + row;
        }
      const hitsIn = (b) => {
        const l = cell(b.l, W) - 1,
          r = cell(b.r, W),
          t = cell(b.t, H) - 1,
          u = cell(b.b, H);
        return (
          sum[u * W + r] - sum[u * W + l] - sum[t * W + r] + sum[t * W + l]
        );
      };
      const handles = [...svg.querySelectorAll('[data-grip]')]
        .filter((g) => g.style.display !== 'none' && g.querySelector('.glow'))
        .map((g) => box(g.querySelector('.glow')));
      const rows = [...svg.querySelectorAll('.term')]
        .map((t) => box(t.querySelector('text') ?? t))
        .map((b) => (b.t + b.b) / 2);
      const onRow = (b) => rows.some((y) => Math.abs((b.t + b.b) / 2 - y) <= 8);
      const reserved = rows
        .filter((y) => rows.filter((o) => Math.abs(o - y) <= 8).length >= 2)
        .map((y) => ({ l: 0, r: 264, t: y - 10, b: y + 10 }));
      const texts = [];
      for (const el of svg.querySelectorAll('text')) {
        if (!el.textContent.trim() || el.closest('[data-grip],[display=none]'))
          continue;
        const b = ink(el);
        if (b.r <= b.l) continue;
        if (
          el.closest('.term,.tag,[data-fixed]') ||
          (el.classList.contains('formula') && onRow(b))
        )
          placed.push(b);
        else texts.push({ el, b });
      }
      const overlap = (a, b) =>
        Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l)) *
        Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t));
      function cost(b, el) {
        let c = 0;
        if (el.classList.contains('number') && el.textContent.trim().length > 2)
          for (const o of reserved) if (overlap(b, o) > 0.3) c += 300;
        c +=
          1000 *
          (Math.max(0, 3 - b.l) +
            Math.max(0, b.r - 261) +
            Math.max(0, 3 - b.t) +
            Math.max(0, b.b - 283));
        for (const o of placed) {
          const a = overlap(
            { l: b.l - 1.2, r: b.r + 1.2, t: b.t - 0.6, b: b.b + 0.6 },
            o,
          );
          if (a > 0.3) c += 500 + 5 * a;
        }
        for (const h of handles) {
          const a = overlap(b, {
            l: h.l + 5,
            t: h.t + 5,
            r: h.r - 5,
            b: h.b - 5,
          });
          if (a > 0) c += 400 + 5 * a;
        }
        const area = (b.r - b.l) * (b.b - b.t);
        let covered = 0;
        for (const s of solids) {
          if (s.term && s.term === el.closest('.term')) continue;
          const part = overlap(b, s) / area;
          if (s.dot && part > 0.05) c += 200 + 100 * part;
          else if (part < 0.88) covered += part;
        }
        if (covered > 0.03) c += 200 + 100 * covered;
        if (!el.classList.contains('halo')) {
          const hits = hitsIn(b);
          if (hits >= 2) c += 100 + hits;
        }
        return c;
      }
      const shifted = (b, [dx, dy]) => ({
        l: b.l + dx,
        r: b.r + dx,
        t: b.t + dy,
        b: b.b + dy,
      });
      function contrast(el, b) {
        const own = getComputedStyle(el).fill;
        const inside = solids.some(
          (s) =>
            s.fa > 0.6 &&
            s.fill === own &&
            overlap(b, s) / ((b.r - b.l) * (b.b - b.t)) >= 0.88,
        );
        if (inside && !inked.has(el)) {
          el.style.fill = 'var(--paper)';
          inked.add(el);
        }
      }
      const rest = [];
      texts.forEach((t, i) => {
        t.key = i + ':' + t.el.textContent.replace(/[\d.,−-]+/g, '#');
        const others = texts.filter((o) => o !== t).map((o) => o.b);
        if (
          cost(t.b, t.el) === 0 &&
          !others.some((o) => overlap(t.b, o) > 0.3)
        ) {
          placed.push(t.b);
          memory.delete(t.key);
          contrast(t.el, t.b);
        } else rest.push(t);
      });
      function search(t, b) {
        const last = memory.get(t.key);
        if (last && cost(shifted(b, last), t.el) === 0)
          return { at: last, c: 0 };
        let best = null;
        for (const at of offsets) {
          const distance = Math.hypot(...at),
            c = cost(shifted(b, at), t.el);
          if (!best || c + distance < best.c + best.distance)
            best = { at, c, distance };
          if (c === 0) break;
        }
        return best;
      }
      for (const t of rest) {
        let b = t.b,
          found = search(t, b),
          size = 1;
        if (found.c > 0) {
          const before = getComputedStyle(t.el).fontSize;
          t.el.style.fontSize = parseFloat(before) * 0.84 + 'px';
          const small = ink(t.el),
            again = search(t, small);
          if (again.c < found.c) {
            found = again;
            b = small;
            size = 0.84;
          } else t.el.style.fontSize = '';
        }
        let [dx, dy] = found.at;
        const end = shifted(b, found.at);
        if (end.r - end.l <= 258) {
          if (end.l < 3) dx += 3 - end.l;
          if (end.r > 261) dx -= end.r - 261;
        }
        if (end.t < 4) dy += 4 - end.t;
        if (end.b > 283) dy -= end.b - 283;
        memory.set(t.key, [dx, dy]);
        placed.push(shifted(b, [dx, dy]));
        contrast(t.el, shifted(b, [dx, dy]));
        const attrs = { x: t.el.getAttribute('x'), y: t.el.getAttribute('y') };
        set(t.el, { x: +attrs.x + dx, y: +attrs.y + dy });
        const halo = found.c > 0 && !t.el.classList.contains('halo');
        if (halo) {
          t.el.classList.add('halo');
          t.el.setAttribute('data-crowded', '');
        }
        if (dx || dy || size !== 1 || halo)
          moved.set(t.el, {
            attrs,
            applied: { x: t.el.getAttribute('x'), y: t.el.getAttribute('y') },
            halo,
          });
      }
    }
    function render() {
      restore();
      drawing.replaceChildren();
      active = hover ?? locked;
      draw(active);
      for (const f of afters) f();
      declutter();
      for (const { key, node } of actions) {
        node.classList.toggle('active', active === key);
        node.setAttribute('aria-pressed', key === locked);
      }
      const parts = [...drawing.querySelectorAll('[data-part]')];
      if (parts.some((n) => n.dataset.part === active))
        for (const n of parts)
          n.classList.toggle('dim', n.dataset.part !== active);
    }
    host.replaceChildren(svg);
    draw = spec.create(api);
    render();
    const watch =
      typeof ResizeObserver === 'function'
        ? new ResizeObserver(() => render())
        : null;
    watch?.observe(svg);
    document.fonts?.ready.then(() => svg.isConnected && render());
    return {
      getState: () => structuredClone(state),
      reset() {
        for (const k of Object.keys(state)) delete state[k];
        Object.assign(state, structuredClone(defaults));
        locked = hover = null;
        render();
      },
      destroy() {
        watch?.disconnect();
        svg.remove();
      },
    };
  }
  function define(name, spec) {
    if (registry.has(name)) throw Error('Duplicate widget ' + name);
    registry.set(name, spec);
  }
  return { define, mount, clamp, dist, polar, shift, fmt, add, set, color };
})();
