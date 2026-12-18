import type { MessagePortMain } from 'electron';
import type { ImageTask } from './codec';

export async function encodeWithPort(
  port: MessagePortMain,
  task: ImageTask,
  signal: AbortSignal,
) {
  const result = Promise.withResolvers<Uint8Array>();
  const stop = () => result.reject(new Error('Image worker stopped'));
  try {
    signal.throwIfAborted();
    signal.addEventListener('abort', stop, { once: true });
    port.once('close', stop);
    port.once('message', ({ data }) => {
      if (data instanceof Uint8Array) result.resolve(data);
      else stop();
    });
    port.start();
    port.postMessage(task);
    return await result.promise;
  } finally {
    signal.removeEventListener('abort', stop);
    port.close();
  }
}
