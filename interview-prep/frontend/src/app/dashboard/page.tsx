'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { useAuth } from '@/components/providers/AuthProvider';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Progress } from '@/components/ui/Progress';
import api, { logQuestionGenerationError } from '@/lib/api';
import { Session, Analytics } from '@/types';
import { formatDate, formatTime, calculateProgress, cn, truncate } from '@/lib/utils';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { SignInPrompt } from '@/components/auth/SignInPrompt';
import { TopicAnalytics } from '@/components/features/TopicAnalytics';
import { SaveQuestionButton } from '@/components/features/SaveQuestionButton';
import { PageSkeleton, SectionSkeleton, Skeleton } from '@/components/ui/Skeleton';

// Tracker and planner open on demand, so keep their code out of the first load.
const TrackerSection = dynamic(
  () => import('@/components/tracker/TrackerSection').then((m) => m.TrackerSection),
  { loading: () => <SectionSkeleton rows={4} label="Loading daily tracker" /> },
);
const PlannerSection = dynamic(
  () => import('@/components/planner/PlannerSection').then((m) => m.PlannerSection),
  { loading: () => <SectionSkeleton rows={4} label="Loading monthly planner" /> },
);
const SectionQuestionsPanel = dynamic(
  () => import('@/components/features/SectionQuestionsPanel').then((m) => m.SectionQuestionsPanel),
  { loading: () => <SectionSkeleton rows={3} label="Loading category questions" /> },
);

type SectionType = 'technical' | 'system_design' | 'coding' | 'project';
const COMPLETED_STATUSES: string[] = ['answered', 'reviewed', 'skipped'];
const SECTION_CARDS: Array<{ type: SectionType; label: string; iconClass: string; iconPath: string }> = [
  { type: 'technical', label: 'Technical', iconClass: 'text-brand-secondary', iconPath: 'M10 20l4-16m4 4l4 4-4 4M6 16l-4-4 4-4' },
  { type: 'system_design', label: 'System Design', iconClass: 'text-pink-600', iconPath: 'M4 5a1 1 0 011-1h14a1 1 0 011 1v2a1 1 0 01-1 1H5a1 1 0 01-1-1V5zM4 13a1 1 0 011-1h6a1 1 0 011 1v6a1 1 0 01-1 1H5a1 1 0 01-1-1v-6zM16 13a1 1 0 011-1h2a1 1 0 011 1v6a1 1 0 01-1 1h-2a1 1 0 01-1-1v-6z' },
  { type: 'coding', label: 'Coding', iconClass: 'text-cyan-600', iconPath: 'M10 20l4-16m4 4l4 4-4 4M6 16l-4-4 4-4' },
  { type: 'project', label: 'Project Interview', iconClass: 'text-indigo-600', iconPath: 'M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z' },
];

