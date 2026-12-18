import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  safeStorage,
  screen,
  Tray,
} from 'electron';
import { existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import started from 'electron-squirrel-startup';
import { createIPCHandler, type IPCHandler } from 'electron-trpc/main';
import { engineRouter } from './engine/router';
import { EngineHost } from './main/engine-host';
import { Credentials } from './main/credentials';
import { FileDrops, desktopServices } from './main/desktop';
import {
  allowedSender,
  protectSession,
  registerSchemes,
} from './main/security';
import { StudyDocuments } from './widget/document';
import { StudyInspector } from './main/study-inspector';

registerSchemes();
app.setName('Savtill');
const development = !!MAIN_WINDOW_VITE_DEV_SERVER_URL;
const entry =
  MAIN_WINDOW_VITE_DEV_SERVER_URL ||
  pathToFileURL(
    resolve(__dirname, '../renderer', MAIN_WINDOW_VITE_NAME, 'index.html'),
  ).href;
const documents = new StudyDocuments();
const drops = new FileDrops();
let host: EngineHost | undefined;
let window: BrowserWindow | undefined;
let tray: Tray | undefined;
let ipc: IPCHandler | undefined;
let exiting = false;
let approved = false;
let asking = false;
let icon: string | undefined;

function openWindow() {
  if (exiting || !app.isReady() || !host) return;
  if (window && !window.isDestroyed()) {
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    return;
  }
  const work = screen.getPrimaryDisplay().workAreaSize;
  const height = Math.min(960, work.height);
  const mac = process.platform === 'darwin';

  const barHeight = (h: number) => (h <= 570 ? 47 : 52);
  let bar = barHeight(height);
  const win = new BrowserWindow({
    title: 'Savtill',
    icon,
    show: false,
    backgroundColor: '#232323',
    ...(mac
      ? {
          titleBarStyle: 'hiddenInset',
          trafficLightPosition: { x: 19, y: 18 },
        }
      : {
          titleBarStyle: 'hidden',
          titleBarOverlay: {
            color: '#01000000',
            symbolColor: '#cacacc',
            height: bar,
          },
        }),
    width: Math.min(832, work.width),
    height,
    minWidth: Math.min(360, work.width),
    minHeight: Math.min(460, work.height),
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      webviewTag: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: false,
    },
  });
  window = win;
  if (!mac) {
    win.on('resize', () => {
      const next = barHeight(win.getContentSize()[1]);
      if (next === bar) return;
      bar = next;
      win.setTitleBarOverlay({ height: bar });
    });
  }
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.on('will-attach-webview', (event) => event.preventDefault());
  win.webContents.on('will-redirect', (event) => event.preventDefault());
  win.webContents.on('before-input-event', (event, input) => {
    if (
      input.type === 'keyDown' &&
      !input.isAutoRepeat &&
      !input.alt &&
      !input.shift &&
      input.code === 'KeyW' &&
      (process.platform === 'darwin' ? input.meta : input.control)
    ) {
      event.preventDefault();
      win.close();
    }
  });
  win.webContents.on('page-title-updated', (event) => event.preventDefault());
  win.webContents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) drops.clear();
  });
  win.once('ready-to-show', () => {
    if (!exiting) win.show();
  });
  win.on('close', (event) => {
    if (exiting) return;
    event.preventDefault();
    void requestClose(false);
  });
  win.on('closed', () => {
    if (window === win) window = undefined;
    drops.clear();
    documents.clear();
  });
  void win.loadURL(entry).catch(() => {
    if (exiting || win.isDestroyed()) return;
    dialog.showErrorBox(
      'Savtill',
      'The app window could not load. Reopen Savtill to try again.',
    );
    void shutdown();
  });
}

function background() {
  window?.hide();
  if (process.platform === 'darwin' || tray || !icon) return;
  const image = nativeImage.createFromPath(icon);
  if (image.isEmpty()) return;
  tray = new Tray(image.resize({ width: 24, height: 24 }));
  tray.setToolTip('Savtill');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open Savtill', click: openWindow },
      { label: 'Quit', click: () => void requestClose(true) },
    ]),
  );
  tray.on('click', openWindow);
}

