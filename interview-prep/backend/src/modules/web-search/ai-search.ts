import config from '../../config';
import logger from '../../config/logger';
import { aiFailureDetails } from '../../common/services/ai-provider';
import { structuredAIMeta } from '../../common/services/structured-ai';
import { SynthesizedAnswer } from './web-search.types';
import {
  SEARCH_ANSWER_FORMAT_PROMPT,
  formatSearchAnswer,
  searchAnswerSchema,
} from './answer-format';

/**
 * AI search fallback
 * ------------------
 * Used when the web providers return no results. The AI model answers the
 * question from its own knowledge in the same interview-answer format as the
 * daily questions: a short structured answer plus a detailed study guide.
 */

const SYSTEM_PROMPT =
  'You are an expert interview coach. Answer the user question using your own knowledge. ' +
  'Do not say that you searched the web. ' +
  SEARCH_ANSWER_FORMAT_PROMPT;

export async function synthesizeAISearch(
  userId: string,
  query: string
): Promise<SynthesizedAnswer | undefined> {
  try {
    const { result } = await structuredAIMeta({
      userId,
      purpose: 'web_search_ai_fallback',
      version: 'v2',
      system: SYSTEM_PROMPT,
      context: { question: query },
      schema: searchAnswerSchema,
      timeoutMs: 45000,
      // Own daily counter and budget, separate from other AI features.
      limitNamespace: 'search',
      dailyLimit: config.ai.searchDailyRequestLimit,
    });

    return formatSearchAnswer(result, {
      extraCaveats: [
        'This answer comes from the AI model knowledge, not live web results. Check recent facts against trusted sources.',
      ],
      confidenceFallback: 0.6,
      basedOn: [],
      generatedBy: 'ai',
      generatedAt: new Date(),
    });
  } catch (error) {
    logger.warn('AI search fallback failed', {
      module: 'search',
      operation: 'web_search_ai_fallback',
      ...aiFailureDetails(error),
    });
    return undefined;
  }
}
