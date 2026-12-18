import { parseExpressionAt, type Expression } from 'acorn';
import { z } from 'zod';

const label = z
  .string()
  .trim()
  .min(1)
  .max(48)
  .regex(/^[^<>{}`\\_^]+$/u);
const unit = z
  .string()
  .trim()
  .max(12)
  .regex(/^[^<>{}`\\_^]*$/u);
const finite = z.number().finite().min(-1e12).max(1e12);
const coordinate = z.string().trim().min(1).max(80);
const ink = z.enum(['input', 'parameter', 'output', 'guide']);
const shape = z.strictObject({
  kind: z.enum(['point', 'line', 'box']),
  ink,
  x1: coordinate,
  y1: coordinate,
  x2: z.string().trim().max(80),
  y2: z.string().trim().max(80),
});
const annotations = z
  .array(
    z.strictObject({
      text: label.max(18),
      ink,
      x: z.number().min(0).max(1),
      y: z.number().min(0).max(1),
      anchor: z.enum(['start', 'middle', 'end']),
    }),
  )
  .max(4);
const operands = z
  .array(
    z.strictObject({
      label: label.max(12),
      unit,
      ink,
    }),
  )
  .max(2);
type Coordinates = [number, number, number, number];
type Shape = z.infer<typeof shape>;
type Drawing = Pick<Shape, 'kind' | 'ink'> & { frames: Coordinates[] };
const parameter = z.strictObject({
  label,
  unit,
  min: finite,
  max: finite,
  initial: finite,
  step: finite,
  checks: z
    .array(z.strictObject({ x: finite, z: finite, y: finite }))
    .min(4)
    .max(12),
});
type Parameter = z.infer<typeof parameter>;
export const studyProposal = z.strictObject({
  title: label,
  description: z.string().trim().min(5).max(360),
  xLabel: label,
  xUnit: unit,
  yLabel: label,
  yUnit: unit,
  min: finite,
  max: finite,
  initial: finite,
  step: finite,
  equation: z.string().min(1).max(200),
  checks: z
    .array(z.strictObject({ x: finite, y: finite }))
    .min(3)
    .max(12),
  style: z.enum(['curve', 'bars', 'area']),
  diagram: z.array(shape).max(12),
  annotations: annotations.optional(),
  operands: operands.optional(),
  secondary: parameter.nullable(),
  illustrative: z.boolean(),
});
export type StudyProposal = z.infer<typeof studyProposal>;

export const studyResponse = studyProposal.extend({
  secondary: z.array(parameter).max(1),
  annotations,
  operands,
});
export function studyFields(
  spec: StudyProposal,
): z.infer<typeof studyResponse> {
  return {
    ...spec,
    secondary: spec.secondary ? [spec.secondary] : [],
    annotations: spec.annotations ?? [],
    operands: spec.operands ?? [],
  };
}
export type StudyScene = Omit<
  StudyProposal,
  'equation' | 'checks' | 'diagram' | 'secondary' | 'operands' | 'annotations'
> & {
  formula: string;
  values: number[];
  outputPrecision: number;
  secondary:
    | (Omit<Parameter, 'checks'> & { start: number; rows: number[][] })
    | null;
  drawing: Drawing[];
  annotations: z.infer<typeof annotations>;
  relation: {
    operator: string;
    terms: (z.infer<typeof operands>[number] & { values: number[] })[];
  } | null;
  start: number;
};
export type StudyInspection = {
  ok: boolean;
  disabled?: boolean;
  errors: string[];
  samples?: string[];
  screenshot?: Uint8Array;
  endpoints?: Uint8Array[];
};

