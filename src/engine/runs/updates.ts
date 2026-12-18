export class Updates {
  private listeners = new Set<() => void>();
  private closed = false;
  get observed() {
    return this.listeners.size > 0;
  }
  notify() {
    for (const wake of this.listeners) wake();
  }
  close() {
    this.closed = true;
    this.notify();
    this.listeners.clear();
  }
  async *watch<T>(read: () => T[], signal?: AbortSignal) {
    let pending = true;
    let resume: (() => void) | undefined;
    const wake = () => {
      pending = true;
      resume?.();
    };
    this.listeners.add(wake);
    signal?.addEventListener('abort', wake, { once: true });
    try {
      while (!this.closed && !signal?.aborted) {
        if (!pending)
          await new Promise<void>((resolve) => {
            resume = resolve;
          });
        resume = undefined;
        if (this.closed || signal?.aborted) break;
        pending = false;
        for (const value of read()) {
          if (signal?.aborted || this.closed) return;
          yield value;
        }
      }
    } finally {
      this.listeners.delete(wake);
      signal?.removeEventListener('abort', wake);
    }
  }
}
