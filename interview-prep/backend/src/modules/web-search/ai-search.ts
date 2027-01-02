import { z } from 'zod';
import config from '../../config';
import logger from '../../config/logger';
import { aiFailureDetails } from '../../common/services/ai-provider';
import { structuredAIMeta } from '../../common/services/structured-ai';
import { SynthesizedAnswer } from './web-search.types';

/**
 * AI search fallback
 * ------------------
 * Used when the web providers return no results. The AI model answers the
 * question from its own knowledge and returns the same structured shape as a
 * web-synthesized answer, so the UI can show it the same way.
 */

const stringList = z.preprocess((value) => {
  if (Array.isArray(value)) {
    return value
      .map((item) => (typeof item === 'string' ? item : JSON.stringify(item)))
      .filter((item) => item.trim().length > 0);
  }
  if (typeof value === 'string' && value.trim()) return [value.trim()];
  return [];
}, z.array(z.string()));

const aiSearchSchema = z.object({
  summary: z.string(),
  keyPoints: stringList,
  example: z.unknown().optional(),
  caveats: stringList,
  followUps: stringList,
  confidence: z.unknown().optional(),
});

const SYSTEM_PROMPT =
  'You are an expert interview coach. Answer the user question using your own knowledge. ' +
  'Be accurate, clear and concise. Do not say that you searched the web. ' +
  'Return ONLY a JSON object with these keys: ' +
  'summary (string, a direct 2 to 4 sentence answer), ' +
  'keyPoints (string[], 3 to 6 short points that explain the answer), ' +
  'example (string, a short code sample or concrete example, or empty string if not useful), ' +
  'caveats (string[], up to 3 limits, trade-offs or common mistakes), ' +
  'followUps (string[], 3 related interview questions), ' +
  'confidence (number from 0 to 1).';

export async function synthesizeAISearch(
  userId: string,
  query: string
): Promise<SynthesizedAnswer | undefined> {
  try {
    const { result } = await structuredAIMeta({
      userId,
      purpose: 'web_search_ai_fallback',
      version: 'v1',
      system: SYSTEM_PROMPT,
      context: { question: query },
      schema: aiSearchSchema,
      timeoutMs: 45000,
      // Own daily counter and budget, separate from other AI features.
      limitNamespace: 'search',
      dailyLimit: config.ai.searchDailyRequestLimit,
    });

    const summary = String(result.summary || '').trim();
    if (!summary) return undefined;

    const example =
      typeof result.example === 'string' && result.example.trim()
        ? result.example.trim()
        : undefined;

    return {
      summary,
      keyPoints: result.keyPoints.map(String).slice(0, 8),
      example,
      followUps: result.followUps.map(String).slice(0, 4),
      caveats: [
        ...result.caveats.map(String).slice(0, 4),
        'This answer comes from the AI model knowledge, not live web results. Check recent facts against trusted sources.',
      ],
      confidence: clamp01(result.confidence),
      basedOn: [],
      generatedBy: 'ai',
      generatedAt: new Date(),
    };
  } catch (error) {
    logger.warn('AI search fallback failed', {
      module: 'search',
      operation: 'web_search_ai_fallback',
      ...aiFailureDetails(error),
    });
    return undefined;
  }
}

function clamp01(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return 0.5;
  return Math.min(1, Math.max(0, n));
}
