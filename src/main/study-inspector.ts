import {
  BrowserWindow,
  session,
  type NativeImage,
  type WebContents,
} from 'electron';
import { randomUUID } from 'node:crypto';
import { StudyDocuments, frameUrl } from '../widget/document';
import { compileStudy, type StudyInspection } from '../widget/spec';
import { verifyMeasurement, type Measurement } from '../widget/validation';
import measure from '../widget/measure.js?raw';

const nextPaint =
  'new Promise(resolve => requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))';
const height = 1200;
function drawn(image: NativeImage) {
  if (image.isEmpty()) return false;
  const pixels = image.resize({ width: 120, quality: 'good' }).toBitmap();
  const colors = new Set<number>();
  for (let i = 0; i + 3 < pixels.length; i += 4)
    colors.add(pixels.readUInt32LE(i));
  return colors.size > 12;
}
async function move(
  info: Pick<Measurement, 'knob' | 'width'>,
  target: number,
  contents: WebContents,
) {
  const { knob, width } = info;
  if (
    knob.x < 0 ||
    knob.x >= width ||
    knob.y < 0 ||
    knob.y >= height ||
    target < 0 ||
    target >= width
  )
    throw new Error('Invalid grip coordinates');
  const mouse = (type: string, x: number, down: boolean, clickCount = 0) =>
    contents.debugger.sendCommand('Input.dispatchMouseEvent', {
      type,
      x,
      y: knob.y,
      pointerType: 'mouse',
      button: down || type === 'mouseReleased' ? 'left' : 'none',
      buttons: down ? 1 : 0,
      clickCount,
    });
  await mouse('mouseMoved', knob.x, false);
  await mouse('mousePressed', knob.x, true, 1);
  try {
    for (let i = 1; i <= 5; i++)
      await mouse('mouseMoved', knob.x + ((target - knob.x) * i) / 5, true);
  } finally {
    await mouse('mouseReleased', target, false, 1);
  }
}
async function arrow(
  contents: WebContents,
  key: 'ArrowRight' | 'ArrowLeft',
  axis: 'x' | 'z' = 'x',
) {
  await contents.executeJavaScriptInIsolatedWorld(1001, [
    { code: "document.querySelector('[data-grip=" + axis + "]').focus()" },
  ]);
  const params = {
    key,
    code: key,
    windowsVirtualKeyCode: key === 'ArrowLeft' ? 37 : 39,
  };
  try {
    await contents.debugger.sendCommand('Input.dispatchKeyEvent', {
      type: 'keyDown',
      ...params,
    });
  } finally {
    await contents.debugger.sendCommand('Input.dispatchKeyEvent', {
      type: 'keyUp',
      ...params,
    });
  }
}

