import mongoose from 'mongoose';
import config from '../../config';
import logger from '../../config/logger';
import { SearchCache } from './search-cache.model';
import { runWebSearch, scrapePage } from './search-providers';
import { synthesizeAnswer } from './answer-synthesis';
import { synthesizeAISearch } from './ai-search';
import {
  WebSearchResponse,
  SearchResult,
  ExtractedPageContent,
  SynthesizedAnswer,
  SearchAnswerSections,
  SearchAnswerDetailed,
} from './web-search.types';
import { recordQuestionInDailyCalendar } from '../calendar/calendar.service';

/**
 * Web search service
 * ------------------
 * Orchestrates: cache lookup -> provider search -> page scraping (as needed)
 * -> optional AI synthesis -> persist to cache -> record in the user's daily
 * calendar so searches appear on the day they were made.
 */

export const webSearchService = {
  /**
   * Search the web for Q&A material. Results are cached per user/query and
   * optionally deepened with scraped page content + AI synthesis.
   */
  async search(params: {
    userId: string;
    query: string;
    limit?: number;
    includeScrapedContent?: boolean;
    noCache?: boolean;
    recordInCalendar?: boolean;
  }): Promise<WebSearchResponse> {
    const {
      userId,
      query,
      limit = config.search.maxResults,
      includeScrapedContent = false,
      noCache = false,
      recordInCalendar = true,
    } = params;

    const normalizedQuery = SearchCache.normalizeQuery(query);

    // 1. Fresh cache hit? Ignore empty cached results so a failed search
    //    never sticks for the whole cache window.
    if (!noCache) {
      const cached = await SearchCache.findFreshForUser(
        new mongoose.Types.ObjectId(userId),
        normalizedQuery,
        config.search.cacheTtlHours
      );
      const cachedResults = (cached?.results || []) as unknown as SearchResult[];
      const cachedAnswer = normalizeAnswer(cached?.answer as WebSearchResponse['answer']);
      if (cached && (cachedResults.length > 0 || cachedAnswer)) {
        await SearchCache.recordUsage(cached._id);
        logger.info('Search served from cache', { userId, query, cachedAt: cached.fetchedAt });

        return {
          query,
          provider: cached.provider,
          cached: true,
          fetchedAt: cached.fetchedAt,
          results: cachedResults,
          pages: includeScrapedContent
            ? (cached.pages as unknown as ExtractedPageContent[])
            : [],
          answer: cachedAnswer,
        };
      }
    }

    // 2. Run the search across providers
    let { provider, results } = await runWebSearch(query, limit);

    // 2b. No web results? Ask the AI model directly so the user still gets
    //     a structured answer. The provider becomes 'ai'.
    let aiDirectAnswer: SynthesizedAnswer | undefined;
    if (provider === 'none' || results.length === 0) {
      aiDirectAnswer = await synthesizeAISearch(userId, query);
      if (aiDirectAnswer) {
        provider = 'ai';
        results = [];
      }
    }

    // 3. Scrape top pages when requested
    let pages: ExtractedPageContent[] = [];
    if (includeScrapedContent && provider !== 'none' && provider !== 'ai') {
      const targets = results.slice(0, config.search.maxScrapedPages).map((r) => r.url).filter(Boolean);
      const settled = await Promise.allSettled(targets.map((url) => scrapePage(url)));
      pages = settled.map((s, i) =>
        s.status === 'fulfilled'
          ? s.value
          : { url: targets[i], content: '', fetchedAt: new Date(), error: 'Scrape failed' }
      );
    }

    // 4. Synthesize answer (AI when configured, heuristic otherwise)
    const answer = aiDirectAnswer
      ? aiDirectAnswer
      : provider === 'none' || results.length === 0
        ? undefined
        : await synthesizeAnswer(query, results, pages);

    // 5. Persist to cache (only non-empty results or a direct AI answer,
    //    so failures are retried)
    if (results.length > 0 || answer) {
      const expiresAt = new Date(Date.now() + config.search.cacheTtlHours * 60 * 60 * 1000);
      try {
        await SearchCache.updateOne(
          { userId: new mongoose.Types.ObjectId(userId), normalizedQuery },
          {
            $set: {
              query,
              provider,
              fetchedAt: new Date(),
              expiresAt,
              results,
              pages,
              answer,
            },
          },
          { upsert: true }
        );
      } catch (err) {
        // Cache write failures must not break the search itself
        logger.warn('Failed to persist search cache', { error: (err as Error).message });
      }
    }

    // 6. Record the search in the user's daily calendar record
    if (recordInCalendar) {
      try {
        await recordQuestionInDailyCalendar(userId, {
          type: 'search',
          title: query,
          ...(answer?.summary ? { answer: answer.summary.slice(0, 500) } : {}),
          sourceUrls: results.slice(0, 3).map((r) => r.url).filter(Boolean),
          count: 1,
          metadata: {
            provider,
            resultCount: results.length,
            ...(answer ? { confidence: answer.confidence } : {}),
          },
        });
      } catch (err) {
        logger.warn('Failed to record search in daily calendar', {
          error: (err as Error).message,
        });
      }
    }

    logger.info('Web search completed', {
      userId,
      query,
      provider,
      resultCount: results.length,
      scrapedPages: pages.length,
      synthesized: !!answer,
    });

    return {
      query,
      provider,
      cached: false,
      fetchedAt: new Date(),
      results,
      pages,
      answer: normalizeAnswer(answer),
    };
  },

  /** Recent distinct searches for a user (from the cache collection). */
  async recentSearches(userId: string, limit = 10) {
    const docs = await SearchCache.recentSearches(new mongoose.Types.ObjectId(userId), limit);
    return docs.map((d) => ({
      query: d.query,
      provider: d.provider,
      fetchedAt: d.fetchedAt,
      resultCount: d.results?.length || 0,
      hasAnswer: !!d.answer?.summary,
      usageCount: d.usageCount,
    }));
  },
};

