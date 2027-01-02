import { z } from 'zod';
import {
  SearchAnswerDetailed,
  SearchAnswerSections,
  SynthesizedAnswer,
} from './web-search.types';

/**
 * Search answers use the same format as daily question answers.
 *
 * sections: the short spoken-style answer (direct, questionFocus, why, how,
 *   example, tradeOff, summary) rendered by AnswerView on the dashboard.
 * detailed: the study guide (overview, keyPoints, algorithmOrApproach,
 *   complexity, codeSketch, edgeCases, commonMistakes, whyItMatters,
 *   followUpQuestions, summary).
 *
 * Both the web-context synthesis and the AI-only fallback use this format.
 */

export const SEARCH_ANSWER_FORMAT_PROMPT =
  'Write a technically accurate, standard interview answer to the exact question. ' +
  'The direct field MUST answer the question in its first sentence. questionFocus defines the key terms and what the interviewer is asking. ' +
  'why gives the rationale. how explains concrete steps or mechanism. example gives one specific scenario or code sample. ' +
  'tradeOff names a real limitation and when an alternative fits. summary closes in one sentence. ' +
  'Keep the spoken answer (direct, questionFocus, why, how, example, tradeOff, summary) about 140-200 words total, suitable for a 60-90 second interview answer. ' +
  'Then write a complete, interview-ready detailed answer guide for the candidate to study. The answer must be technically accurate, specific and suitable for a senior-level role. ' +
  'The detailed fields are: overview (2-4 sentences on the core idea or approach), keyPoints (3-10 essential concepts, mechanisms or principles), ' +
  'algorithmOrApproach (a step-by-step approach, architecture or reasoning), complexity (time and space complexity for coding, or key design trade-offs and scaling considerations for design), ' +
  'codeSketch (short pseudocode or core code for coding questions; empty string for non-coding), edgeCases (1-6 specific edge cases or pitfalls), ' +
  'commonMistakes (1-6 weak answers interviewers commonly see), whyItMatters (why the question is asked and what it reveals), ' +
  'followUpQuestions (1-5 likely interview follow-up questions), summary (one-sentence takeaway). ' +
  'Use real numbers only when the provided context supports them; do not invent metrics, incidents or personal experience. ' +
  'caveats lists up to 3 limits of the answer or its sources. ' +
  'Return ONLY valid JSON with this exact shape: ' +
  '{"sections":{"direct":"","questionFocus":"","why":"","how":"","example":"","tradeOff":"","summary":""},' +
  '"detailed":{"overview":"","keyPoints":[""],"algorithmOrApproach":"","complexity":"","codeSketch":"","edgeCases":[""],' +
  '"commonMistakes":[""],"whyItMatters":"","followUpQuestions":[""],"summary":""},' +
  '"caveats":[""],"confidence":0.0}';

const textField = z.preprocess(
  (value) => (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : ''),
  z.string()
);

const listField = z.preprocess((value) => {
  if (Array.isArray(value)) {
    return value
      .map((item) => (typeof item === 'string' ? item : JSON.stringify(item)))
      .filter((item) => item.trim().length > 0);
  }
  if (typeof value === 'string' && value.trim()) return [value.trim()];
  return [];
}, z.array(z.string()));

const answerSchema = z.object({
  sections: z.object({
    direct: textField,
    questionFocus: textField,
    why: textField,
    how: textField,
    example: textField,
    tradeOff: textField,
    summary: textField,
  }),
  detailed: z
    .object({
      overview: textField,
      keyPoints: listField,
      algorithmOrApproach: textField,
      complexity: textField,
      codeSketch: textField,
      edgeCases: listField,
      commonMistakes: listField,
      whyItMatters: textField,
      followUpQuestions: listField,
      summary: textField,
    })
    .optional(),
  caveats: listField,
  confidence: z.unknown().optional(),
});

/**
 * Accept the nested format above, and also tolerate a flat answer (older
 * models or prompts) by mapping top-level keys into sections and detailed.
 */
