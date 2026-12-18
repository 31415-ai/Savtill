import {
  initTRPC,
  TRPCError,
  type inferRouterInputs,
  type inferRouterOutputs,
} from '@trpc/server';
import type { EngineBackend } from './backend';
import type { DesktopServices } from './desktop';
import * as inputs from './inputs';

const t = initTRPC
  .context<{ engine: EngineBackend; desktop?: DesktopServices }>()
  .create({
    errorFormatter({ shape }) {
      const message = /^[A-Z0-9_]{1,64}$/.test(shape.message)
        ? shape.message
        : shape.data.code;
      return { ...shape, message, data: { ...shape.data, stack: undefined } };
    },
  });
const p = t.procedure;
const desktop = p.use(({ ctx, next }) => {
  if (!ctx.desktop)
    throw new TRPCError({
      code: 'PRECONDITION_FAILED',
      message: 'DESKTOP_REQUIRED',
    });
  return next({ ctx: { desktop: ctx.desktop } });
});

export const engineRouter = t.router({
  app: { info: desktop.query(({ ctx }) => ctx.desktop.info()) },
  keys: {
    status: desktop.query(({ ctx }) => ctx.desktop.keyStatus()),
    set: desktop
      .input(inputs.key)
      .mutation(({ ctx, input }) => ctx.desktop.setKey(input)),
    clear: desktop.mutation(({ ctx }) => ctx.desktop.clearKey()),
  },
  files: {
    pick: desktop.mutation(({ ctx }) => ctx.desktop.pick()),
    claimDrop: desktop
      .input(inputs.drop)
      .mutation(({ ctx, input }) => ctx.desktop.claimDrop(input.dropId)),
    status: desktop
      .input(inputs.files)
      .query(({ ctx, input }) => ctx.desktop.fileStatus(input.fileIds)),
    release: desktop
      .input(inputs.files)
      .mutation(({ ctx, input }) => ctx.desktop.release(input.fileIds)),
  },
  tools: {
    status: p.query(({ ctx }) => ctx.engine.tools.status()),
    plan: p
      .input(inputs.planRequest)
      .query(({ ctx, input }) => ctx.engine.tools.plan(input)),
    manage: p
      .input(inputs.toolCommand)
      .mutation(({ ctx, input }) => ctx.engine.tools.manage(input)),
    watch: p
      .input(inputs.watchInput)
      .subscription(({ ctx, input, signal }) =>
        ctx.engine.tools.watch(input.afterSeq, signal),
      ),
  },
  sessions: {
    watch: desktop.subscription(({ ctx, signal }) =>
      ctx.desktop.watchSessions(signal),
    ),
    rename: desktop
      .input(inputs.rename)
      .mutation(({ ctx, input }) => ctx.desktop.rename(input)),
    remove: desktop
      .input(inputs.remove)
      .mutation(({ ctx, input }) => ctx.desktop.remove(input)),
    list: p
      .input(inputs.sessionsQuery)
      .query(({ ctx, input }) => ctx.engine.list(input)),
    open: p
      .input(inputs.sessionRef)
      .query(({ ctx, input }) => ctx.engine.open(input.sessionId)),
  },
  runs: {
    refineSearch: desktop
      .input(inputs.refine)
      .mutation(({ ctx, input }) => ctx.desktop.refine(input)),
    regenerate: desktop
      .input(inputs.change)
      .mutation(({ ctx, input }) => ctx.desktop.regenerate(input)),
    usage: desktop
      .input(inputs.runRef)
      .query(({ ctx, input }) => ctx.desktop.usage(input.runId)),
    create: p
      .input(inputs.start)
      .mutation(({ ctx, input }) => ctx.engine.create(input)),
    snapshot: p
      .input(inputs.runRef)
      .query(({ ctx, input }) => ctx.engine.snapshot(input.runId)),
    watch: p
      .input(inputs.runWatch)
      .subscription(({ ctx, input, signal }) =>
        ctx.engine.watch(input.runId, input.afterSeq, signal),
      ),
    sources: p
      .input(inputs.sourceQuery)
      .query(({ ctx, input }) => ctx.engine.sources(input)),
    holdReview: p
      .input(inputs.reviewChange)
      .mutation(({ ctx, input }) => ctx.engine.review('hold', input)),
    resumeReview: p
      .input(inputs.reviewChange)
      .mutation(({ ctx, input }) => ctx.engine.review('resume', input)),
    updateSelection: p
      .input(inputs.editSelection)
      .mutation(({ ctx, input }) => ctx.engine.select(input)),
    confirm: p
      .input(inputs.confirm)
      .mutation(({ ctx, input }) => ctx.engine.confirm(input)),
    pause: p
      .input(inputs.change)
      .mutation(({ ctx, input }) => ctx.engine.control('pause', input)),
    resume: p
      .input(inputs.change)
      .mutation(({ ctx, input }) => ctx.engine.control('resume', input)),
    cancel: p
      .input(inputs.change)
      .mutation(({ ctx, input }) => ctx.engine.control('cancel', input)),
  },
  tasks: {
    retry: desktop
      .input(inputs.retry)
      .mutation(({ ctx, input }) => ctx.desktop.retry(input)),
    resolve: desktop
      .input(inputs.resolveTask)
      .mutation(({ ctx, input }) => ctx.desktop.resolveTask(input)),
  },
  links: {
    openSource: desktop
      .input(inputs.openSource)
      .mutation(({ ctx, input }) => ctx.desktop.openSource(input)),
  },
  articles: {
    widget: desktop
      .input(inputs.widget)
      .query(({ ctx, input }) => ctx.desktop.widget(input)),
    export: desktop
      .input(inputs.exportArticle)
      .mutation(({ ctx, input }) => ctx.desktop.exportArticle(input)),
    read: p
      .input(inputs.partRef)
      .query(({ ctx, input }) => ctx.engine.read(input)),
    evidence: p
      .input(inputs.citationRef)
      .query(({ ctx, input }) => ctx.engine.evidence(input)),
    exportPage: p
      .input(inputs.articleRef)
      .query(({ ctx, input }) => ctx.engine.exportPage(input)),
    saveHtml: desktop
      .input(inputs.saveHtml)
      .mutation(({ ctx, input }) => ctx.desktop.saveHtml(input)),
    savePosition: p
      .input(inputs.position)
      .mutation(({ ctx, input }) => ctx.engine.savePosition(input)),
  },
});
export type EngineRouter = typeof engineRouter;
export type EngineInputs = inferRouterInputs<EngineRouter>;
export type EngineOutputs = inferRouterOutputs<EngineRouter>;
