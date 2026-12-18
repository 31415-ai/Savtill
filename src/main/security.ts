import { fileURLToPath } from 'node:url';
import { dirname, relative, isAbsolute } from 'node:path';
import {
  protocol,
  session,
  type WebContents,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
} from 'electron';
import type { EngineHost } from './engine-host';
import type { StudyDocuments } from '../widget/document';

export function registerSchemes() {
  protocol.registerSchemesAsPrivileged(
    ['savtill-widget', 'savtill-asset'].map((scheme) => ({
      scheme,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: false,
        bypassCSP: false,
        allowServiceWorkers: false,
      },
    })),
  );
}

export function matchEntry(url: string, entry: string) {
  try {
    const current = new URL(url),
      expected = new URL(entry);
    return (
      current.protocol === expected.protocol &&
      current.origin === expected.origin &&
      current.host === expected.host &&
      !current.username &&
      !current.password &&
      (current.pathname === expected.pathname ||
        (expected.protocol !== 'file:' &&
          expected.pathname === '/' &&
          current.pathname === '/index.html'))
    );
  } catch {
    return false;
  }
}
export function allowedSender(
  event: IpcMainEvent | IpcMainInvokeEvent,
  web: WebContents | undefined,
  entry: string,
) {
  if (!web || web.isDestroyed() || event.sender !== web) return false;
  const frame = event.senderFrame;
  return !!frame && frame === web.mainFrame && matchEntry(frame.url, entry);
}
function csp(development: boolean, entry: string) {
  const origin = development ? new URL(entry).origin : '';
  return [
    "default-src 'none'",
    "base-uri 'none'",
    "object-src 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
    'frame-src savtill-widget:',
    "img-src 'self' data: blob: savtill-asset:",
    "font-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    "script-src 'self' 'wasm-unsafe-eval'" +
      (development ? " 'unsafe-inline'" : ''),
    "worker-src 'self' blob:",
    "connect-src 'self'" +
      (development ? ' ' + origin.replace(/^http/, 'ws') : ''),
  ].join('; ');
}

export function protectSession(
  host: EngineHost,
  frames: StudyDocuments,
  entry: string,
  development: boolean,
) {
  const current = session.defaultSession;
  current.setPermissionRequestHandler((_web, _permission, reply) =>
    reply(false),
  );
  current.setPermissionCheckHandler(() => false);
  current.on('will-download', (event) => event.preventDefault());
  current.protocol.handle('savtill-widget', (req) => frames.serve(req));
  current.protocol.handle('savtill-asset', async (req) => {
    const match = /^savtill-asset:\/\/media\/([a-f0-9]{64})$/.exec(req.url);
    if (match && req.method === 'GET') {
      try {
        const bytes = await host.call('image', match[1]);
        return new Response(Uint8Array.from(bytes), {
          headers: {
            'Content-Type': 'image/jpeg',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
            'Cross-Origin-Resource-Policy': 'cross-origin',
            'Content-Security-Policy': "default-src 'none'",
          },
        });
      } catch {}
    }
    return new Response(null, { status: 404 });
  });
  const location = new URL(entry);
  const directory = development ? '' : dirname(fileURLToPath(location));
  const policy = csp(development, entry);
  current.webRequest.onHeadersReceived((request, callback) => {
    if (request.resourceType === 'mainFrame' && matchEntry(request.url, entry))
      callback({
        responseHeaders: {
          ...request.responseHeaders,
          'Content-Security-Policy': [policy],
          'Referrer-Policy': ['no-referrer'],
        },
      });
    else callback({});
  });
  current.webRequest.onBeforeRequest((request, callback) => {
    let allow = false;
    try {
      const target = new URL(request.url);
      if (request.resourceType === 'mainFrame')
        allow = matchEntry(request.url, entry);
      else if (target.protocol === 'savtill-widget:')
        allow =
          request.resourceType === 'subFrame' && target.hostname === 'study';
      else if (target.protocol === 'savtill-asset:')
        allow = request.resourceType === 'image' && target.hostname === 'media';
      else if (target.protocol === 'data:' || target.protocol === 'blob:')
        allow = ['image', 'font', 'other', 'script'].includes(
          request.resourceType,
        );
      else if (development)
        allow =
          target.origin === location.origin ||
          target.origin === location.origin.replace(/^http/, 'ws');
      else if (target.protocol === 'file:') {
        const path = relative(directory, fileURLToPath(target));
        allow = !path.startsWith('..') && !isAbsolute(path);
      }
    } catch {}
    callback({ cancel: !allow });
  });
}
