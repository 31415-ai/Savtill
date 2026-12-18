import { ipcRenderer } from 'electron';
import ImageWorker from './image/worker?worker&inline';

let worker: Worker | undefined;
ipcRenderer.on('image', ({ ports }) => {
  if (!worker) {
    worker = new ImageWorker();
    worker.onerror = () => {
      worker?.terminate();
      worker = undefined;
    };
  }
  worker.postMessage(null, ports);
});