async function requestClose(quit: boolean) {
  if (asking || exiting) return;
  asking = true;
  try {
    const win = window;
    const busy = await host?.call('busy').catch(() => false);
    if (exiting) return;
    if (busy) {
      const options = {
        title: 'Savtill',
        type: 'question' as const,
        message: 'Research or a download is still running.',
        detail:
          'Keep Savtill running in the background, or stop now and keep the saved work.',
        buttons: ['Keep running', 'Stop and quit', 'Cancel'],
        defaultId: 0,
        cancelId: 2,
        noLink: true,
      };
      const choice =
        win && !win.isDestroyed() && win.isVisible()
          ? await dialog.showMessageBox(win, options)
          : await dialog.showMessageBox(options);
      if (choice.response === 0) {
        background();
        return;
      }
      if (choice.response !== 1) {
        if (!window || window.isDestroyed()) openWindow();
        return;
      }
    } else if (!quit && process.platform === 'darwin') {
      win?.destroy();
      return;
    }
    await shutdown();
  } finally {
    asking = false;
  }
}

async function shutdown() {
  if (exiting) return;
  exiting = true;
  ipc?.[Symbol.dispose]();
  ipc = undefined;
  ipcMain.removeHandler('savtill:files-dropped');
  tray?.destroy();
  window?.hide();
  try {
    await host?.shutdown();
  } finally {
    approved = true;
    app.quit();
  }
}
async function boot() {
  const state = app.getPath('userData');
  const resources = app.isPackaged ? process.resourcesPath : app.getAppPath();
  const supplied = join(
    resources,
    app.isPackaged ? '' : 'resources',
    'icon.png',
  );
  if (existsSync(supplied)) icon = supplied;
  const library = join(state, 'library');
  const firstLaunch = !existsSync(join(library, 'library.sqlite'));
  const keys = new Credentials(join(state, 'credentials'), safeStorage);
  const engine = new EngineHost(
    {
      root: library,
      migrationsFolder: join(resources, 'drizzle'),
      overrides: {
        youtube: process.env.SAVTILL_YT_DLP,
        runtime: process.env.SAVTILL_JS_RUNTIME,
        ffmpeg: process.env.SAVTILL_FFMPEG,
        ffprobe: process.env.SAVTILL_FFPROBE,
        stt: process.env.SAVTILL_STT_RUNTIME,
        model: process.env.SAVTILL_STT_MODEL,
      },
      ...(app.commandLine.hasSwitch('record') && {
        record: {
          level:
            app.commandLine.getSwitchValue('record') === 'full'
              ? 'full'
              : 'view',
          dir: app.getPath('downloads'),
        },
      }),
    },
    () => keys.get(),
    new StudyInspector(),
  );
  host = engine;
  protectSession(engine, documents, entry, development);
  const desktop = desktopServices(
    engine,
    keys,
    documents,
    drops,
    firstLaunch,
    () => {
      if (!window || window.isDestroyed()) throw new Error('WINDOW_REQUIRED');
      return window;
    },
  );
  ipc = createIPCHandler({
    router: engineRouter,
    preload: false,
    allow: (event) =>
      allowedSender(event, window?.webContents, entry) && !exiting,
    createContext: () => ({ engine: engine.backend, desktop }),
  });
  ipcMain.handle('savtill:files-dropped', (event, paths: unknown) => {
    if (!allowedSender(event, window?.webContents, entry) || exiting) return;
    return drops.register(paths, event.sender.id);
  });
  openWindow();
  try {
    await engine.start();
  } catch {
    if (!exiting && !engine.available())
      dialog.showErrorBox(
        'Savtill',
        'The research library could not be opened. Check storage space and app compatibility, then reopen Savtill.',
      );
  }
}
if (started || !app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', openWindow);
  app.on('activate', openWindow);
  app.on('window-all-closed', () => {
    if (!exiting && process.platform !== 'darwin') void requestClose(false);
  });
  app.on('before-quit', (event) => {
    if (approved) return;
    event.preventDefault();
    if (!exiting) void requestClose(true);
  });
  app
    .whenReady()
    .then(boot)
    .catch(() => {
      dialog.showErrorBox(
        'Savtill',
        'Savtill could not start. Check your local installation.',
      );
      void shutdown();
    });
}
