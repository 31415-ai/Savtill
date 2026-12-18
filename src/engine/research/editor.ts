import { z } from 'zod';
import { Problem } from '../runs/state';
import type { Located } from '../artifacts/documents';
import { asideMarkers } from '../asides';
import {
  supported,
  validateProof,
  tagsIn,
  type Proof,
  type Chapter,
  cleanTitle,
} from './citations';

const s = z.string();
const evidence = z.object({ tag: s, quote: s });
export const insightSchema = z.object({
  candidates: z.array(
    z.object({
      alone: s,
      unsettles: s,
      why: s,
      newQuestion: s,
      check: s,
    }),
  ),
});
export type Insight = z.infer<typeof insightSchema>['candidates'][number];

export const planSchema = z.object({
  tests: z.array(z.object({ setup: s, observed: s, unmeasured: s })),
  insights: z.array(z.object({ id: z.number().int(), home: z.number().int() })),
  tension: s,
  question: s,
  answer: s,
  title: s,
  subtitle: s,
  paradox: s,
  openingScene: s,
  ledeCovers: s,
  primer: s,
  analogy: s,
  keyResults: z.array(z.object({ result: s, home: z.number().int() })),
  chapters: z.array(
    z.object({
      question: s,
      title: s,
      claim: s,
      scope: s,
      terms: z.array(s),
      bridge: s,
      sources: z.array(z.object({ id: s, role: s, what: s })),
    }),
  ),
});
export type PlanResponse = z.infer<typeof planSchema>;
export type Plan = Omit<PlanResponse, 'insights'> & {
  insights: (Insight & { home: number })[];
};
export function resolvePlan(plan: PlanResponse, pool: Insight[]): Plan {
  return {
    ...plan,
    insights: plan.insights.map(({ id, home }) => ({ ...pool[id - 1], home })),
  };
}
const claim = z.object({
  text: s,
  firstEvidence: evidence,
  additionalEvidence: z.array(evidence),
});
const paragraph = z.object({
  kind: z.enum(['body', 'detail', 'principle']),
  claims: z.array(claim),
  figureTag: s,
  figureCaption: s,
});
export const illustratedEditSchema = z.object({
  fixes: z.array(z.object({ sentence: s, problem: s, action: s })),
  paragraphs: z.array(paragraph),
  study: z.object({
    goal: s,
    afterParagraph: z.number().int(),
    sourceTags: z.array(s),
    fallbackText: s,
  }),
});
export type Edited = z.infer<typeof illustratedEditSchema>;

const blank = z.enum(['']);
export const editedSchema = illustratedEditSchema.extend({
  paragraphs: z.array(
    paragraph.extend({ figureTag: blank, figureCaption: blank }),
  ),
});
const frameParagraph = z.object({
  text: s,
  references: z.array(z.number().int()),
});
export const frameSchema = z.object({
  title: s,
  subtitle: s,
  lede: z.array(frameParagraph),
  chapterTitles: z.array(s),
});

function frameText(text: string, references: number[]) {
  const groups = /(?<=[.,!?。！？、，])(?:\[\d+\])+(?=\s|$)/gu;
  const printed = text.match(groups)?.join('');
  if (printed && printed === references.map((id) => '[' + id + ']').join(''))
    return text.replace(groups, '');
  return text;
}

export function frameParagraphs(
  rows: z.infer<typeof frameParagraph>[],
  proofs: Proof[],
  index: Map<string, Located>,
) {
  if (!rows.length || rows.length > 4)
    throw new Problem(
      'INCOMPLETE',
      'Use one to four paragraphs for the opening.',
    );
  return assembled(
    rows.map(({ text, references }) => {
      const selected = [...new Set(references)].map((id) => proofs[id - 1]);
      if (!selected.length || selected.some((p) => !p))
        throw new Problem(
          'INCOMPLETE',
          'Cite the supplied numeric proof IDs for each paragraph.',
        );
      return {
        kind: 'body',
        claims: [
          {
            text: frameText(text, references),
            firstEvidence: selected[0],
            additionalEvidence: selected.slice(1),
          },
        ],
        figureTag: '',
        figureCaption: '',
      };
    }),
    index,
    { allowed: new Set(proofs.map((p) => p.tag)) },
  );
}

