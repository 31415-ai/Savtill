import { closeNumber, type StudyScene } from './spec';

type Point = { x: number; y: number };
type Control = {
  knob: Point;
  left: number;
  right: number;
  min: number;
  max: number;
  value: string;
};
export type Measurement = Control & {
  secondary: (Control & { z: number; display: string; label: string }) | null;
  errors: string[];
  drawing: { kind: string; coords: number[] }[];
  width: number;
  height: number;
  point: Point | null;
  annotations: string[];
  relation: { names: string[]; values: string[]; signs: string[] } | null;
  plotTop: number;
  plotBottom: number;
  input: string;
  output: string;
  x: number;
  formula: string;
  labelX: string;
  labelY: string;
};

function matches(text: string, unit: string, value: number, precision = 7) {
  const raw = text.trim();
  if (!raw.endsWith(unit)) return false;
  const target = Number(value.toPrecision(precision));
  const rounded =
    Math.abs(target - value) > 8 * Number.EPSILON * Math.abs(value);
  if (raw.startsWith('≈') !== rounded) return false;
  const numeric = raw
    .slice(0, raw.length - unit.length)
    .trim()
    .replace(/^≈/, '')
    .replaceAll('−', '-');
  return (
    /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(numeric) &&
    Number(numeric) === target
  );
}

export function verifyMeasurement(
  m: Measurement,
  s: StudyScene,
  index: number,
  slice = s.secondary?.start ?? 0,
) {
  const errors = [...m.errors];
  const x = s.min + index * s.step;
  const y = (s.secondary?.rows[slice] ?? s.values)[index];
  if (s.secondary && m.secondary) {
    const z = s.secondary.min + slice * s.secondary.step;
    const actual = m.secondary;
    const target =
      actual.left +
      ((actual.right - actual.left) * slice) / (s.secondary.rows.length - 1);
    if (
      !Number.isFinite(target) ||
      !Number.isFinite(actual.knob.x) ||
      Math.abs(actual.knob.x - target) > 1 ||
      !closeNumber(z, actual.z) ||
      actual.min !== s.secondary.min ||
      actual.max !== s.secondary.max ||
      !matches(actual.display, s.secondary.unit, z) ||
      actual.display !== actual.value ||
      actual.label !== s.secondary.label
    ) {
      errors.push(
        'Slider z expected ' +
          z +
          ' but displayed ' +
          actual.display +
          ' and accessible value ' +
          actual.z,
      );
    }
  } else if (!!s.secondary !== !!m.secondary)
    errors.push('The number of sliders changed.');
  if (!Number.isFinite(m.height) || m.height < 100 || m.height > 1200)
    errors.push('Invalid frame height ' + m.height);
  if (
    !closeNumber(x, m.x) ||
    m.max !== s.max ||
    m.min !== s.min ||
    !matches(m.input, s.xUnit, x) ||
    m.input !== m.value
  )
    errors.push(
      'Slider target ' +
        x +
        ' displayed ' +
        m.input +
        ' and accessible value ' +
        m.x,
    );
  if (!matches(m.output, s.yUnit, y, s.outputPrecision))
    errors.push(
      'At x = ' +
        x +
        (m.secondary ? ', z = ' + m.secondary.z : '') +
        ' expected ' +
        y +
        ' ' +
        s.yUnit +
        ' and saw ' +
        m.output,
    );
  if (m.drawing.length !== s.drawing.length)
    errors.push('The number of diagram shapes changed.');
  for (const [i, { kind, frames }] of s.drawing.entries()) {
    const actual = m.drawing[i];
    const [a, b, c, d] = frames[slice * s.values.length + index];
    const expected = [25 + 214 * a, 11 + 68 * b, 25 + 214 * c, 11 + 68 * d];
    if (
      !actual ||
      actual.kind !== kind ||
      actual.coords.length !== 4 ||
      expected.some(
        (value, j) =>
          !Number.isFinite(actual.coords[j]) ||
          Math.abs(actual.coords[j] - value) > 0.2,
      )
    )
      errors.push(
        'Diagram shape ' + (i + 1) + ' is misplaced at x = ' + x + '.',
      );
  }
  if (
    m.labelX !== s.xLabel ||
    m.labelY !== s.yLabel ||
    m.formula !==
      'y = ' +
        s.formula.replace(/\*\*/g, '^').replace(/\*/g, '×').replace(/-/g, '−')
  )
    errors.push(
      'The rendered formula or labels do not match the checked specification.',
    );
  if (
    m.annotations.length !== s.annotations.length ||
    s.annotations.some((note, i) => note.text !== m.annotations[i])
  )
    errors.push('The drawing labels differ from the checked specification.');
  const row = m.relation;
  if (s.relation && row) {
    if (
      row.signs.length !== 2 ||
      row.signs[0] !== s.relation.operator ||
      row.signs[1] !== '='
    )
      errors.push('The equation shows the wrong operation.');
    for (const [i, term] of s.relation.terms.entries()) {
      const value = term.values[slice * s.values.length + index];
      if (
        row.names[i] !== term.label ||
        !matches(row.values[i], term.unit, value, 4)
      )
        errors.push(
          'The displayed operand differs from the calculation for ' +
            term.label +
            '.',
        );
    }
  } else if (Boolean(s.relation) !== Boolean(row))
    errors.push('Unexpected or missing live equation.');
  const horizontal =
    m.left + ((m.right - m.left) * index) / (s.values.length - 1);
  if (
    ![m.knob.x, horizontal].every(Number.isFinite) ||
    Math.abs(m.knob.x - horizontal) > 1
  )
    errors.push('The input handle is misplaced.');
  if (s.drawing.length || !m.point) {
    if (s.drawing.length && m.point)
      errors.push('A second plot duplicates the drawing.');
    if (!s.drawing.length && !m.point) errors.push('Missing graph.');
    return errors;
  }
  const all = s.secondary?.rows.flat() ?? s.values;
  const a = Math.min(0, ...all),
    b = Math.max(0, ...all);
  const vertical =
    m.plotBottom - ((m.plotBottom - m.plotTop) * (y - a)) / (b - a);
  if (
    ![m.point.x, m.point.y, vertical].every(Number.isFinite) ||
    Math.abs(m.point.x - horizontal) > 1 ||
    Math.abs(m.point.y - vertical) > 1
  )
    errors.push('The plotted point and current values disagree.');
  return errors;
}
