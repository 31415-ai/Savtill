import { createHash, randomBytes } from 'node:crypto';
import { compileStudy, type StudyScene } from './spec';
import { studyCss, studyDocument, studyScript } from './frame';

const hash = (value: string) =>
  "'sha256-" + createHash('sha256').update(value).digest('base64') + "'";
export const widgetPolicy = [
  "default-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'",
  "connect-src 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
  "media-src 'none'",
  "img-src 'none'",
  "font-src 'none'",
  "script-src-attr 'none'",
  'script-src ' + hash(studyScript),
  'style-src ' + hash(studyCss),
  'sandbox allow-scripts',
].join('; ');
export const frameUrl = (token: string) => 'savtill-widget://study/' + token;
type Entry = { expiresAt: number; scene: StudyScene };
export class StudyDocuments {
  private readonly documents = new Map<string, Entry>();
  issue(input: unknown) {
    const scene = compileStudy(input);
    const frameToken = randomBytes(32).toString('hex');
    const expiresAt = Date.now() + 15 * 60_000;
    for (const [key, item] of this.documents) {
      if (item.expiresAt <= Date.now() || this.documents.size >= 256)
        this.documents.delete(key);
    }
    this.documents.set(frameToken, { scene, expiresAt });
    return { frameToken, expiresAt };
  }
  clear() {
    this.documents.clear();
  }
  serve(request: Request): Response {
    const token = request.url.match(
      /^savtill-widget:\/\/study\/([0-9a-f]{64})$/,
    )?.[1];
    const entry =
      token && request.method === 'GET' ? this.documents.get(token) : undefined;
    if (!entry || entry.expiresAt <= Date.now())
      return new Response(null, { status: 404 });
    return new Response(studyDocument(entry.scene), {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': widgetPolicy,
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
        'Permissions-Policy':
          'geolocation=(), microphone=(), camera=(), clipboard-read=(), clipboard-write=(), fullscreen=()',
      },
    });
  }
}