/** Drop broken cached answers and make sure confidence is a valid 0..1 number. */
function normalizeAnswer(answer?: WebSearchResponse['answer']): WebSearchResponse['answer'] {
  if (!answer || !String(answer.summary || '').trim()) return undefined;
  const raw = Number(answer.confidence);
  const sections = normalizeSections((answer as any).sections);
  const detailed = normalizeDetailed((answer as any).detailed);
  return {
    ...answer,
    keyPoints: Array.isArray(answer.keyPoints) ? answer.keyPoints : [],
    example:
      typeof answer.example === 'string' && answer.example.trim()
        ? answer.example.trim()
        : undefined,
    followUps: Array.isArray(answer.followUps) ? answer.followUps : [],
    caveats: Array.isArray(answer.caveats) ? answer.caveats : [],
    basedOn: Array.isArray(answer.basedOn) ? answer.basedOn : [],
    confidence: Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 0.5,
    ...(sections ? { sections } : {}),
    ...(detailed ? { detailed } : {}),
  };
}

function cleanText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function cleanList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).map((v) => v.trim())
    : [];
}

function normalizeSections(value: any): SearchAnswerSections | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const sections: SearchAnswerSections = {
    direct: cleanText(value.direct),
    questionFocus: cleanText(value.questionFocus),
    why: cleanText(value.why),
    how: cleanText(value.how),
    example: cleanText(value.example),
    tradeOff: cleanText(value.tradeOff),
    summary: cleanText(value.summary),
  };
  if (!sections.direct && !sections.summary) return undefined;
  sections.direct = sections.direct || sections.summary;
  sections.summary = sections.summary || sections.direct;
  return sections;
}

function normalizeDetailed(value: any): SearchAnswerDetailed | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const detailed: SearchAnswerDetailed = {
    overview: cleanText(value.overview),
    keyPoints: cleanList(value.keyPoints),
    algorithmOrApproach: cleanText(value.algorithmOrApproach),
    complexity: cleanText(value.complexity),
    codeSketch: cleanText(value.codeSketch) || undefined,
    edgeCases: cleanList(value.edgeCases),
    commonMistakes: cleanList(value.commonMistakes),
    whyItMatters: cleanText(value.whyItMatters),
    followUpQuestions: cleanList(value.followUpQuestions),
    summary: cleanText(value.summary),
  };
  const hasContent =
    detailed.overview ||
    detailed.keyPoints.length > 0 ||
    detailed.algorithmOrApproach ||
    detailed.complexity ||
    detailed.codeSketch ||
    detailed.edgeCases.length > 0 ||
    detailed.commonMistakes.length > 0 ||
    detailed.whyItMatters ||
    detailed.followUpQuestions.length > 0;
  return hasContent ? detailed : undefined;
}

export default webSearchService;
