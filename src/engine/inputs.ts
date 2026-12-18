import { z } from 'zod';
import { maxFiles } from './limits';

const id = z.string().trim().min(1).max(160);
const int = z.int().nonnegative();
const runId = z.templateLiteral(['run-', z.string().min(1).max(150)]);
const fileIds = z.array(id).max(maxFiles);
const page = { cursor: id.optional(), limit: int.min(1).max(200).optional() };
const article = { articleId: id, revision: int };
const block = { ...article, partId: id, blockId: id };

export const planRequest = z.strictObject({
  target: z.enum(['media', 'youtube', 'stt']),
  action: z.enum(['install', 'update']),
});
export const toolCommand = z.union([
  z.strictObject({
    commandId: id,
    action: planRequest.shape.action,
    planId: z.templateLiteral(['plan-', z.string().min(1)]),
  }),
  z.strictObject({
    commandId: id,
    action: z.enum(['pause', 'resume', 'retry', 'cancel']),
    installId: z.templateLiteral(['install-', z.string().min(1)]),
    revision: int,
  }),
]);
export const sessionRef = z.strictObject({ sessionId: id });
export const sessionsQuery = z.strictObject({
  ...page,
  search: z.string().max(500).optional(),
  status: z
    .enum([
      'queued',
      'running',
      'review',
      'needs_input',
      'pausing',
      'paused',
      'interrupted',
      'failed',
      'cancelling',
      'cancelled',
      'completed',
    ])
    .optional(),
});
export const start = z
  .strictObject({
    commandId: id,
    mode: z.enum(['demo', 'live']),
    sessionId: id.optional(),
    text: z.string().trim().max(32000),
    fileIds,
    selection: z
      .strictObject({ ...block, quote: z.string().min(1).max(32000) })
      .optional(),
    includeVideo: z.boolean().optional(),
    onlyProvided: z.boolean().optional(),
    demoId: id.optional(),
  })
  .refine(
    (i) => i.mode === 'demo' || i.text.length > 0 || i.fileIds.length > 0,
    'Enter a question or attach a file',
  );
export const watchInput = z.strictObject({ afterSeq: int });
export const runRef = z.strictObject({ runId });
export const runWatch = watchInput.extend({ runId });
export const sourceQuery = runRef.extend({
  ...page,
  kind: z
    .enum(['web', 'paper', 'video', 'audio', 'image', 'document'])
    .optional(),
  filter: z
    .enum(['selected', 'included', 'cited', 'unused', 'failed'])
    .optional(),
});
export const change = runRef.extend({ commandId: id });
export const reviewChange = change.extend({ rev: int });
export const editSelection = reviewChange.extend({
  changes: z
    .array(z.strictObject({ sourceId: id, selected: z.boolean() }))
    .min(1)
    .max(5000),
});
export const confirm = reviewChange.extend({
  instructions: z.string().max(32000).optional(),
  fileIds: fileIds.optional(),
});
export const partRef = z.strictObject({ ...article, partId: id });
export const citationRef = z.strictObject({ ...article, occurrence: int });
export const articleRef = z.strictObject(article);
export const saveHtml = z.strictObject({
  title: z.string().max(400),
  html: z
    .string()
    .min(1)
    .max(256 * 1024 * 1024),
});
export const position = z.strictObject({ ...block, offsetPx: z.number() });

export type Start = z.infer<typeof start>;
export type SessionsQuery = z.infer<typeof sessionsQuery>;
export type SourceQuery = z.infer<typeof sourceQuery>;
export type EditSelection = z.infer<typeof editSelection>;
export type Confirm = z.infer<typeof confirm>;
export type PlanRequest = z.infer<typeof planRequest>;
export type ToolCommand = z.infer<typeof toolCommand>;

export const key = z.strictObject({
  value: z.string().trim().min(1).max(8192),
});
export const drop = z.strictObject({ dropId: id });
export const files = z.strictObject({ fileIds });
export const rename = sessionRef.extend({
  commandId: id,
  title: z.string().trim().min(1).max(500),
});
export const remove = sessionRef.extend({
  commandId: id,
  stopActive: z.boolean(),
});
export const refine = reviewChange.extend({
  instructions: z.string().max(32000),
  fileIds,
});
export const retry = change.extend({
  taskId: id,
  acceptUncertain: z.boolean().optional(),
});
export const resolveTask = change.extend({
  taskId: id,
  action: z.enum([
    'skip_one',
    'skip_video_group',
    'update_tool',
    'hold_auto_action',
    'resume_auto_action',
    'cancel',
  ]),
});
export const widget = z.strictObject({ ...article, widgetId: id });
export const exportArticle = z.strictObject({
  ...article,
  format: z.enum(['markdown', 'bibtex', 'copy']),
});
export const openSource = runRef.extend({
  sourceId: id,
  occurrence: int.optional(),
});
export type RenameSession = z.infer<typeof rename>;
export type RemoveSession = z.infer<typeof remove>;
export type Refine = z.infer<typeof refine>;
export type Retry = z.infer<typeof retry>;
export type ResolveTask = z.infer<typeof resolveTask>;
export type WidgetRequest = z.infer<typeof widget>;
export type ExportArticle = z.infer<typeof exportArticle>;
export type OpenSource = z.infer<typeof openSource>;
export type SaveHtml = z.infer<typeof saveHtml>;
