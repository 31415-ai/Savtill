import type { ResearchProgram, RunContext } from '../runs/context';
import type { MediaService } from '../runs/engine';
import { found } from '../runs/state';
import { Papers } from '../providers/papers';
import { Model } from '../providers/model';
import type { Provider } from '../providers/subq';
import type { WebReader } from '../providers/network';
import type { MediaReader } from './media-reader';
import { Discovery } from './discovery';
import { Acquisition } from './acquire';
import { Writer, sourceBudget, type Publication } from './writer';
import { route } from './routing';
import { Corpus } from './corpus';
import { audit } from './audit';
import { generate, studies, type Decision, type InspectStudy } from './studies';

export interface ResearchDependencies {
  provider: Provider;
  media: MediaReader;
  reader: WebReader;
  tools: MediaService;
  inspect: InspectStudy;
}

export class Research implements ResearchProgram {
  private readonly model: Model;
  private readonly discovery: Discovery;
  private readonly acquisition: Acquisition;
  private readonly writer: Writer;
  private readonly inspect: InspectStudy;
  private readonly started = new Map<
    string,
    Map<string, Promise<Decision | undefined>>
  >();

  constructor({
    provider,
    media,
    reader,
    tools,
    inspect,
  }: ResearchDependencies) {
    const papers = new Papers(reader);
    this.model = new Model(provider);
    this.discovery = new Discovery({
      model: this.model,
      media,
      papers,
      reader,
    });
    this.acquisition = new Acquisition(papers, media, this.model, () =>
      tools.status(),
    );
    this.inspect = inspect;
    this.writer = new Writer(this.model, (ctx, corpus, widgetId, brief) => {
      const run = this.started.get(ctx.runId) ?? new Map();
      this.started.set(ctx.runId, run);
      run.set(
        widgetId,
        generate(ctx, this.model, this.inspect, corpus, widgetId, brief).catch(
          () => undefined,
        ),
      );
    });
  }

  async execute(ctx: RunContext) {
    while (true) {
      const work = ctx.work();
      switch (work.phase) {
        case 'route':
          await route(ctx, this.model);
          break;
        case 'discover':
          await this.discovery.run(ctx, !!work.request.includeVideo);
          break;
        case 'read':
          await this.acquisition.run(ctx, sourceBudget(ctx));
          break;
        case 'compose':
          await this.writer.run(ctx);
          break;
        case 'post': {
          const publication = ctx.library.json<Publication>(
            ctx.runId,
            found(work.publicationId),
          );
          const corpus = new Corpus(ctx.library, ctx.runId);
          const pending = await Promise.allSettled([
            audit(ctx, this.model, corpus, publication),
            studies(
              ctx,
              this.model,
              this.inspect,
              corpus,
              publication,
              this.started.get(ctx.runId),
            ).finally(() => this.started.delete(ctx.runId)),
          ]);
          for (const task of pending)
            if (task.status === 'rejected') throw task.reason;
          ctx.edit(
            (w) => {
              w.postPending = false;
              w.phase = 'done';
              w.view.secondary = [];
              w.view.issue = null;
            },
            ['sources', 'widgets'],
          );
          return;
        }
        case 'done':
          return;
      }
    }
  }
}
