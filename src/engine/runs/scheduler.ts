import { setTimeout as delay } from 'node:timers/promises';
import { Problem } from './state';

export const MAX_INPUT = 3_800_000;
export const MAX_BODY = 25 * 1024 * 1024;
export const IMAGE_TOKENS = 2048;
export const DEFAULT_OUTPUT_TOKENS = 64_000;
const minute = 60_000;

export function estimateTokens(input: string) {
  let cost = 0,
    word = 0,
    digits = 0,
    spaces = 0;
  function flush() {
    if (word) cost += Math.max(1, word / 4.6);
    if (digits) cost += Math.ceil(digits / 3);
    if (spaces > 1) cost += Math.ceil((spaces - 1) / 8);
    word = digits = spaces = 0;
  }
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) {
      if (!word) flush();
      word++;
    } else if (c >= 48 && c <= 57) {
      if (!digits) flush();
      digits++;
    } else if (c === 32 || c === 9) {
      if (!spaces) flush();
      spaces++;
    } else {
      flush();
      if (c <= 127) cost += c === 10 ? 0.55 : 0.78;
      else if (c >= 0xd800 && c <= 0xdbff) {
        cost += 3;
        i++;
      } else if (c >= 0x3000) cost += 1.35;
      else cost += 1.05;
    }
  }
  flush();
  return Math.ceil(cost * 1.08);
}
type Reservation = {
  at: number;
  input: number;
  output: number;
  active: boolean;
};
export const nextMinute = () =>
  Date.now() +
  minute -
  (Date.now() % minute) +
  1000 +
  Math.floor(Math.random() * 1500);
export async function until(time: number, signal: AbortSignal) {
  if (time > Date.now()) await delay(time - Date.now(), undefined, { signal });
  signal.throwIfAborted();
}

export class Scheduler {
  private ledger: Reservation[] = [];
  private waiting = new Set<() => void>();
  private blockedUntil = 0;
  private readonly limits;
  constructor(
    limits = {
      requests: 250,
      input: 5_000_000,
      output: 500_000,
      total: 5_500_000,
      concurrent: 10,
    },
  ) {
    this.limits = limits;
  }
  block(until: number) {
    this.blockedUntil = Math.max(this.blockedUntil, until);
    this.wake();
  }
  private wake() {
    for (const wake of this.waiting) wake();
  }
  private fits(input: number, output: number) {
    const now = Date.now();
    if (now < this.blockedUntil) return false;
    const start = now - (now % minute);
    this.ledger = this.ledger.filter((r) => r.active || r.at >= start);
    const recent = this.ledger.filter((r) => r.at >= start),
      active = this.ledger.filter((r) => r.active);
    const used = recent.reduce((n, r) => n + r.input, 0) + input;
    const generated = recent.reduce((n, r) => n + r.output, 0) + output;
    return (
      recent.length < this.limits.requests &&
      active.length < this.limits.concurrent &&
      used <= this.limits.input &&
      generated <= this.limits.output &&
      used + generated <= this.limits.total &&
      active.reduce((n, r) => n + r.input, 0) + input <= this.limits.input
    );
  }
  async acquire(
    input: number,
    signal: AbortSignal,
    onWait: (time: number) => void,
    output = DEFAULT_OUTPUT_TOKENS,
  ) {
    if (
      input > Math.min(MAX_INPUT, this.limits.input) ||
      input + output > this.limits.total ||
      output > this.limits.output
    )
      throw new Problem(
        'BUDGET_EXCEEDED',
        'This request is too large for a single model call. Reduce the selection.',
      );
    let reported = false;
    while (!this.fits(input, output)) {
      signal.throwIfAborted();
      const time = Math.max(this.blockedUntil, nextMinute());
      if (!reported) {
        onWait(time);
        reported = true;
      }
      signal.throwIfAborted();
      await new Promise<void>((resolve) => {
        const timer = setTimeout(done, Math.max(1, time - Date.now()));
        const waiters = this.waiting;
        function done() {
          clearTimeout(timer);
          waiters.delete(done);
          signal.removeEventListener('abort', done);
          resolve();
        }
        waiters.add(done);
        signal.addEventListener('abort', done, { once: true });
      });
    }
    signal.throwIfAborted();
    const row = { at: Date.now(), input, output, active: true };
    this.ledger.push(row);
    return (
      actual?: { input: number | null; output: number | null } | null,
    ) => {
      if (!row.active) return;
      row.active = false;
      if (actual === null) this.ledger = this.ledger.filter((r) => r !== row);
      else {
        row.input = actual?.input ?? row.input;
        row.output = actual?.output ?? row.output;
      }
      this.wake();
    };
  }
}
