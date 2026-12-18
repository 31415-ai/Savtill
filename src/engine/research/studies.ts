import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { widgets } from '../db/schema';
import type { RunContext } from '../runs/context';
import type { Model } from '../providers/model';
import { found, Problem } from '../runs/state';
import {
  StudyConstraint,
  compileStudy,
  studyResponse,
  studyFields,
  closeNumber,
  type StudyInspection,
  type StudyProposal,
} from '../../widget/spec';
import type { StudyBrief } from './editor';
import type { Corpus } from './corpus';
import type { Publication } from './writer';
import { buildParts, tagsIn } from './citations';
import { studyInstructions, studyCritic } from './study-prompt';

export type InspectStudy = (
  spec: StudyProposal,
  signal: AbortSignal,
) => Promise<StudyInspection>;
function reviewPoints(study: StudyProposal) {
  const points = [
    ...study.checks.map(({ x, y }) => ({ x, y, z: study.secondary?.initial })),
    ...(study.secondary?.checks ?? []),
  ].map((row, index) => ({ ...row, id: 'point' + (index + 1) }));
  const schema = z.strictObject({
    accurate: z.boolean(),
    legible: z.boolean(),
    issues: z.array(z.string()),
    expected: z.strictObject(
      Object.fromEntries(points.map(({ id }) => [id, z.number()])),
    ),
  });
  return { points, schema };
}

type Attempt = { errors: string[]; samples?: string[] };
export type Decision = { spec?: StudyProposal; report: Attempt[] };
export async function generate(
  ctx: RunContext,
  model: Model,
  inspect: InspectStudy,
  corpus: Corpus,
  widgetId: string,
  brief: StudyBrief,
): Promise<Decision> {
  const tags = [...new Set([...brief.sourceTags, ...tagsIn(brief.paragraph)])];
  const sourceCount = new Set(tags.map((tag) => tag.split(' ')[0])).size;
  const references = tags.map((tag) => ({
    tag,
    passage: found(corpus.index.get(tag)).text.slice(0, 12000),
  }));
  const { question, instructions } = ctx.check();
  const data = {
    request: { question, instructions },
    brief,
    references,
  };
  let previous: StudyProposal | undefined;
  const report: Attempt[] = [];
  for (let i = 0; i < 3; i++) {
    const key = 'study-' + widgetId + '-' + i;
    try {
      const proposal = await model.ask(ctx, {
        key,
        operation: 'widget',
        instructions: studyInstructions,
        schema: studyResponse,
        rejectRetry: true,
        content: JSON.stringify({
          ...data,
          previous: previous && studyFields(previous),
          measuredProblems: report.at(-1)?.errors,
        }),
        sourceCount,
      });
      previous = { ...proposal, secondary: proposal.secondary[0] ?? null };
      compileStudy(previous);
    } catch (error) {
      if (error instanceof Problem && error.issue.code === 'INCOMPLETE') {
        report.push({ errors: [error.issue.safeMessage] });
        continue;
      }
      if (error instanceof StudyConstraint) {
        report.push({ errors: [error.message] });
        continue;
      }
      if (error instanceof z.ZodError || error instanceof SyntaxError) {
        report.push({
          errors: [
            'The expression is invalid, the scale is not a uniform grid, or the calculated values differ from the check points. Recalculate each value independently.',
          ],
        });
        continue;
      }
      throw error;
    }
    ctx.check();
    const inspection = await inspect(previous, ctx.signal);
    ctx.check();
    const attempt = {
      errors: inspection.errors.slice(0, 15).map((s) => s.slice(0, 500)),
      samples: inspection.samples?.slice(0, 96),
    };
    report.push(attempt);
    if (!inspection.ok || !inspection.screenshot?.length) {
      if (!attempt.errors.length)
        attempt.errors.push('The renderer did not produce a readable capture.');
      if (inspection.disabled) break;
      continue;
    }
    const { points, schema } = reviewPoints(previous);
    try {
      const review = await model.ask(ctx, {
        key: key + '-check',
        operation: 'widget',
        schema,
        sourceCount,
        rejectRetry: true,
        instructions: studyCritic,
        content: JSON.stringify({
          ...data,
          study: {
            ...previous,
            checks: undefined,
            secondary: previous.secondary
              ? { ...previous.secondary, checks: undefined }
              : null,
          },
          samples: inspection.samples,
          requested: points.map(({ id, x, z }) => ({ id, x, z })),
        }),
        images: [
          {
            label: 'Rendered Study at the initial value',
            data: inspection.screenshot,
            mediaType: 'image/png',
          },
          ...(inspection.endpoints ?? []).map((data, i) => ({
            label:
              i === 0
                ? 'Minimum input at 320 pixels in light mode'
                : 'Maximum input at 320 pixels in dark mode',
            data,
            mediaType: 'image/png' as const,
          })),
        ],
      });
      if (
        !review.accurate ||
        !review.legible ||
        review.issues.some((s) => s.trim())
      )
        attempt.errors.push(
          ...(review.issues.length
            ? review.issues
            : ['The Study did not pass the accuracy and readability review.']),
        );
      for (const { id, x, z, y } of points) {
        const expected = review.expected[id];
        if (!closeNumber(y, expected)) {
          const settings = z === undefined ? `x = ${x}` : `x = ${x}, z = ${z}`;
          attempt.errors.push(
            `For ${settings}, the independent check expected ${expected} and the Study gave ${y}.`,
          );
        }
      }
    } catch (error) {
      if (error instanceof Problem && error.issue.code === 'INCOMPLETE')
        attempt.errors.push(error.issue.safeMessage);
      else throw error;
    }
    if (!attempt.errors.length) return { spec: previous, report };
  }
  return { report };
}

