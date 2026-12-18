import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import type { IncomingMessage } from 'node:http';
import { isIP } from 'node:net';
import { setTimeout as wait } from 'node:timers/promises';
import ipaddr from 'ipaddr.js';
import { Problem } from '../runs/state';

export const agent = 'Savtill/1.0 (desktop research reader)';
export function publicAddress(address: string) {
  try {
    const ip = ipaddr.parse(address);
    return ip.range() === 'unicast';
  } catch {
    return false;
  }
}
export function publicURL(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Problem('INVALID_REQUEST', 'The source address is invalid.');
  }
  const host = url.hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '');
  if (
    raw.length > 4096 ||
    url.protocol !== 'https:' ||
    url.port ||
    url.username ||
    url.password ||
    !host ||
    host === 'localhost' ||
    /\.(?:localhost|local|internal|home|lan|test|invalid|onion)$/i.test(host) ||
    (isIP(host) ? !publicAddress(host) : !host.includes('.'))
  )
    throw new Problem('FORBIDDEN', 'Only public HTTPS sources can be used.', {
      retryable: false,
    });
  return url;
}

export async function resolvePublic(url: URL) {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const records = await lookup(host, { all: true });
  if (!records.length || records.some((r) => !publicAddress(r.address)))
    throw new Problem(
      'FORBIDDEN',
      'This address is outside the public network.',
      { retryable: false },
    );
  return records.find((r) => r.family === 4) ?? records[0];
}

export type Download = {
  url: string;
  status: number;
  mime: string;
  bytes: Buffer;
};
export interface WebReader {
  fetch(url: string, signal: AbortSignal, limit?: number): Promise<Download>;
}

export class HttpError extends Problem {
  readonly status: number;
  constructor(status: number) {
    super(
      'SOURCE_UNAVAILABLE',
      status === 401 || status === 403
        ? 'This source does not allow access.'
        : status === 429
          ? 'This host is rate limiting requests.'
          : 'The source could not be read.',
    );
    this.status = status;
  }
}

export async function streamURL(
  raw: string,
  signal: AbortSignal,
  options: {
    range?: number;
    allowedHosts?: ReadonlySet<string>;
    userAgent?: string;
    onRequest?: (url: URL) => Promise<void>;
  } = {},
): Promise<{ response: IncomingMessage; url: URL }> {
  let url = publicURL(raw);
  for (let redirect = 0; redirect <= 5; redirect++) {
    signal.throwIfAborted();
    if (options.allowedHosts && !options.allowedHosts.has(url.hostname))
      throw new HttpError(403);
    await options.onRequest?.(url);
    const record = await resolvePublic(url);
    signal.throwIfAborted();
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      const req = request(
        url,
        {
          signal,
          agent: false,
          family: record.family,
          lookup: (_host, _options, callback) =>
            callback(null, record.address, record.family),
          headers: {
            'User-Agent': options.userAgent ?? agent,
            Accept: '*/*',
            'Accept-Encoding': 'identity',
            ...(options.range ? { Range: 'bytes=' + options.range + '-' } : {}),
          },
        },
        resolve,
      );
      req.once('error', reject);
      req.setTimeout(30_000, () => req.destroy(new HttpError(408)));
      req.end();
    });
    const status = response.statusCode ?? 0;
    if (
      [301, 302, 303, 307, 308].includes(status) &&
      response.headers.location
    ) {
      response.destroy();
      url = publicURL(new URL(response.headers.location, url).href);
      continue;
    }
    if (status !== 200 && status !== 206) {
      response.destroy();
      throw new HttpError(status);
    }
    return { response, url };
  }
  throw new HttpError(310);
}

export class ConnectionQueue {
  private tail = Promise.resolve();
  private next = 0;
  async reserve(signal: AbortSignal, delayMs: number) {
    signal.throwIfAborted();
    const previous = this.tail;
    const turn = Promise.withResolvers<void>();
    this.tail = previous.then(() => turn.promise);
    const cancelled = Promise.withResolvers<never>();
    const abort = () => cancelled.reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    try {
      await Promise.race([previous, cancelled.promise]);
      const delay = this.next - performance.now();
      if (delay > 0) await wait(Math.ceil(delay), undefined, { signal });
      signal.throwIfAborted();
      this.next = performance.now() + delayMs;
      return () => turn.resolve();
    } catch (error) {
      turn.resolve();
      throw error;
    } finally {
      signal.removeEventListener('abort', abort);
    }
  }
}
const cacheBytes = 32 * 1024 * 1024;
const arxivHost = (host: string) =>
  host === 'arxiv.org' || host.endsWith('.arxiv.org');
