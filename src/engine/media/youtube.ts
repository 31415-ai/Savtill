import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { load } from 'cheerio/slim';
import type { WebReader } from '../providers/network';
import { oneLine } from '../artifacts/documents';
import { Problem, type Candidate } from '../runs/state';
import { fromReference } from '../research/references';
import { parseCaptions, publicExcerpts, type Cue } from './captions';
import { runTool, type Executables } from './process';
import { jsType } from './probe';
import type { MediaTools } from './manager';
import type { DecodeOptions } from './decode';

function videoURL(source: Candidate) {
  const id = source.videoId;
  if (!id || !/^[\w-]{11}$/.test(id))
    throw new Problem(
      'SOURCE_UNAVAILABLE',
      'Provide a valid YouTube video link.',
    );
  return 'https://www.youtube.com/watch?v=' + id;
}
function options(paths: Executables) {
  return [
    '--ignore-config',
    '--no-plugin-dirs',
    '--no-cache-dir',
    '--no-progress',
    '--no-warnings',
    '--no-remote-components',
    '--no-js-runtimes',
    '--js-runtimes',
    jsType(paths.runtime) + ':' + paths.runtime,
    '--ffmpeg-location',
    dirname(paths.ffmpeg),
    '--no-playlist',
    '--socket-timeout',
    '15',
    '--retries',
    '1',
    '--extractor-retries',
    '1',
  ];
}
type Data = {
  id?: string;
  title?: string;
  duration?: number;
  description?: string;
  upload_date?: string;
  language?: string;
  is_live?: boolean;
  availability?: string;
  subtitles?: Record<string, unknown>;
  automatic_captions?: Record<string, unknown>;
};
function eligible(d: Data) {
  return (
    d.id &&
    /^[\w-]{11}$/.test(d.id) &&
    d.title?.trim() &&
    !d.is_live &&
    (!d.availability || ['public', 'unlisted'].includes(d.availability))
  );
}
function apply(candidate: Candidate, info: Data) {
  if (!eligible(info) || candidate.videoId !== info.id)
    throw new Problem(
      'SOURCE_UNAVAILABLE',
      'This video could not be accessed as a public recording.',
    );
  candidate.public.title = oneLine(info.title!).slice(0, 500);
  if (info.description)
    candidate.abstract = oneLine(info.description).slice(0, 3500);
  if (info.duration && Number.isFinite(info.duration))
    candidate.duration = info.duration;
  if (info.upload_date && /^\d{8}$/.test(info.upload_date)) {
    candidate.date = info.upload_date.replace(
      /^(\d{4})(\d{2})(\d{2})$/,
      '$1-$2-$3',
    );
    candidate.public.year = Number(candidate.date.slice(0, 4));
  }
}
async function temporary<T>(fn: (cwd: string) => Promise<T>) {
  const cwd = await mkdtemp(join(tmpdir(), 'savtill-video-'));
  try {
    return await fn(cwd);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}
function languages(
  tracks: Record<string, unknown> | undefined,
  lang: string | undefined,
  auto: boolean,
) {
  const keys = Object.keys(tracks ?? {}).filter(
    (k) => /^[a-z]{2,3}(?:-[\w]+){0,3}$/i.test(k) && k !== 'live_chat',
  );
  const wanted = [
    ...(lang ? [lang + '-orig', lang] : []),
    ...keys.filter((k) => k.endsWith('-orig')),
    'en',
    'ko',
  ];
  if (!auto) wanted.push(...keys);
  return [...new Set(wanted.filter((k) => keys.includes(k)))].slice(0, 2);
}
export class YouTube {
  private readonly tools: MediaTools;
  private readonly reader: WebReader;
  private readonly previews = new Map<
    string,
    {
      videoId: string;
      expires: number;
      captions: { origin: string; cues: Cue[] };
    }
  >();
  constructor(tools: MediaTools, reader: WebReader) {
    this.tools = tools;
    this.reader = reader;
  }
  private async metadata(
    source: Candidate,
    paths: Executables,
    opt: DecodeOptions,
  ) {
    const { stdout } = await runTool(
      paths.youtube,
      [
        ...options(paths),
        '--dump-single-json',
        '--skip-download',
        '--',
        videoURL(source),
      ],
      {
        ...opt,
        extractorVersion: paths.extractorVersion,
        limit: 24 * 1024 * 1024,
      },
    );
    const info = JSON.parse(stdout.toString('utf8')) as Data;
    apply(source, info);
    return info;
  }
  async describe(
    source: Candidate,
    signal: AbortSignal,
    preview = false,
  ): Promise<string | undefined> {
    const url = videoURL(source);
    if (this.tools.status().capabilities.youtube.ready) {
      try {
        const paths = this.tools.resolve('youtube');
        return await temporary(async (cwd) => {
          const info = await this.metadata(source, paths, { signal, cwd });
          if (!preview || info.availability !== 'public' || !info.id) return;
          const cached = this.previews.get(source.public.sourceId);
          if (
            cached &&
            cached.videoId === info.id &&
            cached.expires > Date.now()
          )
            return publicExcerpts(cached.captions.cues);
          try {
            const captions = await this.readTracks(
              source,
              paths,
              {
                cwd,
                signal: AbortSignal.any([signal, AbortSignal.timeout(25_000)]),
              },
              info,
            );
            if (!captions) return;
            const excerpt = publicExcerpts(captions.cues);
            if (
              captions.cues.length < 40_000 &&
              captions.cues.reduce((n, c) => n + c.text.length, 0) < 2_000_000
            ) {
              for (const [key, entry] of this.previews)
                if (entry.expires <= Date.now() || this.previews.size >= 4)
                  this.previews.delete(key);
              this.previews.set(source.public.sourceId, {
                videoId: info.id,
                expires: Date.now() + 900_000,
                captions,
              });
            }
            return excerpt;
          } catch {
            signal.throwIfAborted();
            return;
          }
        });
      } catch {
        signal.throwIfAborted();
      }
    }

    try {
      const res = await this.reader.fetch(
        'https://www.youtube.com/oembed?url=' +
          encodeURIComponent(url) +
          '&format=json',
        signal,
        128 * 1024,
      );
      const row = JSON.parse(res.bytes.toString()) as {
        title?: string;
        author_name?: string;
      };
      apply(source, {
        id: source.videoId,
        title: row.title,
        description: row.author_name,
      });
      return;
    } catch {
      signal.throwIfAborted();
    }
    const page = load(
      (await this.reader.fetch(url, signal, 6 * 1024 * 1024)).bytes.toString(),
    );
    apply(source, {
      id: source.videoId,
      title: page('meta[property="og:title"]').attr('content'),
      description: page('meta[property="og:description"]').attr('content'),
    });
  }
  async search(query: string, signal: AbortSignal) {
    const q = oneLine(query).slice(0, 300);
    if (
      !q ||
      /https?:|file:|@|[/\\]|(?:api[_-]?key|authorization|bearer)\b/i.test(q)
    )
      return [];
    const paths = this.tools.resolve('youtube');
    const { stdout } = await temporary((cwd) =>
      runTool(
        paths.youtube,
        [
          ...options(paths),
          '--flat-playlist',
          '--skip-download',
          '--dump-json',
          '--playlist-end',
          '12',
          '--',
          'ytsearch12:' + q,
        ],
        {
          cwd,
          signal,
          extractorVersion: paths.extractorVersion,
          limit: 4 * 1024 * 1024,
        },
      ),
    );
    const values: Candidate[] = [];
    for (const line of stdout.toString().split(/\r?\n/)) {
      if (!line.trim()) continue;
      const data = JSON.parse(line) as Data;
      if (!eligible(data)) continue;
      const candidate = fromReference(
        'https://www.youtube.com/watch?v=' + data.id,
        { via: ['YouTube'] },
      );
      if (candidate) {
        apply(candidate, data);
        values.push(candidate);
      }
    }
    return values;
  }
  async captions(source: Candidate, paths: Executables, opt: DecodeOptions) {
    const preview = this.previews.get(source.public.sourceId);
    this.previews.delete(source.public.sourceId);
    if (
      preview &&
      preview.videoId === source.videoId &&
      preview.expires > Date.now()
    )
      return preview.captions;
    const info = await this.metadata(source, paths, opt);
    return this.readTracks(source, paths, opt, info);
  }
  private async readTracks(
    source: Candidate,
    paths: Executables,
    opt: DecodeOptions,
    info: Data,
  ) {
    if (info.duration && info.duration > 28800)
      throw new Problem(
        'BUDGET_EXCEEDED',
        'Provide a video clip up to eight hours long.',
      );
    for (const auto of [false, true]) {
      const tracks = auto ? info.automatic_captions : info.subtitles;
      for (const language of languages(tracks, info.language, auto)) {
        const filename = auto ? 'automatic' : 'official';
        try {
          await runTool(
            paths.youtube,
            [
              ...options(paths),
              '--skip-download',
              auto ? '--write-auto-subs' : '--write-subs',
              '--sub-langs',
              language,
              '--sub-format',
              'json3/vtt',
              '--output',
              filename + '.%(ext)s',
              '--',
              videoURL(source),
            ],
            { ...opt, extractorVersion: paths.extractorVersion },
          );
          const files = await readdir(opt.cwd);
          const track = files.find(
            (f) =>
              f.startsWith(filename + '.' + language + '.') &&
              /\.(?:json3|vtt)$/.test(f),
          );
          if (!track) continue;
          const path = join(opt.cwd, track);
          if ((await stat(path)).size > 24 * 1024 * 1024) continue;
          const cues = parseCaptions(await readFile(path, 'utf8'));
          if (cues.length)
            return {
              cues,
              origin:
                (auto ? 'automatic' : 'official') +
                ' captions (' +
                language +
                ')',
            };
        } catch (error) {
          opt.signal.throwIfAborted();
          if (
            error instanceof Problem &&
            ['TOOL_OUTDATED', 'DISK_FULL'].includes(error.issue.code)
          )
            throw error;
        }
      }
    }
    return;
  }
  async download(source: Candidate, paths: Executables, opt: DecodeOptions) {
    await runTool(
      paths.youtube,
      [
        ...options(paths),
        '--match-filters',
        '!is_live & duration<=?28800',
        '--max-filesize',
        '2G',
        '--output',
        'media.%(ext)s',
        '--format',
        'best[height<=720]/bestvideo[height<=720]+bestaudio/best[height<=1080]/bestaudio',
        '--',
        videoURL(source),
      ],
      {
        ...opt,
        extractorVersion: paths.extractorVersion,
        timeout: 25 * 60 * 1000,
        limit: 1024 * 1024,
      },
    );
    const name = (await readdir(opt.cwd)).find((n) =>
      /^media\.(mp4|webm|mkv|m4a|ogg|opus|mov|aac)$/i.test(n),
    );
    if (!name)
      throw new Problem(
        'SOURCE_UNAVAILABLE',
        'This recording could not be downloaded. Attach a local copy or a caption track.',
      );
    return join(opt.cwd, name);
  }
}
