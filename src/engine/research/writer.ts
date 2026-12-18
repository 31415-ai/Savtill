import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { RunContext } from '../runs/context';
import type { Work } from '../runs/state';
import { found, Problem } from '../runs/state';
import type { Model } from '../providers/model';
import { inputLimit, requestSize } from '../providers/request-size';
import { DEFAULT_OUTPUT_TOKENS } from '../runs/scheduler';
import type { ArticlePart, ReaderState } from '../types';
import { widgets, sessions, citations } from '../db/schema';
import {
  buildParts,
  cleanTitle,
  draftParagraphs,
  tagsIn,
  validateProof,
  withoutTags,
  type Chapter,
} from './citations';
import {
  frameParagraphs,
  editedSchema,
  illustratedEditSchema,
  editPart,
  frameSchema,
  insightSchema,
  planSchema,
  resolvePlan,
  validatePlan,
  type Plan,
  type VerifiedPart,
  type StudyBrief,
} from './editor';
import { Corpus, corpusText } from './corpus';
import { verifySection } from './recheck';
import { articleTiming } from './timing';
import { labels } from './routing';
import * as prompts from './prompts';

const countFigures = (text: string) =>
  text.match(/!\[[^\]\n]*\]\(frame:/g)?.length ?? 0;
function precedents(ctx: RunContext, w: Work) {
  if (!w.parentRunId) return '';
  const { library } = ctx;
  const parent = library.work(w.parentRunId);
  if (parent.view.sessionId !== w.view.sessionId || !parent.view.reader?.final)
    return '';
  const ref = parent.view.reader;
  const earlier = library.candidates(w.parentRunId, true);
  const labels = new Map(
    earlier.map((s) => [s.public.sourceId, s.public.label]),
  );
  const entries = library.db
    .select()
    .from(citations)
    .where(
      and(
        eq(citations.articleId, ref.articleId),
        eq(citations.revision, ref.revision),
      ),
    )
    .all();
  const refs = new Map(
    entries.map((e) => [
      e.occurrence,
      labels.get(e.sourceId) + ' ' + e.locator,
    ]),
  );
  const body = ctx.articles
    .all(ref)
    .flatMap((p) =>
      p.blocks.map((b) =>
        b.markdown
          .replace(/<!-- widget:[^>]*-->/g, '')
          .replace(/\[(\d+)\]/g, (m, key: string) =>
            refs.has(Number(key)) ? '[' + refs.get(Number(key)) + ']' : m,
          ),
      ),
    );
  const turns = library.open(w.view.sessionId).turns;
  const history = turns
    .slice(
      0,
      turns.findIndex((turn) => turn.turnId === w.view.turnId),
    )
    .slice(-12)
    .map((turn) => turn.prompt.slice(0, 1800));
  return JSON.stringify({
    history,
    previousArticle: { title: ref.title, body },
  });
}

function assignment(ctx: RunContext, w: Work) {
  const request = JSON.stringify(labels(w));
  const history = precedents(ctx, w);
  const simple = w.view.intent === 'answer' || w.view.intent === 'edit';
  const task = !simple
    ? prompts.planTask
    : w.view.intent === 'edit'
      ? prompts.editTask
      : prompts.followupTask;
  const first = [request, history, task].filter(Boolean).join('\n\n');
  return { common: prompts.common(w), request, history, simple, first };
}

export function sourceBudget(ctx: RunContext) {
  const { first, common, simple, request, history } = assignment(
    ctx,
    ctx.check(),
  );
  const measure = (task: string, schema: z.ZodType) =>
    requestSize(
      corpusText([]) + [request, history, task].filter(Boolean).join('\n\n'),
      common,
      z.toJSONSchema(schema, { io: 'input' }),
    );
  const sizes = simple
    ? [requestSize(corpusText([]) + first, common)]
    : [
        measure(prompts.insightTask, insightSchema),
        measure(prompts.planTask, planSchema),
      ];
  const known = {
    tokens: Math.max(...sizes.map((s) => s.tokens)),
    bytes: Math.max(...sizes.map((s) => s.bytes)),
  };
  const generated = DEFAULT_OUTPUT_TOKENS;
  return {
    tokens: inputLimit.tokens - known.tokens - generated,
    bytes: inputLimit.bytes - known.bytes - 8 * generated,
  };
}