// https://info.arxiv.org/help/api/tou.html
export function connectionPolicy(url: URL) {
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (arxivHost(host)) {
    if (host === 'export.arxiv.org' && url.pathname.startsWith('/api/'))
      return { host: 'arxiv-metadata', interval: 3000 };
    return { host: 'arxiv-publications', interval: 15000 };
  }
  return { host, interval: 200 };
}

export class RemoteReader implements WebReader {
  private readonly queues = new Map<string, ConnectionQueue>();
  private readonly denied = new Set<string>();
  private readonly cache = new Map<
    string,
    { expires: number; data: Download }
  >();
  private bytes = 0;
  private remember(url: URL, data: Download, cacheControl: string) {
    const actual = new URL(data.url);
    if (
      !arxivHost(url.hostname) ||
      !arxivHost(actual.hostname) ||
      url.search ||
      actual.search ||
      !/^\/(?:html|pdf)\/[\w./-]+v\d+(?:\.pdf)?$/.test(url.pathname) ||
      /private|no-store|no-cache|(?:^|,)\s*max-age=0\b/i.test(cacheControl) ||
      data.bytes.length > cacheBytes
    )
      return;
    const previous = this.cache.get(url.href);
    if (previous) this.bytes -= previous.data.bytes.length;
    this.cache.delete(url.href);
    this.bytes += data.bytes.length;
    this.cache.set(url.href, { data, expires: Date.now() + 30 * 60 * 1000 });
    for (const [key, entry] of this.cache) {
      if (this.bytes <= cacheBytes && entry.expires > Date.now()) break;
      this.cache.delete(key);
      this.bytes -= entry.data.bytes.length;
    }
  }
  async fetch(
    raw: string,
    signal: AbortSignal,
    limit = 8 * 1024 * 1024,
  ): Promise<Download> {
    const url = publicURL(raw);
    signal.throwIfAborted();
    const previous = this.cache.get(url.href);
    if (previous && previous.expires > Date.now()) {
      if (previous.data.bytes.length > limit) throw new HttpError(413);
      return previous.data;
    }
    const timeout = new AbortController();
    const combined = AbortSignal.any([signal, timeout.signal]);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let release: (() => void) | undefined;
    let current = url;
    const unlock = () => {
      clearTimeout(timer);
      release?.();
      release = undefined;
    };
    try {
      const { response, url: actual } = await streamURL(raw, combined, {
        onRequest: async (hop) => {
          unlock();
          current = hop;
          if (this.denied.has(hop.href)) throw new HttpError(403);
          const { host, interval } = connectionPolicy(hop);
          const queue = this.queues.get(host) ?? new ConnectionQueue();
          this.queues.set(host, queue);
          release = await queue.reserve(combined, interval);
          timer = setTimeout(() => timeout.abort(), 40000);
        },
      });
      const max = Number(response.headers['content-length'] ?? 0);
      const mime = (response.headers['content-type'] ?? '')
        .toLowerCase()
        .split(';')[0]
        .trim();
      if (max > limit || response.statusCode !== 200) {
        response.destroy();
        throw new HttpError(max > limit ? 413 : (response.statusCode ?? 0));
      }
      const parts: Buffer[] = [];
      let total = 0;
      for await (const bytes of response) {
        total += bytes.length;
        if (total > limit) {
          response.destroy();
          throw new HttpError(413);
        }
        parts.push(bytes);
      }
      if (!total || !response.complete) throw new HttpError(408);
      const data = {
        url: actual.href,
        status: response.statusCode,
        mime,
        bytes: Buffer.concat(parts, total),
      };
      this.remember(url, data, response.headers['cache-control'] ?? '');
      return data;
    } catch (error) {
      signal.throwIfAborted();
      if (
        error instanceof HttpError &&
        [401, 403, 451].includes(error.status)
      ) {
        this.denied.add(url.href);
        this.denied.add(current.href);
      }
      if (timeout.signal.aborted) throw new HttpError(408);
      if (error instanceof Problem) throw error;
      throw new HttpError(503);
    } finally {
      unlock();
    }
  }
}
