'use client';

import { useEffect, useState } from 'react';
import { useAuth } from '@/components/providers/AuthProvider';
import { SignInPrompt } from '@/components/auth/SignInPrompt';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import api, { ApiResponse } from '@/lib/api';
import { PageSkeleton, SectionSkeleton } from '@/components/ui/Skeleton';
import { WebSearchResponse, RecentSearch, NoteItem } from '@/types';
import { AnswerView, AnswerShapeHint, RevealedAnswer, buildAnswerHtml } from '@/components/features/AnswerView';
import { formatDate } from '@/lib/utils';

const SUGGESTED_QUERIES = [
  'how does HashMap handle collisions internally',
  'design a rate limiter for a high traffic API',
  'SQL vs NoSQL trade-offs for a social feed',
  'two sum problem optimal solution explained',
];

const PROVIDER_LABELS: Record<string, string> = {
  tavily: 'Tavily search',
  serpapi: 'Google search',
  stackexchange: 'Stack Overflow',
  duckduckgo: 'DuckDuckGo',
  ai: 'AI answer',
  none: 'no results',
};

/** Pick the same answer-shape labels the daily questions use, based on the query. */
function answerHintForQuery(query: string): AnswerShapeHint {
  const q = ` ${query.toLowerCase()} `;
  if (/\b(code|coding|implement|implementation|algorithm|complexity|function|program|problem|leetcode|two sum|sorting|array|string|linked list|tree|graph|dynamic programming|recursion|dp)\b/.test(q)) {
    return { isCoding: true };
  }
  if (/\b(design|architecture|architect|scalab\w*|system design|distributed|rate limiter|url shortener|throughput|availability|sharding|microservices?)\b/.test(q)) {
    return { isSystemDesign: true, questionType: 'SYSTEM_DESIGN' };
  }
  if (/\b(debug\w*|incident|troubleshoot\w*|fails?|failure|memory leak|slow|latency spike|not working|production issue)\b/.test(q)) {
    return { questionType: 'DEBUGGING' };
  }
  return { questionType: 'CONCEPTUAL' };
}

function escapeNoteHtml(value: string): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Formatted HTML for a note, for both structured and older simple answers. */
function buildNoteAnswerHtml(result: WebSearchResponse): string {
  const answer = result.answer;
  if (!answer) return '';
  const hint = answerHintForQuery(result.query);
  if (answer.sections) {
    return buildAnswerHtml({ sections: answer.sections, detailed: answer.detailed }, hint);
  }
  const parts: string[] = [];
  parts.push(`<p><em>${escapeNoteHtml(hint.isCoding ? 'Coding answer' : hint.isSystemDesign ? 'Design answer' : 'Conceptual answer')}</em></p>`);
  if (answer.summary) parts.push(`<h2>Answer</h2><p>${escapeNoteHtml(answer.summary).replace(/\n/g, '<br>')}</p>`);
  if (answer.keyPoints?.length) {
    parts.push(`<h3>Key points</h3><ul>${answer.keyPoints.map((p) => `<li>${escapeNoteHtml(p)}</li>`).join('')}</ul>`);
  }
  if (answer.example) {
    parts.push(`<h3>Example</h3><pre><code>${escapeNoteHtml(answer.example)}</code></pre>`);
  }
  return `<div>${parts.join('')}</div>`;
}

function normalizeNoteQuestion(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase();
}