export type VerifiedPart = {
  chapter: Chapter;
  proofs: Proof[];
  study?: StudyBrief;
};
export type StudyBrief = {
  goal: string;
  paragraph: string;
  sourceTags: string[];
  fallbackText: string;
  afterParagraph: number;
};
const empty = (message: string): never => {
  throw new Problem('INCOMPLETE', message);
};

export function validatePlan(
  plan: PlanResponse,
  labels: Set<string>,
  pool: number,
) {
  if (
    !cleanTitle(plan.title) ||
    !plan.chapters.length ||
    plan.chapters.length > 8 ||
    !plan.paradox.trim()
  )
    empty(
      'Return a nonempty title, question and one to eight distinct sections.',
    );
  for (const chapter of plan.chapters) {
    if (
      !cleanTitle(chapter.title) ||
      !chapter.claim.trim() ||
      !chapter.sources.length ||
      chapter.sources.some((x) => !labels.has(x.id) || !x.what.trim())
    )
      empty(
        'Give every section at least one exact source ID and the evidence it contributes.',
      );
  }
  if (
    [...plan.keyResults, ...plan.insights].some(
      (r) => r.home < 1 || r.home > plan.chapters.length,
    )
  )
    empty('Assign each result and insight to an existing section.');
  const ids = plan.insights.map((i) => i.id);
  if (ids.some((id) => id < 1 || id > pool) || new Set(ids).size < ids.length)
    empty('Choose each insight once by an id from the supplied candidates.');
}