export interface Publication {
  chapters: Chapter[];
  title: string;
  subtitle: string;
}
function validateDraft(text: string, corpus: Corpus) {
  if (!text.trim() || !tagsIn(text).some((t) => corpus.index.has(t)))
    throw new Problem(
      'INCOMPLETE',
      'Write a complete answer with exact citation tags from the source set.',
    );
}
const tagged = (text: string) =>
  new Set(tagsIn(text).map((t) => t.split(' ')[0]));
function articleParts(
  ctx: RunContext,
  chapters: Chapter[],
  corpus: Corpus,
  revision: number,
) {
  return buildParts(
    { articleId: ctx.work().articleId, revision },
    chapters,
    corpus.index,
  );
}

export type StudyStart = (
  ctx: RunContext,
  corpus: Corpus,
  widgetId: string,
  brief: StudyBrief,
) => void;
export class Writer {
  private readonly model: Model;
  private readonly onStudy?: StudyStart;
  constructor(model: Model, onStudy?: StudyStart) {
    this.model = model;
    this.onStudy = onStudy;
  }
  async run(ctx: RunContext) {
    const w = ctx.check();
    if (w.view.intent === 'chat') return this.chat(ctx, w);
    const corpus = new Corpus(ctx.library, ctx.runId);
    if (!corpus.count)
      throw new Problem(
        'NO_SOURCES',
        'There are no included sources to write from.',
      );
    const { request, common, history, simple, first } = assignment(ctx, w);
    let plan: Plan | undefined;
    if (!simple) {
      const estimate = w.inputEstimate ?? 0;
      const { duration, remaining } = articleTiming(estimate);
      const labels = new Set(corpus.docs.map((d) => d.candidate.public.label!));
      ctx.progress(
        {
          stage: 'checking',
          taskId: 'insights',
          operation: 'planning',
          from: 36,
          to: 50,
          duration,
          remaining,
          details: {
            observed: {
              unit: 'sources',
              done: corpus.count,
              total: corpus.count,
            },
          },
        },
        this.model.duration(ctx, 'planning', estimate, 'high'),
      );
      const reading = await this.model.ask(ctx, {
        key: 'insights',
        operation: 'planning',
        schema: insightSchema,
        maxOutputTokens: DEFAULT_OUTPUT_TOKENS,
        instructions: common,
        ...corpus.prompt(
          [request, history, prompts.insightTask].filter(Boolean).join('\n\n'),
        ),
      });
      const pool = reading.candidates;
      ctx.edit((work) => {
        work.view.insights = pool.map((c) => c.newQuestion);
      });
      ctx.progress(
        {
          stage: 'checking',
          taskId: 'plan',
          operation: 'planning',
          from: 50,
          to: 55,
          duration,
          remaining,
          details: {
            observed: {
              unit: 'sources',
              done: corpus.count,
              total: corpus.count,
            },
          },
        },
        this.model.duration(ctx, 'planning', estimate, 'high'),
      );
      const response = await this.model.ask(ctx, {
        key: 'plan',
        operation: 'planning',
        schema: planSchema,
        maxOutputTokens: DEFAULT_OUTPUT_TOKENS,
        instructions: common,
        ...corpus.prompt(
          [request, history, prompts.insightBlock(pool), prompts.planTask]
            .filter(Boolean)
            .join('\n\n'),
        ),
        validate: (p) => validatePlan(p, labels, pool.length),
      });
      plan = resolvePlan(response, pool);
      const ids = new Map(
        corpus.docs.map((d) => [
          d.candidate.public.label,
          d.candidate.public.sourceId,
        ]),
      );
      const outline = plan.chapters.map((c) => ({
        title: c.title,
        question: c.question,
        sources: c.sources.map((s) => ({
          sourceId: found(ids.get(s.id)),
          role: withoutTags(s.role),
          what: withoutTags(s.what),
        })),
      }));
      ctx.edit((work) => {
        work.view.outline = outline;
      });
    }
    const planned = plan?.chapters.length ?? 1;
    const outline = plan ? prompts.outline(plan) : '';
    const prior: VerifiedPart[] = [];
    let figures = 0;
    const title =
      plan?.title ??
      (w.view.intent === 'edit'
        ? ctx.library.work(w.parentRunId!).view.reader?.title
        : '');
    const duration =
      (w.inputEstimate ?? 0) > 1_000_000 ? 480000 : simple ? 60000 : 100000;
    const verifyMs = Math.round(duration * 0.4);
    const frameMs = simple ? 1000 : 85000 + verifyMs;
    const startDraft = (i: number, last?: string) => {
      const written = last
        ? [...prior.map((p) => p.chapter.text), last].join('\n\n---\n\n')
        : '';
      const rest = plan
        ? [
            request,
            history,
            outline,
            written ? '<written>\n' + written + '\n</written>' : '',
            prompts.chapterTask(plan, i),
          ]
            .filter(Boolean)
            .join('\n\n')
        : first;
      const stream = this.streaming(ctx);
      const startedAt = Date.now();
      const response = this.model
        .ask<string>(ctx, {
          key: 'draft-' + i,
          operation: 'drafting',
          instructions: common,
          ...corpus.prompt(rest),
          validate: (text) => validateDraft(text, corpus),
          delta: stream.delta,
          queue: stream.queue,
        })
        .then(
          (text) => ({ text }),
          (error: unknown) => ({ error }),
        );
      return { stream, response, startedAt };
    };
    const params = { articleId: w.articleId, revision: 1 };
    const verify = async (
      i: number | 'opening',
      partId: string,
      draft: string,
    ) => {
      const chapter = typeof i === 'number' ? plan?.chapters[i] : undefined;
      const used = tagged(draft);
      for (const s of chapter?.sources ?? []) used.add(s.id);
      if (i === 'opening')
        for (const p of prior)
          for (const id of tagged(p.chapter.text)) used.add(id);
      const cited = corpus.subset(used);
      const remaining = i === 'opening' ? 0 : Math.max(0, 7 - figures);
      const lede = i === 'opening' ? draftParagraphs(draft + '\n\n').length : 0;
      const verified = await verifySection(
        ctx,
        this.model,
        {
          key: 'verify-' + i,
          operation: 'verifying',
          instructions: prompts.common(w, 'verify'),
          schema:
            remaining && cited.visual.length
              ? illustratedEditSchema
              : editedSchema,
          ...cited.prompt(
            [
              request,
              plan &&
                (i === 'opening'
                  ? prompts.openingBrief
                  : prompts.chapterBrief(plan, i)),
              '<draft>\n' + draft + '\n</draft>',
              prompts.editorTask,
            ]
              .filter(Boolean)
              .join('\n\n'),
          ),
          effort: 'high',
          validate: (e) => {
            if (e.paragraphs.length < lede)
              throw new Problem(
                'INCOMPLETE',
                'Return every paragraph of the opening, corrected.',
              );
          },
        },
        cited.index,
        (e) => {
          const part = editPart(
            i === 'opening' ? { ...e, study: { ...e.study, goal: '' } } : e,
            partId,
            chapter?.title ?? '',
            cited.index,
            remaining,
          );
          buildParts(params, [part.chapter], corpus.index);
          return part;
        },
      );
      validateProof(verified.chapter.text, verified.proofs, corpus.index);
      return verified;
    };
    let pending: ReturnType<typeof startDraft> | undefined;
    try {
      for (let i = 0; i < planned; i++) {
        pending ??= startDraft(i);
        const partId = 'part-' + (i + 1);
        const published = ctx
          .work()
          .view.reader?.orderedPartIds.includes(partId);
        const start = 55 + Math.floor((36 * i) / planned),
          end = 55 + Math.floor((36 * (i + 1)) / planned);
        const historyMs = this.model.duration(
          ctx,
          'drafting',
          w.inputEstimate ?? 0,
          'high',
        );
        const elapsed = Date.now() - pending.startedAt;
        const remainingDraft = Math.max(1000, duration - elapsed);
        const remainingAfterDraft =
          Math.max(historyMs ?? duration, verifyMs) * (planned - i - 1) +
          verifyMs +
          frameMs;
        const details = { part: i + 1, parts: planned };
        if (!published) {
          ctx.edit(
            (work) => {
              const old = work.view.reader;
              work.view.reader = {
                articleId: w.articleId,
                revision: 1,
                title: title || undefined,
                orderedPartIds: old?.orderedPartIds ?? [],
                draftPartId: partId,
                final: false,
              };
            },
            ['article'],
          );
          ctx.progress(
            {
              stage: 'writing',
              taskId: 'write-' + i,
              operation: 'drafting',
              from: start,
              to: end - 1,
              duration: remainingDraft,
              remaining: remainingDraft + remainingAfterDraft,
              details,
            },
            historyMs && Math.max(1000, historyMs - elapsed),
          );
          pending.stream.reveal();
        }
        const result = await pending.response;
        if ('error' in result) throw result.error;
        const draft = result.text;
        if (!published) {
          pending.stream.finish(draft);
          ctx.progress({
            stage: 'checking',
            taskId: 'verify-' + i,
            operation: 'verifying',
            from: end - 1,
            to: end,
            duration: verifyMs,
            remaining: remainingAfterDraft,
            details,
          });
        }
        const checking = verify(i, partId, draft);
        pending = i + 1 < planned ? startDraft(i + 1, draft) : undefined;
        const verified = await checking;
        figures += countFigures(verified.chapter.text);
        prior.push(verified);
        if (published) continue;
        this.publishSection(ctx, corpus, prior, title);
      }
    } finally {
      if (pending) {
        pending.stream.stop();
        await pending.response;
      }
    }
    ctx.progress({
      stage: 'finishing',
      operation: 'framing',
      taskId: 'frame',
      from: 91,
      to: 99,
      duration: frameMs,
      remaining: frameMs,
    });
    const publication: Publication = plan
      ? await this.frame(ctx, w, corpus, plan, prior)
      : {
          title: title ?? '',
          subtitle: '',
          chapters: prior.map((part) => part.chapter),
        };
    if (plan) {
      const [opening] = publication.chapters;
      const checked = await verify('opening', opening.partId, opening.text);
      publication.chapters[0] = { ...opening, text: checked.chapter.text };
    }
    const completed = articleParts(ctx, publication.chapters, corpus, 2);
    this.publish(ctx, corpus, completed, publication);
  }
  private publishSection(
    ctx: RunContext,
    corpus: Corpus,
    prior: VerifiedPart[],
    title: string | undefined,
  ) {
    const verified = prior.at(-1)!;
    const parts = articleParts(
      ctx,
      prior.map((p) => p.chapter),
      corpus,
      1,
    );
    const current = parts.at(-1)!;
    const prepared = ctx.articles.prepare(ctx.runId, [current], corpus.index);
    const brief = verified.study
      ? ctx.library.files.prepare(
          ctx.runId,
          'widgets',
          JSON.stringify(verified.study),
        )
      : undefined;
    ctx.clearDraft();
    ctx.edit(
      (work) => {
        const reader = {
          articleId: current.articleId,
          revision: current.revision,
          orderedPartIds: parts.map((p) => p.partId),
          title: title || undefined,
          final: false,
        };
        if (brief) {
          const widget = current.widgets[0];
          ctx.library.db
            .insert(widgets)
            .values({
              runId: ctx.runId,
              partId: current.partId,
              ...widget,
              specId: ctx.library.register(brief),
            })
            .run();
        }
        ctx.articles.publish(work, reader, prepared);
      },
      ['article', 'sources', 'sessions'],
    );
    if (brief && verified.study)
      this.onStudy?.(ctx, corpus, current.widgets[0].widgetId, verified.study);
  }
  private streaming(ctx: RunContext) {
    const controller = new AbortController();
    let visible = false;
    let reportWait: (() => void) | undefined;
    let buffer = '',
      generation = -1,
      position = 0;
    const show = (text: string) => {
      if (!visible || text.length > 300000 || ctx.signal.aborted) return;
      const paragraphs = draftParagraphs(text);
      if (paragraphs.length <= position || ctx.work().view.status !== 'running')
        return;
      position = paragraphs.length;
      ctx.draft(paragraphs.join('\n\n'), generation, position);
    };
    return {
      queue: {
        signal: controller.signal,
        onWait(report?: () => void) {
          if (visible) report?.();
          else reportWait = report;
        },
      },
      reveal() {
        visible = true;
        reportWait?.();
        reportWait = undefined;
        if (buffer) show(buffer);
      },
      stop() {
        controller.abort();
      },
      delta(delta: string, attempt: number) {
        if (attempt !== generation) {
          buffer = '';
          generation = attempt;
          position = 0;
        }
        const boundary = buffer.slice(-2) + delta;
        buffer += delta;
        if (/\n\s*\n/.test(boundary)) show(buffer);
      },
      finish(draft: string) {
        if (generation < 0) generation = Date.now();
        show(draft + '\n\n');
      },
    };
  }
  private async frame(
    ctx: RunContext,
    w: Work,
    corpus: Corpus,
    plan: Plan,
    prior: VerifiedPart[],
  ): Promise<Publication> {
    const chapters = prior.map((p) => p.chapter);
    const unique = new Map(
      prior
        .flatMap((p) => p.proofs)
        .map(
          (proof) => [JSON.stringify([proof.tag, proof.quote]), proof] as const,
        ),
    );
    const proofs = [...unique.values()];
    const headings = (titles: string[]) =>
      titles.length ? titles : chapters.map((chapter) => chapter.title ?? '');
    const frame = await this.model.ask(ctx, {
      key: 'frame',
      operation: 'framing',
      schema: frameSchema,
      effort: 'high',
      maxOutputTokens: 32_768,
      instructions: prompts.common(w, 'frame'),
      content:
        JSON.stringify({
          request: labels(w),
          openingScene: plan.openingScene,
          paradox: plan.paradox,
          question: plan.question,
          answer: plan.answer,
          chapterQuestions: plan.chapters.map((c) => c.question),
          body: prompts.frameBody(chapters, proofs),
          proofs: proofs.map((proof, i) => ({ id: i + 1, ...proof })),
        }) +
        '\n' +
        prompts.frameTask,
      sourceCount: new Set(proofs.map((p) => p.tag.split(' ')[0])).size,
      validate: (f) => {
        const titles = headings(f.chapterTitles);
        if (
          !cleanTitle(f.title) ||
          titles.length !== chapters.length ||
          titles.some((t) => !cleanTitle(t))
        )
          throw new Problem(
            'INCOMPLETE',
            'Provide a title and one heading per completed section.',
          );
        cleanTitle(f.subtitle);
        const lede = frameParagraphs(f.lede, proofs, corpus.index);
        buildParts(
          { articleId: w.articleId, revision: 2 },
          [{ partId: 'opening', text: lede.text }],
          corpus.index,
        );
      },
    });
    const titles = headings(frame.chapterTitles);
    return {
      title: frame.title,
      subtitle: frame.subtitle,
      chapters: [
        {
          partId: 'opening',
          text: frameParagraphs(frame.lede, proofs, corpus.index).text,
        },
        ...chapters.map((chapter, i) => ({
          ...chapter,
          title: titles[i],
        })),
      ],
    };
  }
  private publish(
    ctx: RunContext,
    corpus: Corpus,
    parts: ArticlePart[],
    publication: Publication,
  ) {
    const prepared = ctx.articles.prepare(ctx.runId, parts, corpus.index);
    const manifest = ctx.library.files.prepare(
      ctx.runId,
      'articles',
      JSON.stringify(publication),
    );
    ctx.edit(
      (w) => {
        const v = w.view;
        const reader: ReaderState = {
          articleId: w.articleId,
          revision: found(parts[0]).revision,
          orderedPartIds: parts.map((p) => p.partId),
          final: true,
          title: publication.title || undefined,
          subtitle: publication.subtitle || undefined,
        };
        ctx.articles.publish(w, reader, prepared);
        w.publicationId = ctx.library.register(manifest);
        v.status = 'completed';
        v.stage = 'ready';
        v.primary = { taskId: 'complete', operation: 'done' };
        if (parts.some((p) => p.widgets.length))
          v.secondary.push({ taskId: 'studies', operation: 'widget' });
        if (v.counts.included > v.counts.cited)
          v.secondary.push({ taskId: 'audit', operation: 'excluded' });
        w.postPending = v.secondary.length > 0;
        w.phase = w.postPending ? 'post' : 'done';
        if (reader.title && v.intent === 'research')
          ctx.library.db
            .update(sessions)
            .set({ title: reader.title.slice(0, 500) })
            .where(
              and(
                eq(sessions.id, v.sessionId),
                eq(sessions.customTitle, false),
              ),
            )
            .run();
      },
      ['sessions', 'article', 'sources', 'widgets'],
    );
  }
  private async chat(ctx: RunContext, w: Work) {
    ctx.progress({
      stage: 'writing',
      operation: 'drafting',
      from: 1,
      to: 95,
      taskId: 'chat',
      duration: 8000,
    });
    const corpus = new Corpus(ctx.library, ctx.runId, []);
    const ref = { articleId: w.articleId, revision: 1 };
    const response = await this.model.ask(ctx, {
      key: 'chat',
      operation: 'drafting',
      instructions: prompts.chatTask,
      content: JSON.stringify(labels(w)),
      effort: 'low',
      validate: (text) => {
        buildParts(ref, [{ partId: 'reply', text }], corpus.index, {
          requireCitations: false,
        });
      },
    });
    const chapters = [{ partId: 'reply', text: response }];
    const parts = buildParts(ref, chapters, corpus.index, {
      requireCitations: false,
    });
    this.publish(ctx, corpus, parts, { title: '', subtitle: '', chapters });
  }
}
