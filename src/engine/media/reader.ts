import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { WebReader } from '../providers/network';
import type { MediaReader } from '../research/media-reader';
import type { Fragment } from '../artifacts/documents';
import { type Candidate, Problem } from '../runs/state';
import type { RunContext } from '../runs/context';
import { associated, parseCaptions, transcript, type Cue } from './captions';
import { inspectFile, slides, transcribe, type DecodeOptions } from './decode';
import { checkFile } from './download';
import type { MediaTools } from './manager';
import { YouTube } from './youtube';

async function checkedPath(ctx: RunContext, candidate: Candidate) {
  const id = candidate.fileId!;
  const path = ctx.library.files.attachment(id);
  const row = ctx.attachments.row(id);
  try {
    await checkFile(
      path,
      { sha256: row.digest, bytes: row.details.bytes },
      ctx.signal,
    );
  } catch {
    ctx.signal.throwIfAborted();
    throw new Problem(
      'SOURCE_UNAVAILABLE',
      'The saved file changed or is no longer available. Add a fresh copy.',
    );
  }
  return path;
}
function observe(
  ctx: RunContext,
  source: Candidate,
  operation: 'transcription' | 'slides',
) {
  const { view } = ctx.check();
  const unit =
    operation === 'slides' ? ('frames' as const) : ('seconds' as const);
  const taskId = operation + '-' + source.public.sourceId;
  const from = view.estimate.percent;
  const duration = Math.max(
    6000,
    (source.duration ?? 90) * (operation === 'slides' ? 125 : 350),
  );
  ctx.progress({
    taskId,
    operation,
    stage: 'listening',
    from,
    to: Math.min(35, from + 1),
    duration,
    details: { sourceId: source.public.sourceId, label: source.public.title },
  });
  return (done: number, total: number) => {
    ctx.edit((work) => {
      if (work.view.primary.taskId === taskId)
        work.view.primary.observed = { unit, done, total };
    });
  };
}

export class Media implements MediaReader {
  private readonly tools: MediaTools;
  private readonly youtube: YouTube;
  constructor(tools: MediaTools, reader: WebReader) {
    this.tools = tools;
    this.youtube = new YouTube(tools, reader);
  }
  describe(source: Candidate, signal: AbortSignal, preview = false) {
    return this.youtube.describe(source, signal, preview);
  }
  search(query: string, signal: AbortSignal) {
    return this.youtube.search(query, signal);
  }
  async read(ctx: RunContext, source: Candidate, selected: Candidate[]) {
    const dir = await mkdtemp(
      join(ctx.library.files.dir(ctx.runId, 'tmp'), 'media-'),
    );
    try {
      return await this.extract(ctx, source, selected, {
        cwd: dir,
        signal: ctx.signal,
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  private async extract(
    ctx: RunContext,
    source: Candidate,
    selected: Candidate[],
    opt: DecodeOptions,
  ) {
    const subtitle = associated(source, selected);
    let cues: Cue[] = [],
      origin = '';
    if (subtitle) {
      const path = await checkedPath(ctx, subtitle);
      cues = parseCaptions(await readFile(path, 'utf8'));
      if (!cues.length)
        throw new Problem(
          'SOURCE_UNAVAILABLE',
          'The supplied subtitle file contains no timed captions.',
        );
      origin = 'provided captions';
    }
    let file: string | undefined;
    if (source.fileId) file = await checkedPath(ctx, source);
    else if (source.videoId) {
      const paths = this.tools.resolve('youtube');
      if (!cues.length) {
        const subtitles = await this.youtube.captions(source, paths, opt);
        if (subtitles) ({ cues, origin } = subtitles);
      }
      ctx.check();
      try {
        file = await this.youtube.download(source, paths, opt);
      } catch (error) {
        ctx.signal.throwIfAborted();
        if (
          !cues.length ||
          !(error instanceof Problem) ||
          error.issue.code !== 'SOURCE_UNAVAILABLE'
        )
          throw error;
      }
    }
    let frames: Fragment[] = [];
    if (file) {
      ctx.check();
      const paths = this.tools.resolve('decode');
      const info = await inspectFile(paths, file, opt);
      source.duration = info.duration;
      if (info.audio && !cues.length) {
        const tools = this.tools.resolve('transcribe');
        cues = await transcribe(
          tools,
          file,
          info,
          opt,
          observe(ctx, source, 'transcription'),
        );
        origin = 'local Whisper transcription';
      }
      if (info.video)
        frames = await slides(
          paths,
          file,
          info,
          opt,
          observe(ctx, source, 'slides'),
        );
    }
    const timed = transcript(cues, origin);
    if (!timed.length && !frames.length)
      throw new Problem(
        'SOURCE_UNAVAILABLE',
        'No speech, readable captions, or stable slides were available in this source.',
      );
    const notes = [timed.length ? origin : 'No speech detected'];
    if (source.public.kind === 'video')
      notes.push(
        file
          ? frames.length + ' selected frames'
          : 'Video download unavailable. Captions only.',
      );
    source.public.why = notes.join('. ');
    source.via.push(...notes);
    const time = (f: Fragment) =>
      f.location.kind === 'time' ? f.location.startMs : 0;
    return [...timed, ...frames].sort((a, b) => time(a) - time(b));
  }
}