function normalizeRaw(input: unknown): unknown {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return input;
  const raw = input as Record<string, any>;
  const asString = (value: unknown) => (typeof value === 'string' ? value : '');

  const hasNestedSections = !!raw.sections && typeof raw.sections === 'object' && !Array.isArray(raw.sections);
  const sections = hasNestedSections
    ? raw.sections
    : {
        direct: raw.direct ?? raw.summary ?? '',
        questionFocus: raw.questionFocus ?? '',
        why: raw.why ?? '',
        how: raw.how ?? raw.algorithmOrApproach ?? '',
        example: raw.example ?? raw.codeSketch ?? '',
        tradeOff: raw.tradeOff ?? raw.complexity ?? '',
        summary: raw.summary ?? raw.direct ?? '',
      };

  const hasNestedDetailed = !!raw.detailed && typeof raw.detailed === 'object' && !Array.isArray(raw.detailed);
  const hasFlatDetailed =
    !!asString(raw.overview) ||
    Array.isArray(raw.keyPoints) ||
    Array.isArray(raw.edgeCases) ||
    Array.isArray(raw.commonMistakes) ||
    !!asString(raw.algorithmOrApproach);
  const detailed = hasNestedDetailed
    ? raw.detailed
    : hasFlatDetailed
      ? {
          overview: raw.overview ?? '',
          keyPoints: raw.keyPoints ?? [],
          algorithmOrApproach: raw.algorithmOrApproach ?? raw.how ?? '',
          complexity: raw.complexity ?? raw.tradeOff ?? '',
          codeSketch: raw.codeSketch ?? '',
          edgeCases: raw.edgeCases ?? [],
          commonMistakes: raw.commonMistakes ?? [],
          whyItMatters: raw.whyItMatters ?? '',
          followUpQuestions: raw.followUpQuestions ?? raw.followUps ?? [],
          summary: raw.detailedSummary ?? raw.summary ?? '',
        }
      : undefined;

  return {
    sections,
    detailed,
    caveats: raw.caveats ?? [],
    confidence: raw.confidence,
  };
}

export const searchAnswerSchema = z.preprocess(normalizeRaw, answerSchema);

export interface FormatSearchAnswerOptions {
  /** Extra notes to show with the answer (source limits, model-only notice). */
  extraCaveats?: string[];
  confidenceFallback?: number;
  basedOn: string[];
  generatedBy: string;
  generatedAt: Date;
}

/**
 * Validate the AI output and build the stored SynthesizedAnswer. Returns
 * undefined when the output has no usable answer text, so the caller can try
 * the next provider or the heuristic fallback.
 */
export function formatSearchAnswer(
  raw: unknown,
  options: FormatSearchAnswerOptions
): SynthesizedAnswer | undefined {
  const parsed = searchAnswerSchema.safeParse(raw);
  if (!parsed.success) return undefined;
  const data = parsed.data;

  const cleanText = (value: string) => value.trim();
  const cleanList = (items: string[]) =>
    items.map((item) => item.trim()).filter((item) => item.length > 0);

  const sections: SearchAnswerSections = {
    direct: cleanText(data.sections.direct),
    questionFocus: cleanText(data.sections.questionFocus),
    why: cleanText(data.sections.why),
    how: cleanText(data.sections.how),
    example: cleanText(data.sections.example),
    tradeOff: cleanText(data.sections.tradeOff),
    summary: cleanText(data.sections.summary),
  };
  const direct = sections.direct || sections.summary;
  if (!direct) return undefined;
  sections.direct = direct;
  sections.summary = sections.summary || direct;

  const d = data.detailed;
  const detailed: SearchAnswerDetailed | undefined = d
    ? {
        overview: cleanText(d.overview),
        keyPoints: cleanList(d.keyPoints),
        algorithmOrApproach: cleanText(d.algorithmOrApproach),
        complexity: cleanText(d.complexity),
        codeSketch: cleanText(d.codeSketch) || undefined,
        edgeCases: cleanList(d.edgeCases),
        commonMistakes: cleanList(d.commonMistakes),
        whyItMatters: cleanText(d.whyItMatters),
        followUpQuestions: cleanList(d.followUpQuestions),
        summary: cleanText(d.summary) || sections.summary,
      }
    : undefined;

  const caveats = [
    ...new Set([...cleanList(data.caveats), ...(options.extraCaveats || [])]),
  ].slice(0, 5);

  return {
    summary: direct,
    keyPoints: detailed?.keyPoints ?? [],
    example: sections.example || detailed?.codeSketch || undefined,
    followUps: detailed?.followUpQuestions ?? [],
    caveats,
    confidence: clamp01(data.confidence ?? options.confidenceFallback ?? 0.6),
    basedOn: options.basedOn,
    generatedBy: options.generatedBy,
    generatedAt: options.generatedAt,
    sections,
    detailed,
  };
}

function clamp01(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return 0.5;
  return Math.min(1, Math.max(0, n));
}