export class StudyInspector {
  private disabled = false;
  private serial = Promise.resolve();
  private active?: BrowserWindow;
  async inspect(input: unknown): Promise<StudyInspection> {
    const pending = this.serial.then(() => this.run(input));
    this.serial = pending.then(
      () => {},
      () => {},
    );
    return pending;
  }
  close() {
    this.disabled = true;
    this.active?.destroy();
  }
  private async run(input: unknown): Promise<StudyInspection> {
    if (this.disabled)
      return {
        ok: false,
        disabled: true,
        errors: ['Study checks are unavailable in this session.'],
      };
    const spec = compileStudy(input);
    const vault = new StudyDocuments();
    const url = frameUrl(vault.issue(input).frameToken);
    const sandbox = session.fromPartition('study-inspection-' + randomUUID(), {
      cache: false,
    });
    let breach = false;
    const block = () => {
      breach = true;
    };
    sandbox.setPermissionRequestHandler((_w, _p, cb) => {
      block();
      cb(false);
    });
    sandbox.setPermissionCheckHandler(() => {
      block();
      return false;
    });
    sandbox.on('will-download', (event) => {
      block();
      event.preventDefault();
    });
    sandbox.webRequest.onBeforeRequest((request, reply) => {
      const cancel = request.url !== url || request.method !== 'GET';
      if (cancel) block();
      reply({ cancel });
    });
    sandbox.protocol.handle('savtill-widget', (request) =>
      vault.serve(request),
    );
    const win = new BrowserWindow({
      show: false,
      frame: false,
      useContentSize: true,
      width: 480,
      height,
      skipTaskbar: true,
      paintWhenInitiallyHidden: true,
      webPreferences: {
        session: sandbox,
        offscreen: true,
        nodeIntegration: false,
        nodeIntegrationInSubFrames: false,
        contextIsolation: true,
        sandbox: true,
        backgroundThrottling: false,
        webSecurity: true,
        webviewTag: false,
        spellcheck: false,
      },
    });
    this.active = win;
    const web = win.webContents;
    web.setWindowOpenHandler(() => {
      block();
      return { action: 'deny' };
    });
    web.on('will-navigate', (event) => {
      block();
      event.preventDefault();
    });
    web.on('will-attach-webview', (event) => {
      block();
      event.preventDefault();
    });
    const execute = (code: string) =>
      web.executeJavaScriptInIsolatedWorld(1001, [{ code }]);
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timeout = setTimeout(
        () => reject(new Error('Inspection timed out')),
        40000,
      );
    });
    const samples: string[] = [],
      errors: string[] = [];
    let screenshot: Uint8Array | undefined;
    const endpoints: Uint8Array[] = [];
    let phase = 'opening the verifier';
    const verify = async () => {
      await win.loadURL(url);
      phase = 'activating local input';
      web.debugger.attach('1.3');
      const send = (method: string, params: object) =>
        web.debugger.sendCommand(method, params);
      await send('Emulation.setFocusEmulationEnabled', { enabled: true });
      phase = 'checking isolation';
      const isolated = await web.executeJavaScript(
        'typeof process==="undefined" && typeof require==="undefined" && typeof window.electronTRPC==="undefined" && window.origin==="null"',
      );
      if (!isolated) throw new Error('Isolation failed');
      const last = spec.values.length - 1;
      const middle = Math.round(last / 2);
      for (const width of [480, 320, 720])
        for (const scheme of ['light', 'dark']) {
          phase = 'measuring the ' + width + 'px ' + scheme + ' layout';
          win.setContentSize(width, height);
          await send('Emulation.setEmulatedMedia', {
            features: [{ name: 'prefers-color-scheme', value: scheme }],
          });
          await execute(nextPaint);
          let index = spec.start;
          let slice = spec.secondary?.start ?? 0;
          const read = async () => {
            const m = (await execute(measure)) as Measurement;
            if (m.width !== width) throw new Error('Incorrect viewport');
            const failure = verifyMeasurement(m, spec, index, slice);
            samples.push(
              `${width}px ${scheme}: ${m.input}${m.secondary ? ', ' + m.secondary.display : ''} → ${m.output}, height ${m.height}px`,
            );
            for (const message of failure)
              if (errors.length < 24)
                errors.push(`${width}px ${scheme}: ${message}`);
            return m;
          };
          let current = await read();
          const capture = async () => {
            await execute(nextPaint);
            const image = await web.capturePage(
              { x: 0, y: 0, width, height: Math.min(current.height, height) },
              { stayHidden: true, stayAwake: true },
            );
            if (!drawn(image)) throw new Error('Blank screenshot');
            return image.toPNG();
          };
          if (!screenshot) {
            phase = 'capturing the initial view';
            screenshot = await capture();
          }
          phase =
            'checking pointer and keyboard input at ' +
            width +
            'px in ' +
            scheme;
          const drag = async (target: number, axis: 'x' | 'z' = 'x') => {
            const control = axis === 'x' ? current : current.secondary;
            const end =
              axis === 'x' ? last : (spec.secondary?.rows.length ?? 1) - 1;
            if (!control || !end) throw new Error('Grip missing');
            await move(
              { knob: control.knob, width: current.width },
              control.left + ((control.right - control.left) * target) / end,
              web,
            );
            if (axis === 'x') index = target;
            else slice = target;
            current = await read();
          };
          const nudge = async (delta: 1 | -1, axis: 'x' | 'z' = 'x') => {
            await arrow(web, delta === 1 ? 'ArrowRight' : 'ArrowLeft', axis);
            if (axis === 'x') index += delta;
            else slice += delta;
            current = await read();
          };
          await drag(0);
          if (!spec.secondary && width === 320 && scheme === 'light')
            endpoints.push(await capture());
          await nudge(1);
          await drag(last);
          if (!spec.secondary && width === 320 && scheme === 'dark')
            endpoints.push(await capture());
          await nudge(-1);
          await drag(middle);
          if (spec.secondary) {
            const end = spec.secondary.rows.length - 1;
            await drag(0, 'z');
            await nudge(1, 'z');
            await drag(end, 'z');
            await nudge(-1, 'z');
            await drag(0);
            await drag(0, 'z');
            if (width === 320 && scheme === 'light')
              endpoints.push(await capture());
            await drag(last);
            await drag(end, 'z');
            if (width === 320 && scheme === 'dark')
              endpoints.push(await capture());
            await drag(0);
            await drag(spec.secondary.start, 'z');
          }
          if (index !== spec.start) {
            await move(
              current,
              current.left +
                ((current.right - current.left) * spec.start) / last,
              web,
            );
          }
        }
      phase = 'checking permissions and connections';
      if (breach) throw new Error('Unexpected request');
      return { ok: !errors.length, errors, samples, screenshot, endpoints };
    };
    try {
      return await Promise.race([verify(), deadline]);
    } catch {
      this.disabled = true;
      return {
        ok: false,
        disabled: true,
        errors: [
          'The isolated browser stopped while ' +
            phase +
            ' after ' +
            samples.length +
            ' states.',
        ],
      };
    } finally {
      clearTimeout(timeout);
      if (!web.isDestroyed() && web.debugger.isAttached())
        web.debugger.detach();
      if (!win.isDestroyed()) win.destroy();
      this.active = undefined;
      vault.clear();
      sandbox.protocol.unhandle('savtill-widget');
      sandbox.webRequest.onBeforeRequest(null);
      sandbox.removeAllListeners('will-download');
      sandbox.setPermissionRequestHandler(null);
      sandbox.setPermissionCheckHandler(null);
    }
  }
}
