import { MessageChannelMain, WebContentsView } from 'electron';
import { join } from 'node:path';

const page =
  'data:text/html,' +
  encodeURIComponent(
    `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; worker-src blob:">`,
  );

export class ImageHost {
  private view?: WebContentsView;
  private ready?: Promise<void>;
  private idle?: ReturnType<typeof setTimeout>;

  async connect() {
    clearTimeout(this.idle);
    if (!this.view) {
      const view = new WebContentsView({
        webPreferences: {
          preload: join(__dirname, 'image-preload.cjs'),
          sandbox: true,
          nodeIntegration: false,
          contextIsolation: true,
          backgroundThrottling: false,
          partition: 'image-decoder',
        },
      });
      this.view = view;
      const web = view.webContents;
      web.setWindowOpenHandler(() => ({ action: 'deny' }));
      web.on('will-navigate', (event) => event.preventDefault());
      const reset = () => {
        if (this.view === view) this.close();
      };
      web.once('render-process-gone', reset);
      web.once('preload-error', reset);
      this.ready = web.loadURL(page);
    }
    const view = this.view;
    this.idle = setTimeout(() => this.close(), 60_000);
    try {
      await this.ready;
    } catch (error) {
      if (this.view === view) this.close();
      throw error;
    }
    if (this.view !== view) throw new Error('Image host closed');
    const { port1, port2 } = new MessageChannelMain();
    view.webContents.postMessage('image', null, [port2]);
    return port1;
  }

  close() {
    clearTimeout(this.idle);
    const view = this.view;
    this.view = undefined;
    this.ready = undefined;
    if (view && !view.webContents.isDestroyed()) view.webContents.close();
  }
}