export async function studies(
  ctx: RunContext,
  model: Model,
  inspect: InspectStudy,
  corpus: Corpus,
  publication: Publication,
  started: Map<string, Promise<Decision | undefined>> = new Map(),
) {
  const { library, runId } = ctx;
  const rows = library.db
    .select()
    .from(widgets)
    .where(and(eq(widgets.runId, runId), eq(widgets.state, 'pending')))
    .all();
  let done = 0;
  await Promise.all(
    rows.map(async (row) => {
      const brief = library.json<StudyBrief>(runId, row.specId);
      const result =
        (await started.get(row.widgetId)) ??
        (await generate(ctx, model, inspect, corpus, row.widgetId, brief));
      ctx.check();
      const widget = found(
        publication.chapters
          .flatMap((c) => c.widgets ?? [])
          .find((w) => w.widgetId === row.widgetId),
      );
      widget.state = result.spec ? 'approved' : 'omitted';
      const previous = found(ctx.check().view.reader);
      const reader = { ...previous, revision: previous.revision + 1 };
      const parts = buildParts(reader, publication.chapters, corpus.index);
      const prepared = ctx.articles.prepare(runId, parts, corpus.index);
      done++;
      ctx.edit(
        (w) => {
          const reportId = library.saveJson(runId, 'widgets', result.report);
          const resultId = result.spec
            ? library.saveJson(runId, 'widgets', result.spec)
            : null;
          library.db
            .update(widgets)
            .set({ state: widget.state, reportId, resultId })
            .where(
              and(eq(widgets.runId, runId), eq(widgets.widgetId, row.widgetId)),
            )
            .run();
          w.publicationId = library.saveJson(runId, 'articles', publication);
          const item = w.view.secondary.find((t) => t.taskId === 'studies');
          if (item) item.observed = { done, total: rows.length, unit: 'parts' };
          ctx.articles.publish(w, reader, prepared);
        },
        ['article', 'widgets'],
      );
    }),
  );
  if (rows.length)
    ctx.edit(
      (w) => {
        w.view.secondary = w.view.secondary.filter(
          (t) => t.taskId !== 'studies',
        );
      },
      ['widgets'],
    );
}