const operations = new Map<string, (...values: number[]) => number>([
  ['abs', Math.abs],
  ['min', Math.min],
  ['max', Math.max],
  ['log', Math.log],
  ['log2', Math.log2],
  ['exp', Math.exp],
  ['sqrt', Math.sqrt],
  ['sin', Math.sin],
  ['cos', Math.cos],
]);
export class StudyConstraint extends Error {}
function invalid(message = 'Invalid Study expression'): never {
  throw new StudyConstraint(message);
}
type Variables = {
  x: number;
  z?: number;
  v?: number;
  y?: number;
  t?: number;
  u?: number;
};
function evaluate(node: Expression, variables: Variables, depth = 0): number {
  if (depth > 18) return invalid();
  const { x } = variables;
  const sub = (expr: Expression) => evaluate(expr, variables, depth + 1);
  switch (node.type) {
    case 'ParenthesizedExpression':
      return sub(node.expression);
    case 'Literal':
      return typeof node.value === 'number' && Number.isFinite(node.value)
        ? node.value
        : invalid();
    case 'Identifier': {
      if (node.name === 'pi') return Math.PI;
      if (
        node.name === 'x' ||
        node.name === 'z' ||
        node.name === 'v' ||
        node.name === 'y' ||
        node.name === 't' ||
        node.name === 'u'
      )
        return variables[node.name] ?? invalid();
      return invalid();
    }
    case 'UnaryExpression':
      if (node.operator === '-') return -sub(node.argument);
      if (node.operator === '+') return sub(node.argument);
      return invalid();
    case 'BinaryExpression': {
      if (node.left.type === 'PrivateIdentifier') return invalid();
      const left = sub(node.left),
        right = sub(node.right);
      switch (node.operator) {
        case '+':
          return left + right;
        case '-':
          return left - right;
        case '*':
          return left * right;
        case '/':
          if (right === 0)
            invalid(
              'The denominator is zero at x = ' +
                x +
                (variables.z === undefined ? '' : ', z = ' + variables.z) +
                '. Choose a domain where the formula is defined.',
            );
          return left / right;
        case '**':
          return left ** right;
        default:
          return invalid();
      }
    }
    case 'CallExpression': {
      if (node.callee.type !== 'Identifier' || node.optional) return invalid();
      const f = operations.get(node.callee.name);
      const count = node.arguments.length;
      if (
        !f ||
        (node.callee.name === 'min' || node.callee.name === 'max'
          ? count < 2 || count > 3
          : count !== 1)
      )
        return invalid();
      return f(
        ...node.arguments.map((arg) =>
          arg.type === 'SpreadElement' ? invalid() : sub(arg),
        ),
      );
    }
    default:
      return invalid();
  }
}
export function closeNumber(a: number, b: number) {
  return (
    Number.isFinite(a) &&
    Number.isFinite(b) &&
    Math.abs(a - b) <= Math.max(Number.EPSILON * 8, Math.abs(b) * 1e-5)
  );
}
function parseFormula(code: string) {
  if (!/^[a-zA-Z0-9.,+*/()\s-]+$/.test(code) || /\/\*|\/\//.test(code))
    invalid();
  try {
    const expression = parseExpressionAt(code, 0, {
      ecmaVersion: 2024,
      preserveParens: true,
    });
    if (code.slice(expression.end).trim()) invalid();
    return expression;
  } catch {
    return invalid('Use a single complete arithmetic expression.');
  }
}
function compileDrawing(
  diagram: Shape[],
  min: number,
  step: number,
  rows: number[][],
  parameter: Parameter | null,
): Drawing[] {
  if (!diagram.length) return [];
  const values = rows.flat(),
    width = rows[0].length;
  const low = Math.min(...values),
    high = Math.max(...values);
  let movement = 0;
  const drawing = diagram.map(({ kind, ink, x1, y1, x2, y2 }, j) => {
    if (ink === 'parameter' && !parameter)
      invalid('The parameter color requires a second control.');
    if (kind !== 'point' && (!x2 || !y2))
      invalid('Provide both endpoints of diagram shape ' + (j + 1) + '.');
    if (kind === 'point' && (x2 || y2))
      invalid('Use empty strings for the second endpoint of a point.');
    const terms = (kind === 'point' ? [x1, y1] : [x1, y1, x2, y2]).map(
      parseFormula,
    );
    let visible = false;
    const frames = values.map((y, position): Coordinates => {
      const i = position % width,
        row = Math.floor(position / width);
      const x = min + i * step;
      const variables = {
        x,
        y,
        z: parameter ? parameter.min + row * parameter.step : undefined,
        v: parameter ? row / (rows.length - 1) : undefined,
        t: i / (width - 1),
        u: (y - low) / (high - low),
      };
      const numbers = terms.map((term) => {
        const n = evaluate(term, variables);
        if (!Number.isFinite(n) || n < -1e-9 || n > 1 + 1e-9)
          invalid(
            'Diagram shape ' +
              (j + 1) +
              ' exceeds the unit canvas at x = ' +
              x +
              (variables.z === undefined ? '' : ', z = ' + variables.z) +
              '. Every coordinate must stay in [0,1].',
          );
        return Math.round(Math.max(0, Math.min(1, n)) * 1e6) / 1e6;
      });
      const [a, b, c = a, d = b] = numbers;
      if (kind === 'point') visible = true;
      if (kind === 'line' && Math.hypot((c - a) * 214, (d - b) * 68) > 2)
        visible = true;
      if (kind === 'box') {
        if (c < a || d < b)
          invalid(
            'Use the top left and bottom right corners of diagram box ' +
              (j + 1) +
              ' at x = ' +
              x +
              '.',
          );
        if ((c - a) * 214 > 1 && (d - b) * 68 > 1) visible = true;
      }
      return [a, b, c, d];
    });
    if (!visible)
      invalid(
        'Diagram shape ' + (j + 1) + ' is too small to see at any input.',
      );
    if (ink !== 'guide')
      for (const frame of frames)
        movement = Math.max(
          movement,
          ...frame.map(
            (v, i) => Math.abs(v - frames[0][i]) * (i % 2 === 0 ? 214 : 68),
          ),
        );
    return { kind, ink, frames };
  });
  if (movement < 4)
    invalid('Move a colored diagram part with the input or omit the diagram.');
  return drawing;
}
type Axis = Pick<StudyProposal, 'min' | 'max' | 'initial' | 'step'>;
function grid(axis: Axis, name: string, limit: number) {
  const { min, max, initial, step } = axis;
  const count = Math.round((max - min) / step);
  const start = Math.round((initial - min) / step);
  const index = (value: number) => {
    const ratio = (value - min) / step;
    const pos = Math.round(ratio);
    if (
      !Number.isFinite(ratio) ||
      Math.abs(ratio - pos) > 1e-7 ||
      pos < 0 ||
      pos > count
    )
      invalid(
        'The check at ' +
          name +
          ' = ' +
          value +
          ' cannot be reached by this control.',
      );
    return pos;
  };
  if (!Number.isInteger(count) || count < 2 || count > limit || step <= 0)
    invalid('Use 2–' + limit + ' uniform steps on ' + name + '.');
  if (start <= 0 || start >= count)
    invalid(
      'Choose an initial value strictly between the two endpoints of ' +
        name +
        '.',
    );
  index(max);
  index(initial);
  const inputs = Array.from({ length: count + 1 }, (_, i) => min + step * i);
  if (new Set(inputs.map((v) => v.toPrecision(7))).size !== inputs.length)
    invalid(
      'Some steps on ' +
        name +
        ' cannot be distinguished at seven significant digits.',
    );
  return { start, inputs, index };
}
function verifyReadout(name: string, text: string) {
  if (
    /\d+(?:[.,]\d+)?\s*(?:%|×|[xX]\b)|^[−-]?\d+(?:[.,]\d+)?(?:\s|$)/u.test(text)
  )
    invalid(
      'Remove the fixed numerical readout in ' +
        name +
        '. The displayed value changes when the user drags the control.',
    );
}
function outputPrecision(rows: number[][]) {
  for (let places = 3; places < 7; places++) {
    const merges = (a: number, b: number) =>
      a.toPrecision(places) === b.toPrecision(places) &&
      a.toPrecision(7) !== b.toPrecision(7);
    if (
      !rows.some((row, j) =>
        row.some(
          (value, i) =>
            (i > 0 && merges(value, row[i - 1])) ||
            (j > 0 && merges(value, rows[j - 1][i])),
        ),
      )
    )
      return places;
  }
  return 7;
}
export function compileStudy(input: unknown): StudyScene {
  const {
    equation,
    checks,
    diagram,
    secondary,
    annotations = [],
    operands = [],
    ...spec
  } = studyProposal.parse(input);
  const primary = grid(spec, 'x', 240);
  const axis = secondary ? grid(secondary, 'z', 24) : undefined;
  if (primary.inputs.length * (axis?.inputs.length ?? 1) > 2048)
    invalid('Use at most 2048 combinations of input settings.');
  for (const key of ['title', 'xLabel', 'yLabel', 'xUnit', 'yUnit'] as const)
    verifyReadout(key, spec[key]);
  if (secondary) {
    verifyReadout('secondary.label', secondary.label);
    verifyReadout('secondary.unit', secondary.unit);
  }
  if (
    spec.xLabel === spec.yLabel ||
    secondary?.label === spec.xLabel ||
    secondary?.label === spec.yLabel
  )
    invalid('Use distinct labels for the inputs and output.');
  const expression = parseFormula(equation);
  if (annotations.length && !diagram.length)
    invalid('Only place annotations on a diagram.');
  for (const note of annotations) verifyReadout('annotation', note.text);
  for (const term of operands) {
    verifyReadout('operand', term.label);
    verifyReadout('operand unit', term.unit);
  }
  if (
    !secondary &&
    [...annotations, ...operands].some((item) => item.ink === 'parameter')
  )
    invalid('The parameter color requires a second control.');
  let relation: StudyScene['relation'] = null;
  if (operands.length) {
    let root = expression;
    while (root.type === 'ParenthesizedExpression') root = root.expression;
    if (
      operands.length !== 2 ||
      root.type !== 'BinaryExpression' ||
      root.left.type === 'PrivateIdentifier' ||
      !['+', '-', '*', '/'].includes(root.operator)
    )
      invalid(
        'Name exactly two operands of a sum, difference, product or ratio, or supply an empty list.',
      );
    const branches = [root.left, root.right];
    relation = {
      operator:
        ({ '*': '×', '/': '÷', '-': '−' } as Record<string, string>)[
          root.operator
        ] ?? '+',
      terms: operands.map((term, j) => ({
        ...term,
        values: (axis?.inputs ?? [undefined]).flatMap((z) =>
          primary.inputs.map((x) => {
            const value = evaluate(branches[j], { x, z });
            if (!Number.isFinite(value) || Math.abs(value) > 1e12)
              invalid('A displayed equation term is out of range.');
            return value;
          }),
        ),
      })),
    };
  }
  const rows = (axis?.inputs ?? [undefined]).map((z) =>
    primary.inputs.map((x) => {
      const y = evaluate(expression, { x, z });
      if (!Number.isFinite(y) || Math.abs(y) > 1e12)
        invalid(
          'The formula is not finite or is out of range at x = ' +
            x +
            (z === undefined ? '' : ', z = ' + z) +
            '.',
        );
      return y;
    }),
  );
  const values = rows[axis?.start ?? 0];
  const distinct = (values: number[]) =>
    new Set(values.map((v) => v.toPrecision(7))).size > 1;
  if (!distinct(values))
    invalid(
      'The formula is constant across the x range at the starting position.',
    );
  if (axis && !distinct(rows.map((row) => row[primary.start])))
    invalid('Moving z has no effect at the starting position.');
  const covered = new Set<number>();
  const check = (x: number, y: number, z?: number) => {
    const i = primary.index(x),
      j = axis?.index(z ?? secondary!.initial) ?? 0;
    const key = j * values.length + i;
    const where = 'x = ' + x + (z === undefined ? '' : ', z = ' + z);
    if (covered.has(key))
      invalid(
        'More than one check was supplied for ' +
          where +
          '.' +
          (secondary && z === undefined
            ? ' Top-level checks use z = ' +
              secondary.initial +
              ' only. Put other contexts in secondary[0].checks with explicit x, z and y.'
            : ''),
      );
    covered.add(key);
    const computed = rows[j][i];
    if (!closeNumber(computed, y))
      invalid(
        'The formula gives ' +
          computed +
          ' at ' +
          where +
          ', but the independent check specifies ' +
          y +
          '. Check the denominator and units.',
      );
  };
  for (const c of checks) check(c.x, c.y);
  for (const x of [spec.min, spec.initial, spec.max]) {
    if (!covered.has((axis?.start ?? 0) * values.length + primary.index(x)))
      invalid('Missing an independent check at x = ' + x + '.');
  }
  let parameter: StudyScene['secondary'] = null;
  if (axis && secondary) {
    const { checks: corners, ...settings } = secondary;
    for (const p of corners) check(p.x, p.y, p.z);
    for (const z of [secondary.min, secondary.max])
      for (const x of [spec.min, spec.max]) {
        if (!covered.has(axis.index(z) * values.length + primary.index(x)))
          invalid(
            'Supply all four corner checks including x = ' +
              x +
              ', z = ' +
              z +
              '.',
          );
      }
    parameter = { ...settings, start: axis.start, rows };
  }
  return {
    ...spec,
    start: primary.start,
    values,
    outputPrecision: outputPrecision(rows),
    secondary: parameter,
    annotations,
    relation,
    drawing: compileDrawing(diagram, spec.min, spec.step, rows, secondary),
    formula: equation.trim().replace(/\s+/g, ' '),
  };
}