export function verifyLocation(
  proof: Proof,
  index: Map<string, Located>,
): Proof {
  const tag = proof.tag.trim().replace(/^\[|\]$/g, '');
  const source = index.get(tag);
  const quote = proof.quote.trim();
  if (source && supported(quote, source.text)) return { tag, quote };
  const label = tag.split(/\s+/)[0];
  if (!/^[PWVDAI]\d{3,4} [a-z][0-9.:_-]{1,32}$/.test(tag) || quote.length < 24)
    return empty(
      'Use an exact source label and a distinctive verbatim excerpt of about nine words at its location.',
    );
  let actual: string | undefined;
  for (const [key, p] of index) {
    if (p.label !== label || !supported(quote, p.text)) continue;
    if (actual)
      return empty(
        'The excerpt at ' +
          tag +
          ' matches several passages. Quote a longer unique span.',
      );
    actual = key;
  }
  if (!actual)
    return empty(
      'The excerpt at ' +
        tag +
        ' was not found in the source. Copy a contiguous exact phrase, preserving units and numbers.',
    );
  return { tag: actual, quote };
}
export function assembled(
  paragraphs: Edited['paragraphs'],
  index: Map<string, Located>,
  options: {
    allowed?: Set<string>;
    figures?: number;
    relocated?: Map<string, Set<string>>;
  } = {},
) {
  const proofs: Proof[] = [];
  const lines: string[] = [];
  let figures = 0;
  const labels = new Set([...index.values()].map((p) => p.label));
  if (!paragraphs.length)
    return empty('Return at least one complete evidence-backed paragraph.');
  for (const paragraph of paragraphs) {
    if (!paragraph.claims.length)
      return empty(
        'A paragraph is missing its article text. Return the complete edited section. Fill every claims array with at least one entry containing text, firstEvidence and additionalEvidence. Put all prose in claims[].text. Neither fixes nor figureCaption can supply article text.',
      );
    const prefix =
      paragraph.kind === 'body' ? '' : asideMarkers[paragraph.kind];
    const text = paragraph.claims
      .map((item) => {
        const statement = item.text.trim();
        if (!statement || /\n\s*\n|\[[PDWAVI]\d{3,4} |\[\d+\]/.test(statement))
          return empty(
            'Use plain claim text and put citations only in the evidence fields.',
          );
        const label = statement
          .match(/\b[PDWAVI]\d{3,4}\b/g)
          ?.find((l) => labels.has(l));
        if (label)
          return empty(
            'Refer to ' +
              label +
              ' by what its authors did. Source labels belong only in the evidence fields.',
          );
        const rows = [item.firstEvidence, ...item.additionalEvidence].map(
          (e) => {
            const proof = verifyLocation(e, index);
            const tag = e.tag.trim().replace(/^\[|\]$/g, '');
            if (options.relocated && proof.tag !== tag) {
              const matches = options.relocated.get(tag) ?? new Set<string>();
              matches.add(proof.tag);
              options.relocated.set(tag, matches);
            }
            return proof;
          },
        );
        const unique = new Map(rows.map((e) => [e.tag, e]));
        if (
          options.allowed &&
          [...unique.keys()].some((tag) => !options.allowed?.has(tag))
        )
          return empty('Use only references already verified in the body.');
        proofs.push(...unique.values());
        return (
          statement + [...unique.keys()].map((tag) => '[' + tag + ']').join('')
        );
      })
      .join(' ');
    lines.push(
      prefix +
        (prefix
          ? text.replace(/^(?:>\s*)?(?:Detail|Principle):\s*/i, '')
          : text),
    );
    if (paragraph.figureTag && figures < (options.figures ?? 0)) {
      const tag = paragraph.figureTag.trim().replace(/^\[|\]$/g, '');
      const figure = index.get(tag);
      const caption = cleanTitle(paragraph.figureCaption);
      if (
        figure?.assetId &&
        caption &&
        caption.length <= 350 &&
        tagsIn(text).includes(tag) &&
        !/[[\]\n]/.test(caption)
      ) {
        lines.push('![' + caption + '](frame:' + tag + ')');
        figures++;
      }
    }
  }
  const text = lines.join('\n\n');
  validateProof(text, proofs, index);
  return { text, proofs, lines, figures };
}

export function editPart(
  edited: Edited,
  partId: string,
  title: string,
  index: Map<string, Located>,
  figures: number,
): VerifiedPart {
  const relocated = new Map<string, Set<string>>();
  const { text, proofs, lines } = assembled(edited.paragraphs, index, {
    figures,
    relocated,
  });
  const chapter: Chapter = { partId, title, text };
  const { goal, afterParagraph, fallbackText } = edited.study;
  const positions = lines.flatMap((line, i) =>
    line.startsWith('![') ? [] : [i],
  );
  const position = positions[afterParagraph - 1];
  const block = lines[position];
  if (!goal.trim() || !block || !fallbackText.trim())
    return { chapter, proofs };

  const anchored = tagsIn(block);
  const explicit = new Set<string>();
  const local = new Set<string>();
  for (const raw of edited.study.sourceTags) {
    const tag = raw.trim().replace(/^\[|\]$/g, '');
    const refs = anchored.filter((ref) => index.get(ref)?.label === tag);
    if (refs.length) {
      for (const ref of refs) local.add(ref);
      continue;
    }
    const matches = relocated.get(tag);
    if (matches?.size === 1 && !proofs.some((p) => p.tag === tag))
      explicit.add([...matches][0]);
    else explicit.add(tag);
  }
  const sourceTags = [...new Set([...explicit, ...local])];
  let study: StudyBrief | undefined;
  if (
    sourceTags.length &&
    sourceTags.every(
      (tag) => proofs.some((proof) => proof.tag === tag) && index.has(tag),
    )
  ) {
    study = {
      goal,
      afterParagraph: position + 1,
      paragraph: block,
      sourceTags: sourceTags.slice(0, 8),
      fallbackText: cleanTitle(fallbackText),
    };
    chapter.widgetAfter = study.afterParagraph;
    chapter.widgets = [
      {
        widgetId: 'study-' + partId,
        state: 'pending',
        fallbackText: study.fallbackText,
      },
    ];
  }
  return { chapter, proofs, study };
}