export default function SearchPage() {
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const [query, setQuery] = useState('');
  const [includeScrapedContent, setIncludeScrapedContent] = useState(true);
  const [result, setResult] = useState<WebSearchResponse | null>(null);
  const [recent, setRecent] = useState<RecentSearch[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savingNote, setSavingNote] = useState(false);
  const [noteSaved, setNoteSaved] = useState(false);
  const [noteMessage, setNoteMessage] = useState<string | null>(null);

  const loadRecent = async () => {
    try {
      const res = await api.get<ApiResponse<RecentSearch[]>>('/search/recent');
      setRecent(res.data.data || []);
    } catch {
      // Non-critical
    }
  };

  useEffect(() => {
    if (isAuthenticated) {
      loadRecent();
    }
  }, [isAuthenticated]);

  const runSearch = async (q: string) => {
    if (!q.trim()) return;
    setIsLoading(true);
    setError(null);
    setResult(null);
    setNoteSaved(false);
    setNoteMessage(null);
    try {
      const res = await api.post<ApiResponse<WebSearchResponse>>('/search', {
        query: q.trim(),
        includeScrapedContent,
      });
      setResult(res.data.data || null);
      loadRecent();
    } catch (err: any) {
      setError(
        err?.response?.data?.error?.message ||
          'Search failed. Check backend configuration and try again.'
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    runSearch(query);
  };

  const saveAsNote = async () => {
    if (!result?.answer || savingNote) return;
    setSavingNote(true);
    setNoteMessage(null);
    try {
      const question = result.query.trim();
      const answerHtml = buildNoteAnswerHtml(result);
      // Reuse an existing note for the same question so saves do not duplicate.
      const existingRes = await api.get<ApiResponse<NoteItem[]>>('/notes', {
        params: { q: question.slice(0, 200) },
      });
      const key = normalizeNoteQuestion(question);
      const existing = (existingRes.data.data || []).find(
        (note) => normalizeNoteQuestion(note.question) === key
      );
      if (existing) {
        await api.patch(`/notes/${existing.id}`, { question, answerHtml });
      } else {
        await api.post('/notes', { question, answerHtml });
      }
      setNoteSaved(true);
      setNoteMessage('Saved to your notes.');
    } catch (err: any) {
      setNoteSaved(false);
      setNoteMessage(err?.response?.data?.error?.message || 'Could not save the note. Try again.');
    } finally {
      setSavingNote(false);
    }
  };

  // New answers carry the same sections + detailed study guide as daily
  // questions. Older cached answers (no sections) use the simple layout below.
  const structuredAnswer: RevealedAnswer | null =
    result?.answer?.sections
      ? { sections: result.answer.sections, detailed: result.answer.detailed }
      : null;
  const answerHint = result ? answerHintForQuery(result.query) : {};

  if (!authLoading && !isAuthenticated) return <SignInPrompt pageName="web search" returnTo="/search" />;
  if (authLoading) return <PageSkeleton variant="list" label="Checking your sign-in" />;

  return (
    <div className="min-h-screen bg-brand-background">
      <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 py-10">
        <h1 className="text-3xl font-bold text-brand-primary">Search the Web</h1>
        <p className="mt-2 text-brand-textSecondary">
          Find interview questions and answers across the web — Stack Overflow,
          engineering blogs and more. Searches are logged in your day calendar.
        </p>

        {/* Search form */}
        <form onSubmit={handleSubmit} className="mt-8 space-y-4">
          <div className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="e.g. explain the CAP theorem with an example"
              className="flex-1 px-4 py-3 rounded-lg border border-brand-border bg-white text-brand-text focus:outline-none focus:ring-2 focus:ring-brand-secondary"
            />
            <Button type="submit" disabled={isLoading || !query.trim()}>
              {isLoading ? 'Searching…' : 'Search'}
            </Button>
          </div>

          <label className="flex items-center gap-2 text-sm text-brand-textSecondary">
            <input
              type="checkbox"
              checked={includeScrapedContent}
              onChange={(e) => setIncludeScrapedContent(e.target.checked)}
              className="rounded border-brand-border"
            />
            Read full pages for a better AI answer (slower)
          </label>
        </form>

        {/* Suggested queries */}
        {!result && !isLoading && recent.length === 0 && (
          <div className="mt-6 flex flex-wrap gap-2">
            {SUGGESTED_QUERIES.map((q) => (
              <button
                key={q}
                onClick={() => {
                  setQuery(q);
                  runSearch(q);
                }}
                className="px-3 py-1.5 text-sm rounded-full border border-brand-border bg-white text-brand-textSecondary hover:border-brand-secondary hover:text-brand-secondary transition-colors"
              >
                {q}
              </button>
            ))}
          </div>
        )}

        {/* Error */}
        {error && (
          <Card className="mt-8 border-red-200 bg-red-50">
            <CardContent className="p-6">
              <p className="text-red-600">{error}</p>
            </CardContent>
          </Card>
        )}

        {/* Loading */}
        {isLoading && <SectionSkeleton rows={5} className="mt-8" label="Searching the web" />}

        {/* Results */}
        {result && (
          <div className="mt-8 space-y-6">
            <div className="flex items-center gap-2 text-sm text-brand-textSecondary">
              <Badge variant={result.cached ? 'neutral' : 'primary'}>
                {result.cached ? 'cached' : 'fresh'}
              </Badge>
              <Badge variant="neutral">{PROVIDER_LABELS[result.provider] || result.provider}</Badge>
              <span>
                {result.results.length > 0
                  ? `${result.results.length} web results`
                  : result.answer
                    ? 'AI answer, no web results'
                    : 'no results'}
              </span>
            </div>

            {/* Synthesized answer */}
            {result.answer && (
              <Card className="border-brand-secondary/30 bg-brand-secondary/5">
                <CardHeader>
                  <CardTitle className="flex flex-wrap items-center justify-between gap-3">
                    <span>{result.provider === 'ai' ? 'AI answer' : 'Answer'}</span>
                    <span className="flex flex-wrap items-center gap-3">
                      <span className="text-sm font-normal text-brand-textSecondary">
                        {result.answer.generatedBy === 'ai' ? 'AI synthesized' : 'extract-based'} ·{' '}
                        {Number.isFinite(result.answer.confidence)
                          ? `${Math.round(result.answer.confidence * 100)}% confidence`
                          : 'confidence unavailable'}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant={noteSaved ? 'secondary' : 'primary'}
                        isLoading={savingNote}
                        onClick={() => void saveAsNote()}
                        title="Save this question and answer to your notes"
                      >
                        {noteSaved ? 'Saved to notes' : 'Save to notes'}
                      </Button>
                    </span>
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  {structuredAnswer ? (
                    <AnswerView answer={structuredAnswer} hint={answerHint} />
                  ) : (
                    <>
                      <p className="text-brand-text whitespace-pre-line">{result.answer.summary}</p>

                      {result.answer.keyPoints.length > 0 && (
                        <div className="mt-5">
                          <p className="text-xs font-semibold uppercase tracking-wide text-brand-textSecondary">
                            Key points
                          </p>
                          <ul className="mt-2 space-y-2">
                            {result.answer.keyPoints.map((point, i) => (
                              <li key={i} className="flex gap-2 text-sm text-brand-text">
                                <span className="text-brand-secondary">{i + 1}.</span>
                                <span>{point}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {result.answer.example && (
                        <div className="mt-5">
                          <p className="text-xs font-semibold uppercase tracking-wide text-brand-textSecondary">
                            Example
                          </p>
                          <pre className="mt-2 overflow-x-auto rounded-lg border border-brand-border bg-white p-4 text-sm text-brand-text whitespace-pre">
                            <code>{result.answer.example}</code>
                          </pre>
                        </div>
                      )}
                    </>
                  )}

                  {noteMessage && (
                    <p role="status" className="mt-4 text-xs text-brand-textSecondary">
                      {noteMessage}{' '}
                      {noteSaved && (
                        <a href="/notes#my-notes" className="text-brand-secondary hover:underline">
                          Open notes
                        </a>
                      )}
                    </p>
                  )}

                  {result.answer.caveats.length > 0 && (
                    <div className="mt-5">
                      <p className="text-xs font-semibold uppercase tracking-wide text-brand-textSecondary">
                        Notes
                      </p>
                      <div className="mt-2 space-y-1 text-xs text-brand-textSecondary">
                        {result.answer.caveats.map((c, i) => (
                          <p key={i}>⚠ {c}</p>
                        ))}
                      </div>
                    </div>
                  )}

                  {result.answer.basedOn.length > 0 && (
                    <div className="mt-5">
                      <p className="text-xs font-semibold uppercase tracking-wide text-brand-textSecondary">
                        Sources
                      </p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {result.answer.basedOn.map((url, i) => (
                          <a
                            key={i}
                            href={url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-xs text-brand-secondary hover:underline max-w-xs truncate"
                          >
                            {url}
                          </a>
                        ))}
                      </div>
                    </div>
                  )}

                  {(result.answer.followUps?.length ?? 0) > 0 && (
                    <div className="mt-5">
                      <p className="text-xs font-semibold uppercase tracking-wide text-brand-textSecondary">
                        Related questions
                      </p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {result.answer.followUps!.map((followUp, i) => (
                          <button
                            key={i}
                            onClick={() => {
                              setQuery(followUp);
                              runSearch(followUp);
                            }}
                            className="px-3 py-1.5 text-sm rounded-full border border-brand-border bg-white text-brand-textSecondary hover:border-brand-secondary hover:text-brand-secondary transition-colors"
                          >
                            {followUp}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            )}

            {/* Empty state */}
            {result.results.length === 0 && !result.answer && (
              <Card>
                <CardContent className="p-6">
                  <p className="text-brand-text">
                    No answer found for “{result.query}”. The AI service is
                    unavailable or the daily AI limit is reached. Try again
                    later or make the query more specific.
                  </p>
                </CardContent>
              </Card>
            )}

            {/* Raw results */}
            {result.results.length > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle>Web results</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="space-y-4">
                    {result.results.map((r, i) => (
                      <div key={i} className="border-b border-brand-border last:border-0 pb-4 last:pb-0">
                        <a
                          href={r.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-medium text-brand-secondary hover:underline"
                        >
                          {r.title || r.url}
                        </a>
                        <p className="text-xs text-brand-textSecondary mt-0.5">{r.source}</p>
                        {r.snippet && (
                          <p className="text-sm text-brand-text mt-1">{r.snippet}</p>
                        )}
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}
          </div>
        )}

        {/* Recent searches */}
        {recent.length > 0 && !isLoading && (
          <div className="mt-12">
            <h2 className="text-lg font-semibold text-brand-primary mb-3">Recent searches</h2>
            <div className="flex flex-wrap gap-2">
              {recent.map((s, i) => (
                <button
                  key={i}
                  onClick={() => {
                    setQuery(s.query);
                    runSearch(s.query);
                  }}
                  className="px-3 py-1.5 text-sm rounded-full border border-brand-border bg-white text-brand-textSecondary hover:border-brand-secondary hover:text-brand-secondary transition-colors"
                  title={`${s.resultCount} results · ${formatDate(s.fetchedAt)}`}
                >
                  {s.query}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
