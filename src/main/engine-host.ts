import { mediaEnvironment } from '../engine/media/environment';
import { utilityProcess, type UtilityProcess } from 'electron';
import { join } from 'node:path';
import type { EngineBackend } from '../engine/backend';
import type { RunSignal } from '../engine/types';
import type { ToolsView } from '../engine/media';
import type {
  Bootstrap,
  Endpoints,
  Streams,
  EventOf,
  ParentMessage,
  WorkerMessage,
} from '../engine/transport';
import { ImageHost } from './image-host';
import type { StudyInspector } from './study-inspector';

type Pending = {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
};
type Reply = Extract<WorkerMessage, { kind: 'result' | 'event' }>;
const offline = () => new Error('ENGINE_OFFLINE');

export class EngineHost {
  readonly backend: EngineBackend;
  private readonly config: Bootstrap;
  private readonly getKey: () => Promise<string | undefined>;
  private readonly inspector: StudyInspector;
  private sequence = 0;
  private child?: UtilityProcess;
  private pending = new Map<number, Pending>();
  private startup?: Promise<UtilityProcess>;
  private closed = false;
  private ready = false;
  private failures = 0;

  constructor(
    config: Bootstrap,
    getKey: () => Promise<string | undefined>,
    inspector: StudyInspector,
  ) {
    this.config = config;
    this.getKey = getKey;
    this.inspector = inspector;
    this.backend = {
      tools: {
        status: () => this.call('status'),
        plan: (i) => this.call('plan', i),
        manage: (i) => this.call('manage', i),
        watch: (afterSeq, signal) => this.watch('tools', { afterSeq }, signal),
      },
      create: (i) => this.call('create', i),
      snapshot: (runId) => this.call('snapshot', { runId }),
      watch: (runId, afterSeq, signal) =>
        this.watch('runs', { runId, afterSeq }, signal),
      sources: (i) => this.call('sources', i),
      review: (action, i) =>
        this.call(action === 'hold' ? 'hold' : 'resumeReview', i),
      select: (i) => this.call('select', i),
      confirm: (i) => this.call('confirm', i),
      control: (action, i) => this.call(action, i),
      read: (i) => this.call('read', i),
      evidence: (i) => this.call('evidence', i),
      exportPage: (i) => this.call('exportPage', i),
      savePosition: (i) => this.call('savePosition', i),
      list: (i) => this.call('list', i),
      open: (sessionId) => this.call('open', { sessionId }),
      dispose: () => {
        void this.shutdown();
      },
    };
  }
  available() {
    return this.ready && !this.closed;
  }
  private async provideKey(child: UtilityProcess, id: number) {
    let key: string | undefined;
    try {
      if (!this.closed) key = await this.getKey();
    } catch {}
    if (child === this.child)
      this.send(child, { kind: 'key', id, key: this.closed ? undefined : key });
  }
  start() {
    if (this.closed || this.failures > 2)
      return Promise.reject<UtilityProcess>(offline());
    if (this.startup) return this.startup;
    const entry = join(__dirname, 'engine.cjs');
    const child = utilityProcess.fork(entry, [], {
      serviceName: 'Savtill Research',
      stdio: 'ignore',
      execArgv: [],
      env: mediaEnvironment(this.config.root),
    });
    this.child = child;
    const images = new ImageHost();
    const startup = Promise.withResolvers<UtilityProcess>();
    this.startup = startup.promise;
    const timer = setTimeout(() => {
      startup.reject(offline());
      child.kill();
    }, 90_000);
    child.once('spawn', () => {
      this.send(child, { kind: 'init', version: 1, config: this.config });
    });
    child.on('message', (message: WorkerMessage) => {
      if (child !== this.child) return;
      switch (message.kind) {
        case 'ready':
          if (message.version !== 1) {
            startup.reject(offline());
            child.kill();
            return;
          }
          clearTimeout(timer);
          this.ready = true;
          startup.resolve(child);
          break;
        case 'unavailable':
          this.failures = 3;
          startup.reject(new Error(message.code));
          child.kill();
          break;
        case 'need-image-port': {
          const { id } = message;
          void images.connect().then(
            (port) => {
              if (
                child !== this.child ||
                !this.send(child, { kind: 'image-port', id }, [port])
              )
                port.close();
            },
            () => this.send(child, { kind: 'image-port', id }),
          );
          break;
        }
        case 'need-key': {
          void this.provideKey(child, message.id);
          break;
        }
        case 'inspect': {
          const { id } = message;
          this.inspector.inspect(message.spec).then(
            (result) => this.send(child, { kind: 'inspected', id, result }),
            () =>
              this.send(child, {
                kind: 'inspected',
                id,
                result: {
                  ok: false,
                  disabled: true,
                  errors: ['The Study checker is unavailable.'],
                },
              }),
          );
          break;
        }
        case 'event':
        case 'result':
        case 'error': {
          const pending = this.pending.get(message.id);
          this.pending.delete(message.id);
          if (message.kind === 'error')
            pending?.reject(new Error(message.code));
          else pending?.resolve(message);
          break;
        }
        case 'stopped':
          break;
      }
    });
    child.once('exit', () => {
      images.close();
      clearTimeout(timer);
      if (child !== this.child) return;
      this.ready = false;
      this.child = undefined;
      this.startup = undefined;
      startup.reject(offline());
      for (const pending of this.pending.values()) pending.reject(offline());
      this.pending.clear();
      if (!this.closed && ++this.failures <= 2)
        void this.start().catch(() => {});
    });
    return this.startup;
  }
  private send(
    child: UtilityProcess,
    message: ParentMessage,
    ports?: Electron.MessagePortMain[],
  ) {
    if (this.child !== child) return false;
    try {
      child.postMessage(message, ports);
      return true;
    } catch {
      return false;
    }
  }
  private async exchange(
    child: UtilityProcess,
    message: ParentMessage & { id: number },
    signal?: AbortSignal,
  ) {
    if (this.closed || child !== this.child || this.pending.size >= 512)
      throw offline();
    signal?.throwIfAborted();
    const { id } = message;
    const next = Promise.withResolvers<unknown>();
    this.pending.set(id, next);
    const abort = () => next.resolve({ kind: 'event', id, done: true });
    signal?.addEventListener('abort', abort, { once: true });
    const timer =
      message.kind === 'request'
        ? setTimeout(
            () => next.reject(offline()),
            message.method === 'stage' ? 30 * 60_000 : 120_000,
          )
        : undefined;
    try {
      if (!this.send(child, message)) throw offline();
      return (await next.promise) as Reply;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      this.pending.delete(id);
    }
  }
  async call<K extends keyof Endpoints>(
    method: K,
    ...args: Parameters<Endpoints[K]>
  ): Promise<Awaited<ReturnType<Endpoints[K]>>> {
    const child = await this.start();
    const reply = await this.exchange(child, {
      kind: 'request',
      method,
      id: ++this.sequence,
      value: args[0],
    });
    return reply.value as Awaited<ReturnType<Endpoints[K]>>;
  }
  async *watch<K extends keyof Streams>(
    stream: K,
    value: Parameters<Streams[K]>[0],
    signal?: AbortSignal,
  ): AsyncGenerator<EventOf<K>> {
    while (!this.closed && !signal?.aborted) {
      const child = await this.start();
      const id = ++this.sequence;
      let first = true;
      try {
        while (!this.closed && !signal?.aborted) {
          const next = await this.exchange(
            child,
            first
              ? { kind: 'subscribe', id, stream, value }
              : { kind: 'pull', id },
            signal,
          );
          if (next.kind !== 'event' || next.done) return;
          first = false;
          if (value && 'afterSeq' in value) {
            const event = next.value as RunSignal | ToolsView;
            if ('seq' in event) value = { ...value, afterSeq: event.seq };
            else if (event.kind === 'committed')
              value = { ...value, afterSeq: event.view.seq };
          }
          yield next.value as EventOf<K>;
        }
      } catch (error) {
        if (this.closed || signal?.aborted) return;
        if (child === this.child || this.failures > 2) throw error;
        if (stream === 'runs' && value && 'runId' in value)
          yield { kind: 'resync', runId: value.runId } as EventOf<K>;
      } finally {
        this.send(child, { kind: 'close', id });
      }
    }
  }
  async shutdown() {
    if (this.closed) return;
    this.closed = true;
    this.inspector.close();
    const child = this.child;
    if (!child) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => child.kill(), 12_000);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      if (!this.send(child, { kind: 'shutdown' })) child.kill();
    });
  }
}
