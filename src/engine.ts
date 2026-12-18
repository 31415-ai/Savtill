import { setImageEncoder } from './engine/artifacts/image';
import { encodeWithPort } from './image/port';
import { openLibrary } from './engine/db/library';
import { Engine } from './engine/runs/engine';
import { Research } from './engine/research';
import { RemoteReader } from './engine/providers/network';
import { SubQ } from './engine/providers/subq';
import { MediaTools } from './engine/media/manager';
import { Media } from './engine/media/reader';
import { Recorder } from './engine/replay/recorder';
import {
  endpoints,
  streams,
  errorCode,
  type ParentMessage,
  type WorkerMessage,
  type Bootstrap,
} from './engine/transport';
import type { StudyInspection } from './widget/spec';

const port = process.parentPort;
if (!port) throw new Error('Savtill requires an Electron utility process.');
const send = (message: WorkerMessage) => port.postMessage(message);
const keys = new Map<number, (key?: string) => void>();
const inspections = new Map<number, (value: StudyInspection) => void>();
type Subscription = {
  controller: AbortController;
  iterator: AsyncIterator<unknown>;
  pending: boolean;
};
const subscriptions = new Map<number, Subscription>();
const calls = new Set<Promise<void>>();
let sequence = 0;
let instance: Engine | undefined;
let recorder: Recorder | undefined;
let starting: Promise<void> | undefined;
let stopping = false;

const images = new Map<number, (port?: Electron.MessagePortMain) => void>();
setImageEncoder(async (task, signal) => {
  if (stopping) throw new Error('Engine stopped');
  const id = ++sequence;
  const pending = Promise.withResolvers<Electron.MessagePortMain | undefined>();
  const cancel = () => pending.resolve(undefined);
  try {
    signal.throwIfAborted();
    signal.addEventListener('abort', cancel, { once: true });
    images.set(id, pending.resolve);
    send({ kind: 'need-image-port', id });
    const channel = await pending.promise;
    if (!channel) throw new Error('Image worker unavailable');
    return encodeWithPort(channel, task, signal);
  } finally {
    signal.removeEventListener('abort', cancel);
    images.delete(id);
  }
});

async function start(config: Bootstrap) {
  const library = await openLibrary(config);
  try {
    const reader = new RemoteReader();
    const tools = await MediaTools.open(library, {
      overrides: config.overrides,
    });
    const media = new Media(tools, reader);
    const provider = new SubQ(
      () =>
        new Promise((resolve) => {
          if (stopping) {
            resolve(undefined);
            return;
          }
          const id = ++sequence;
          keys.set(id, resolve);
          send({ kind: 'need-key', id });
        }),
    );
    if (config.record)
      recorder = new Recorder(config.record.dir, config.record.level);
    const research = new Research({
      tools,
      reader,
      provider: recorder ? recorder.provider(provider) : provider,
      media,
      inspect: (spec, signal) =>
        new Promise((resolve, reject) => {
          signal.throwIfAborted();
          const id = ++sequence;
          const cancel = () => {
            inspections.delete(id);
            reject(signal.reason);
          };
          signal.addEventListener('abort', cancel, { once: true });
          inspections.set(id, (result) => {
            signal.removeEventListener('abort', cancel);
            resolve(result);
          });
          send({ kind: 'inspect', id, spec });
        }),
    });
    instance = new Engine(library, tools, research);
    recorder?.attach(instance);
    if (!stopping) send({ kind: 'ready', version: 1 });
  } catch (error) {
    library.close();
    throw error;
  }
}
function close(id: number) {
  const sub = subscriptions.get(id);
  if (!sub) return;
  subscriptions.delete(id);
  sub.controller.abort();
  void sub.iterator.return?.().catch(() => {});
}
async function pull(id: number) {
  const sub = subscriptions.get(id);
  if (!sub || sub.pending) return;
  sub.pending = true;
  try {
    const { value, done } = await sub.iterator.next();
    if (sub.controller.signal.aborted) return;
    send({ kind: 'event', id, value, done });
    if (done) close(id);
  } catch (error) {
    if (!sub.controller.signal.aborted)
      send({ kind: 'error', id, code: errorCode(error) });
    close(id);
  } finally {
    sub.pending = false;
  }
}
async function request(message: Extract<ParentMessage, { kind: 'request' }>) {
  const { id, method, value } = message;
  try {
    const methods = endpoints(instance!);
    if (!Object.hasOwn(methods, method)) throw new Error();
    const result = await methods[method](value as never);
    send({ kind: 'result', id, value: result });
  } catch (error) {
    send({ kind: 'error', id, code: errorCode(error) });
  }
}
async function shutdown() {
  if (stopping) return;
  stopping = true;
  for (const id of subscriptions.keys()) close(id);
  for (const resolve of keys.values()) resolve();
  keys.clear();
  for (const resolve of images.values()) resolve();
  images.clear();
  await starting;
  await Promise.allSettled(calls);
  recorder?.close();
  await instance?.shutdown();
  send({ kind: 'stopped' });
  port.removeAllListeners();
  process.exit(0);
}

type ParentEvent = { data: ParentMessage; ports: Electron.MessagePortMain[] };
port.on('message', ({ data, ports }: ParentEvent) => {
  if (data.kind === 'image-port') {
    const receive = images.get(data.id);
    if (receive) receive(ports[0]);
    else ports[0]?.close();
    return;
  }
  if (stopping) return;
  if (data.kind === 'init') {
    if (starting || data.version !== 1) {
      send({ kind: 'unavailable', code: 'VERSION_MISMATCH' });
      return;
    }
    starting = start(data.config).catch((error) => {
      send({ kind: 'unavailable', code: errorCode(error) });
    });
    return;
  }
  if (data.kind === 'shutdown') {
    void shutdown();
    return;
  }
  const { id } = data;
  if (!Number.isSafeInteger(id)) return;
  if (data.kind === 'key') {
    keys.get(id)?.(data.key);
    keys.delete(id);
    return;
  }
  if (data.kind === 'inspected') {
    inspections.get(id)?.(data.result);
    inspections.delete(id);
    return;
  }
  if (!instance) {
    send({ kind: 'error', id, code: 'ENGINE_OFFLINE' });
    return;
  }
  switch (data.kind) {
    case 'request': {
      const call = request(data);
      calls.add(call);
      void call.finally(() => calls.delete(call));
      break;
    }
    case 'subscribe': {
      if (subscriptions.size >= 128 || subscriptions.has(id)) {
        send({ kind: 'error', id, code: 'TOO_MANY_STREAMS' });
        return;
      }
      const controller = new AbortController();
      try {
        const types = streams(instance, controller.signal);
        if (!Object.hasOwn(types, data.stream)) throw new Error();
        const stream = types[data.stream](data.value as never);
        subscriptions.set(id, {
          controller,
          iterator: stream[Symbol.asyncIterator](),
          pending: false,
        });
        void pull(id);
      } catch (error) {
        controller.abort();
        send({ kind: 'error', id, code: errorCode(error) });
      }
      break;
    }
    case 'pull':
      void pull(id);
      break;
    case 'close':
      close(id);
      break;
  }
});