export default function DashboardPage() {
  const router = useRouter();
  const { isAuthenticated, user, isLoading: authLoading } = useAuth();
  const [session, setSession] = useState<Session | null>(null);
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(true);
  const [dashboardError, setDashboardError] = useState<string | null>(null);
  const [regenerating, setRegenerating] = useState(false);
  const [retryingGeneration, setRetryingGeneration] = useState(false);
  const [regenNote, setRegenNote] = useState<string | null>(null);
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({});
  const [openSection, setOpenSection] = useState<SectionType | null>(null);
  const [dashboardPanels, setDashboardPanels] = useState({ today: true, tracker: true, planner: false });
  const [mountedPanels, setMountedPanels] = useState({ tracker: false, planner: false });
  const togglePanel = (panel: keyof typeof dashboardPanels) => {
    if (panel === 'tracker' || panel === 'planner') {
      setMountedPanels((current) => ({ ...current, [panel]: true }));
    }
    setDashboardPanels((current) => ({ ...current, [panel]: !current[panel] }));
  };

  const generating = session?.generationState === 'generating';

  const sectionsFor = (type: SectionType) =>
    (session?.sections ?? []).filter((section) => section.type === type);

  // Card values come from the same questions the panel shows, so a completed
  // question updates the count, percentage and bar together.
  const sectionGroups = (type: SectionType) => {
    const sections = sectionsFor(type);
    const questions = sections.flatMap((section) => section.questions ?? []);
    const total = questions.length || sections.reduce((sum, section) => sum + (section.totalQuestions || 0), 0);
    const completed = questions.length
      ? questions.filter((q) => COMPLETED_STATUSES.includes(q.status)).length
      : sections.reduce((sum, section) => sum + (section.completedQuestions || 0), 0);
    const topics = [...new Set(sections
      .map((section) => section.topic || section.questions?.[0]?.topic)
      .filter((topic): topic is string => Boolean(topic)))];
    return { total, completed, topics };
  };

  const handleQuestionCompleted = (sectionId: string, questionId: string, status: string) => {
    setSession((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        sections: prev.sections.map((section) => {
          if (section.id !== sectionId) return section;
          const questions = section.questions.map((question) =>
            question.id === questionId ? { ...question, status: status as typeof question.status } : question);
          const completedQuestions = questions.filter((q) => COMPLETED_STATUSES.includes(q.status)).length;
          return {
            ...section,
            questions,
            completedQuestions,
            status: completedQuestions >= section.totalQuestions && section.totalQuestions > 0 ? 'completed' : section.status,
          };
        }),
      };
    });
    api.get('/sessions/today')
      .then((response) => setSession(response.data.data))
      .catch(() => undefined);
  };

  const retryGeneration = async () => {
    if (retryingGeneration) return;
    setRetryingGeneration(true);
    setSessionError(null);
    try {
      // Start again in the background; the page shows the generating state and
      // polls until the questions are ready.
      await api.post('/sessions/generate', { background: true });
      const sessionRes = await api.get('/sessions/today');
      setSession(sessionRes.data.data);
    } catch (error: any) {
      setSessionError(error?.response?.data?.error?.message || error?.response?.data?.message
        || 'Could not start question generation. Try again in a moment.');
    } finally {
      setRetryingGeneration(false);
    }
  };

  const regenerateToday = async () => {
    if (regenerating || sessionLoading || generating) return;
    setRegenerating(true);
    setRegenNote(null);
    setSessionError(null);
    try {
      const res = await api.post('/sessions/today/regenerate');
      const sessionRes = await api.get('/sessions/today');
      setSession(sessionRes.data.data);
      setRegenNote(
        (res.data?.data?.totalQuestions ?? 0) === 0
          ? res.data?.data?.generationMessage || 'No new questions were generated.'
          : `Fresh set ready — ${res.data.data.totalQuestions} question${res.data.data.totalQuestions === 1 ? '' : 's'} for today.`,
      );
    } catch (error: any) {
      setRegenNote(error?.response?.data?.error?.message || error?.response?.data?.message
        || 'Could not regenerate. Try again in a moment.');
    } finally {
      setRegenerating(false);
    }
  };

  useEffect(() => {
    if (authLoading) return;
    if (!isAuthenticated) return;

    let cancelled = false;
    const fetchData = async () => {
      try {
        const profileRes = await api.get('/profile/onboarding');
        if (cancelled) return;
        const { profile, resume } = profileRes.data.data;
        const activeResumeProfileId = resume?.profile?._id;
        const profileResumeChanged = activeResumeProfileId && profile?.resumeProfileId
          && String(activeResumeProfileId) !== String(profile.resumeProfileId);
        if (!profile?.onboardingCompleted || profileResumeChanged) {
          router.replace('/onboarding');
          return;
        }

        // The first session of the day may require AI generation. Show the dashboard
        // while that request runs so the tracker and other controls stay available.
        setIsLoading(false);
        api.get('/analytics/overview')
          .then((response) => { if (!cancelled) setAnalytics(response.data.data); })
          .catch((error) => { console.error('Failed to fetch dashboard analytics:', error); })
          .finally(() => { if (!cancelled) setAnalyticsLoading(false); });
        api.get('/sessions/today')
          .then((response) => { if (!cancelled) setSession(response.data.data); })
          .catch((error) => {
            console.error("Failed to fetch today's session:", error);
            if (!cancelled) setSessionError("Today's questions could not be loaded. Reload the page to try again.");
          })
          .finally(() => { if (!cancelled) setSessionLoading(false); });
      } catch (error) {
        console.error('Failed to check dashboard profile:', error);
        if (!cancelled) {
          setDashboardError('Your dashboard could not be loaded. Reload the page to try again.');
          setSessionLoading(false);
          setAnalyticsLoading(false);
          setIsLoading(false);
        }
      }
    };

    fetchData();
    return () => { cancelled = true; };
  }, [isAuthenticated, authLoading, router]);

  // The first visit of the day returns at once in the 'generating' state.
  // Poll until the questions are ready, then the page shows them without a reload.
  useEffect(() => {
    if (!generating) return;
    let cancelled = false;
    const timer = setInterval(() => {
      api.get('/sessions/today')
        .then((response) => { if (!cancelled) setSession(response.data.data); })
        .catch((error) => { console.error("Failed to refresh today's session:", error); });
    }, 5000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [generating]);

  if (authLoading) return <PageSkeleton variant="dashboard" label="Checking your sign-in" />;
  if (!isAuthenticated) return <SignInPrompt pageName="your dashboard" returnTo="/dashboard" />;

  if (isLoading) {
    return <PageSkeleton variant="dashboard" label="Loading your dashboard" />;
  }

  return (
    <div className="min-h-screen min-w-0 overflow-x-hidden bg-brand-background">
      {/* Header */}
      <div className="bg-white border-b border-brand-border">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-8">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
                <h1 className="break-words text-3xl font-bold text-brand-primary">
                Welcome back, {user?.name}!
              </h1>
              <p className="mt-1 text-brand-textSecondary">
                {session?.userDayNumber
                  ? `Day ${session.userDayNumber} of your interview preparation`
                  : sessionLoading ? 'Preparing today’s session…' : 'Get started with your first session'}
              </p>
            </div>

              <div className="flex min-w-0 flex-wrap items-center gap-3">
              <Button
                variant="secondary"
                onClick={regenerateToday}
                disabled={regenerating || sessionLoading || generating}
                title="Replace today's unanswered questions with a fresh set built from your current settings. Answered and skipped questions are kept."
              >
                {regenerating ? 'Generating fresh set…' : 'Generate fresh questions'}
              </Button>
              {session?.userDayNumber && (
                <Link href="/sessions/today">
                  <button className="inline-flex items-center px-6 py-3 text-base font-medium rounded-lg bg-brand-secondary text-white hover:bg-brand-secondary/90 transition-colors shadow-sm">
                    Continue to practice
                    <svg className="ml-2 w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7l5 5m0 0l-5 5m5-5H6" />
                    </svg>
                  </button>
                </Link>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-8">
        <p className="mb-6 flex flex-wrap gap-4"><Link href="/onboarding" className="text-blue-700 underline">Review resume, goals and daily plan</Link><Link href="/job-preparation" className="text-blue-700 underline">Prepare for a job</Link></p>
        {user?.role === 'admin' && <p className="mb-4"><Link className="text-blue-700 underline" href="/admin/feedback">Review evaluation feedback</Link></p>}
        <TopicAnalytics />
        {dashboardError && <p role="alert" className="mb-6 text-sm text-red-600">{dashboardError}</p>}
        {/* Stats Grid */}
        <div className="grid min-w-0 gap-6 lg:grid-cols-2 xl:grid-cols-4 mb-8">
          <Card>
            <CardContent className="p-6">
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 rounded-lg bg-brand-secondary/10 flex items-center justify-center">
                  <svg className="w-6 h-6 text-brand-secondary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
                  </svg>
                </div>
                <div>
                  <p className="text-sm text-brand-textSecondary">Today&apos;s Progress</p>
                  <p className="text-2xl font-bold text-brand-primary">
                    {sessionLoading ? 'Preparing…' : generating ? 'Generating…' : `${session?.completedQuestions ?? 0} / ${session?.totalQuestions ?? 0} reviewed`}
                  </p>
                </div>
              </div>
              <Progress
                value={session?.completedQuestions ?? 0}
                max={session?.totalQuestions ?? 1}
                className="mt-4"
              />
              <div className="mt-4 flex items-center justify-between gap-2">
                <button
                  onClick={regenerateToday}
                  disabled={regenerating || sessionLoading || generating}
                  title="Replace unanswered questions with a fresh set from your current settings. Answered and skipped questions stay."
                  className="inline-flex items-center px-3 py-1.5 text-sm font-medium rounded-lg border border-brand-border text-brand-text hover:bg-brand-primary/5 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {regenerating ? 'Regenerating…' : 'Regenerate fresh set'}
                </button>
                <Link href="/settings" className="text-xs text-brand-textSecondary hover:text-brand-primary underline underline-offset-2">
                  Change question count
                </Link>
              </div>
              {regenNote && (
                <p className="mt-2 text-xs text-brand-textSecondary break-words">{regenNote}</p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-6">
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 rounded-lg bg-emerald-100 flex items-center justify-center">
                  <svg className="w-6 h-6 text-emerald-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                </div>
                <div>
                  <p className="text-sm text-brand-textSecondary">Current Streak</p>
                  <p className="text-2xl font-bold text-brand-primary">
                    {analyticsLoading ? <Skeleton className="h-7 w-20" /> : `${analytics?.currentStreak || 0} days`}
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-6">
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 rounded-lg bg-amber-100 flex items-center justify-center">
                  <svg className="w-6 h-6 text-amber-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L4.082 16.5c-.77.833.192 2.5 1.732 2.5z" />
                  </svg>
                </div>
                <div>
                  <p className="text-sm text-brand-textSecondary">Average Score</p>
                  <p className="text-2xl font-bold text-brand-primary">
                    {analyticsLoading ? <Skeleton className="h-7 w-16" /> : `${(analytics?.averageScore || 0) * 100}%`}</p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-6">
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 rounded-lg bg-rose-100 flex items-center justify-center">
                  <svg className="w-6 h-6 text-rose-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L4.082 16.5c-.77.833.192 2.5 1.732 2.5z" />
                  </svg>
                </div>
                <div>
                  <p className="text-sm text-brand-textSecondary">Due for Revision</p>
                  <p className="text-2xl font-bold text-brand-primary">
                    {analyticsLoading ? <Skeleton className="h-7 w-12" /> : (analytics?.revisionProgress?.dueRevisions || 0)}
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="mb-4 overflow-hidden rounded-xl border border-brand-border bg-white shadow-sm">
          <button type="button" className="flex w-full items-center justify-between gap-3 px-4 py-4 text-left sm:px-6" aria-expanded={dashboardPanels.today} onClick={() => togglePanel('today')}>
            <span><span className="block text-lg font-semibold text-brand-primary">Today</span><span className="block text-sm text-brand-textSecondary">Your session progress and question sections</span></span>
            <span className="shrink-0 text-xl text-brand-textSecondary" aria-hidden="true">{dashboardPanels.today ? '−' : '+'}</span>
          </button>
        </div>
        <div hidden={!dashboardPanels.today} className="min-w-0">
        {sessionLoading && <p role="status" className="mb-6 text-sm text-brand-textSecondary">Preparing today’s questions. Your tracker and planner are ready below.</p>}
        {sessionError && <p role="alert" className="mb-6 text-sm text-red-600">{sessionError}</p>}
        {generating && (
          <p role="status" className="mb-6 rounded-lg border border-brand-border bg-white p-4 text-sm text-brand-textSecondary">
            Generating today’s questions with AI. This usually takes less than a minute. This page updates automatically when they are ready.
          </p>
        )}
        {session?.generationState === 'failed' && (
          <div role="alert" className="mb-6 rounded-lg border border-red-200 bg-red-50 p-4">
            <p className="text-sm font-semibold text-red-700">Today’s questions could not be generated</p>
            <p className="mt-1 text-sm text-red-600">
              {session.generationMessage || 'Generation failed. Check your AI provider settings, then retry.'}
            </p>
            <Button className="mt-3" size="sm" onClick={retryGeneration} isLoading={retryingGeneration}>
              Retry generation
            </Button>
          </div>
        )}
        {/* Session Overview */}
        {session && (
          <>
            <div className="grid min-w-0 gap-6 lg:grid-cols-2 xl:grid-cols-4 mb-6">
              {SECTION_CARDS.map((card) => {
                const { total, completed, topics } = sectionGroups(card.type);
                const percent = calculateProgress(completed, total);
                const open = openSection === card.type;
                return (
                  <Card key={card.type} className={cn('transition-colors', open ? 'border-brand-secondary ring-2 ring-brand-secondary/30' : 'hover:border-brand-secondary/60')}>
                    <button
                      type="button"
                      onClick={() => setOpenSection(open ? null : card.type)}
                      aria-expanded={open}
                      aria-controls={open ? 'section-questions-panel' : undefined}
                      className="block w-full rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-secondary"
                    >
                      <CardHeader>
                        <CardTitle className="flex items-center gap-2">
                          <svg className={`w-5 h-5 ${card.iconClass}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={card.iconPath} />
                          </svg>
                          {card.label}
                        </CardTitle>
                      </CardHeader>
                      <CardContent>
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-lg font-semibold text-brand-primary">
                            {completed} / {total}
                          </span>
                          <span className="text-sm text-brand-textSecondary">{percent}%</span>
                        </div>
                        <Progress
                          value={completed}
                          max={Math.max(total, 1)}
                          variant={total > 0 && completed >= total ? 'success' : 'default'}
                        />
                        {card.type === 'technical' && topics.length > 0 && (
                          <p className="mt-2 text-sm text-brand-textSecondary">Topic: {topics.join(', ')}</p>
                        )}
                        {card.type === 'project' && topics.length > 0 && (
                          <p className="mt-2 text-sm text-brand-textSecondary line-clamp-2">{topics.join(', ')}</p>
                        )}
                        <p className="mt-2 text-xs font-medium text-brand-secondary">{open ? 'Hide questions' : 'View questions'}</p>
                      </CardContent>
                    </button>
                  </Card>
                );
              })}
            </div>
            {openSection && (
              <SectionQuestionsPanel
                title={SECTION_CARDS.find((card) => card.type === openSection)?.label || ''}
                sections={sectionsFor(openSection)}
                sessionId={session.sessionId}
                onClose={() => setOpenSection(null)}
                onQuestionCompleted={handleQuestionCompleted}
              />
            )}
          </>
        )}

        </div>

        <div className="mb-4 overflow-hidden rounded-xl border border-brand-border bg-white shadow-sm">
          <button type="button" className="flex w-full items-center justify-between gap-3 px-4 py-4 text-left sm:px-6" aria-expanded={dashboardPanels.tracker} onClick={() => togglePanel('tracker')}>
            <span><span className="block text-lg font-semibold text-brand-primary">Daily tracker</span><span className="block text-sm text-brand-textSecondary">Track your custom daily targets</span></span>
            <span className="shrink-0 text-xl text-brand-textSecondary" aria-hidden="true">{dashboardPanels.tracker ? '−' : '+'}</span>
          </button>
        </div>
        {mountedPanels.tracker && (
          <div hidden={!dashboardPanels.tracker} className="min-w-0"><TrackerSection /></div>
        )}

        <div className="mb-4 overflow-hidden rounded-xl border border-brand-border bg-white shadow-sm">
          <button type="button" className="flex w-full items-center justify-between gap-3 px-4 py-4 text-left sm:px-6" aria-expanded={dashboardPanels.planner} onClick={() => togglePanel('planner')}>
            <span><span className="block text-lg font-semibold text-brand-primary">Monthly planner</span><span className="block text-sm text-brand-textSecondary">Review and manage weekly goals</span></span>
            <span className="shrink-0 text-xl text-brand-textSecondary" aria-hidden="true">{dashboardPanels.planner ? '−' : '+'}</span>
          </button>
        </div>
        {mountedPanels.planner && (
          <div hidden={!dashboardPanels.planner} className="min-w-0"><PlannerSection /></div>
        )}

        {/* Session Sections */}
        {(session?.sections?.length ?? 0) > 0 && (
          <div hidden={!dashboardPanels.today} className="mb-8 min-w-0">
            <h2 className="text-xl font-semibold text-brand-primary mb-4">Today&apos;s Sections</h2>
            <div className="grid min-w-0 gap-6 md:grid-cols-2">
              {(session?.sections ?? []).map((section) => {
                const isExpanded = !!expandedSections[section.id];
                const visibleQuestions = isExpanded ? section.questions : section.questions.slice(0, 3);
                return (
                <Card key={section.id} className={cn(
                  'card-hover',
                  'min-w-0 max-w-full overflow-hidden',
                  section.status === 'completed' && 'border-emerald-200',
                  section.status === 'in_progress' && 'border-brand-secondary'
                )}>
                  <CardContent className="p-6">
                    <div className="flex min-w-0 items-start justify-between gap-3 mb-4">
                      <div className="min-w-0">
                        <button
                          type="button"
                          className="text-left text-lg font-semibold text-brand-primary hover:text-brand-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-secondary rounded"
                          aria-expanded={isExpanded}
                          aria-controls={`section-questions-${section.id}`}
                          onClick={() => setExpandedSections((current) => ({ ...current, [section.id]: !current[section.id] }))}
                        >
                          {section.title}
                        </button>
                        {section.description && (
                          <p className="text-sm text-brand-textSecondary">{section.description}</p>
                        )}
                      </div>
                      <Badge variant={
                        section.status === 'completed' ? 'success' :
                        section.status === 'in_progress' ? 'primary' : 'neutral'
                      }>
                        {section.status}
                      </Badge>
                    </div>

                    <div className="flex min-w-0 flex-wrap items-center gap-4 mb-4">
                      <div className="flex items-center gap-1">
                        <svg className="w-4 h-4 text-brand-textSecondary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                        </svg>
                        <span className="text-sm text-brand-primary">{section.completedQuestions}</span>
                        <span className="text-sm text-brand-textSecondary">/ {section.totalQuestions}</span>
                      </div>
                      {section.topic && (
                        <span className="text-sm text-brand-textSecondary">
                          {section.topic}
                        </span>
                      )}
                    </div>

                    <Progress
                      value={section.completedQuestions}
                      max={Math.max(section.totalQuestions, 1)}
                      variant={section.status === 'completed' ? 'success' : 'default'}
                    />

                    {section.questions && section.questions.length > 0 && (
                      <div id={`section-questions-${section.id}`} className="mt-4 min-w-0 space-y-2">
                        {visibleQuestions.map((question) => (
                          <div
                            key={question.id}
                            className="flex min-w-0 items-start gap-2 border-b border-brand-border px-1 py-2"
                          >
                            <button
                              type="button"
                              className="flex min-w-0 flex-1 items-start justify-between gap-2 overflow-hidden rounded text-left hover:bg-brand-background/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-secondary"
                              onClick={() => router.push(`/sessions/today?questionId=${encodeURIComponent(question.id)}`)}
                              aria-label={`Open question: ${question.question}`}
                            >
                              <div className="flex min-w-0 flex-1 items-start gap-2">
                                <span className={cn(
                                  'w-2 h-2 rounded-full',
                                  question.status === 'answered' ? 'bg-emerald-500' :
                                  question.status === 'pending' ? 'bg-brand-border' :
                                  'bg-amber-500'
                                )} />
                                <span className="min-w-0 break-words text-sm text-brand-text">
                                  {truncate(question.question, 60)}
                                </span>
                              </div>
                              {question.finalScore !== undefined && (
                                <span className="shrink-0 text-sm font-medium text-brand-primary">
                                  {Math.round(question.finalScore * 100)}%
                                </span>
                              )}
                            </button>
                            <SaveQuestionButton
                              className="shrink-0"
                              question={{
                                question: question.question,
                                topic: question.topic,
                                subtopic: question.subtopic,
                                difficulty: question.difficulty,
                                questionType: question.questionType,
                                isCoding: question.isCoding,
                                isSystemDesign: question.isSystemDesign,
                                isProjectInterview: question.isProjectInterview,
                                questionId: question.id,
                                source: session ? { kind: 'session', sessionId: session.sessionId, questionId: question.id } : undefined,
                              }}
                            />
                          </div>
                        ))}
                        {section.questions.length > 3 && (
                          <button
                            type="button"
                            className="w-full text-sm text-brand-textSecondary text-center pt-2 hover:text-brand-secondary"
                            aria-expanded={isExpanded}
                            onClick={() => setExpandedSections((current) => ({ ...current, [section.id]: !current[section.id] }))}
                          >
                            {isExpanded ? 'Show fewer questions' : `+${section.questions.length - 3} more questions`}
                          </button>
                        )}
                      </div>
                    )}
                  </CardContent>
                </Card>
              );})}
            </div>
          </div>
        )}

        {/* Topic Rationale */}
        {session?.topicSelectionRationale && (
          <Card hidden={!dashboardPanels.today} className="mb-8 min-w-0 overflow-hidden bg-brand-secondary/5 border-brand-secondary/20">
            <CardContent className="p-6">
              <h3 className="text-lg font-semibold text-brand-primary mb-3">
                Why this topic today?
              </h3>
              <div className="flex flex-wrap gap-4 text-sm">
                {session.topicSelectionRationale.resumeRelevance && (
                  <Badge variant="primary">Resume relevance</Badge>
                )}
                {session.topicSelectionRationale.weakArea && (
                  <Badge variant="warning">Weak area detected</Badge>
                )}
                {session.topicSelectionRationale.marketRelevance && (
                  <Badge variant="neutral">Market relevance</Badge>
                )}
                {session.topicSelectionRationale.coverageGap && (
                  <Badge variant="success">Coverage gap</Badge>
                )}
              </div>
              <p className="mt-3 text-brand-textSecondary">
                {session.topicSelectionRationale.reason}
              </p>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
