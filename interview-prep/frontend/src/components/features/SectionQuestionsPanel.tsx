'use client';

import { useMemo, useState } from 'react';
import api from '@/lib/api';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { AnswerView, RevealedAnswer } from '@/components/features/AnswerView';
import { SaveQuestionButton } from '@/components/features/SaveQuestionButton';

export interface SectionPanelQuestion {
  id: string;
  question: string;
  topic?: string;
  subtopic?: string;
  concepts?: string[];
  difficulty?: string;
  questionType?: string;
  isCoding?: boolean;
  isSystemDesign?: boolean;
  isProjectInterview?: boolean;
  status: string;
  finalScore?: number;
}

export interface SectionPanelSection {
  id: string;
  type: string;
  title: string;
  topic?: string;
  notes?: string;
  questions?: SectionPanelQuestion[];
}

const COMPLETED_STATUSES = ['answered', 'reviewed', 'skipped'];

/** Questions are grouped by topic: technical topic, design topic, DSA topic or project name. */
function groupLabel(section: SectionPanelSection, question: SectionPanelQuestion): string {
  const label = (section.type === 'project'
    ? section.topic || question.topic
    : question.topic || section.topic) || 'Other';
  return label.trim() || 'Other';
}

interface SectionQuestionsPanelProps {
  title: string;
  sections: SectionPanelSection[];
  sessionId: string;
  onClose: () => void;
  onQuestionCompleted: (sectionId: string, questionId: string, status: string) => void;
}

export function SectionQuestionsPanel({
  title,
  sections,
  sessionId,
  onClose,
  onQuestionCompleted,
}: SectionQuestionsPanelProps) {
  const [answers, setAnswers] = useState<Record<string, RevealedAnswer>>({});
  const [answerLoading, setAnswerLoading] = useState<string | null>(null);
  const [completingId, setCompletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const groups = useMemo(() => {
    const map = new Map<string, Array<{ section: SectionPanelSection; question: SectionPanelQuestion }>>();
    for (const section of sections) {
      for (const question of section.questions ?? []) {
        const label = groupLabel(section, question);
        map.set(label, [...(map.get(label) ?? []), { section, question }]);
      }
    }
    return [...map.entries()].map(([label, items]) => ({ label, items }));
  }, [sections]);

  const total = groups.reduce((sum, group) => sum + group.items.length, 0);
  const completed = groups.reduce(
    (sum, group) => sum + group.items.filter(({ question }) => COMPLETED_STATUSES.includes(question.status)).length,
    0,
  );
  const notes = sections.map((section) => section.notes).filter(Boolean) as string[];

  // Same answer flow as the session page: the shared answer generator returns
  // the interview-ready answer, and AnswerView renders it.
  const revealAnswer = async (questionId: string) => {
    if (answerLoading) return;
    setAnswerLoading(questionId);
    setError(null);
    try {
      const res = await api.get(`/sessions/${sessionId}/questions/${questionId}/answer`);
      setAnswers((prev) => ({ ...prev, [questionId]: res.data.data }));
    } catch (err: any) {
      setError(err?.response?.data?.error?.message || 'Could not load the answer. Try again.');
    } finally {
      setAnswerLoading(null);
    }
  };

  const completeQuestion = async (sectionId: string, questionId: string) => {
    if (completingId) return;
    setCompletingId(questionId);
    setError(null);
    try {
      await api.post(`/sessions/${sessionId}/questions/${questionId}/review`);
      onQuestionCompleted(sectionId, questionId, 'reviewed');
    } catch (err: any) {
      setError(err?.response?.data?.error?.message || 'Could not mark this question complete. Try again.');
    } finally {
      setCompletingId(null);
    }
  };

  return (
    <Card id="section-questions-panel" className="mb-8">
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle>{title} questions</CardTitle>
          <p className="mt-1 text-sm text-brand-textSecondary">
            {total > 0 ? `${completed} of ${total} completed, grouped by topic` : 'Grouped by topic'}
          </p>
        </div>
        <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
      </CardHeader>
      <CardContent>
        {error && (
          <p role="alert" className="mb-4 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-600">{error}</p>
        )}
        {total === 0 ? (
          <div className="rounded-lg border border-brand-border bg-brand-background p-6 text-center">
            <p className="font-medium text-brand-primary">No {title.toLowerCase()} questions today</p>
            <p className="mt-1 text-sm text-brand-textSecondary">
              This category has no questions yet. Use &ldquo;Generate fresh questions&rdquo; or change your daily plan to add some.
            </p>
            {notes.map((note) => (
              <p key={note} className="mt-2 text-sm text-brand-textSecondary">{note}</p>
            ))}
          </div>
        ) : (
          <div className="space-y-6">
            {groups.map((group) => (
              <section key={group.label} aria-label={group.label}>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-brand-border pb-2">
                  <h3 className="text-base font-semibold text-brand-primary">{group.label}</h3>
                  <span className="text-xs text-brand-textSecondary">
                    {group.items.filter(({ question }) => COMPLETED_STATUSES.includes(question.status)).length} / {group.items.length} completed
                  </span>
                </div>
                <div className="space-y-3">
                  {group.items.map(({ section, question }, index) => {
                    const answer = answers[question.id];
                    const isCompleted = COMPLETED_STATUSES.includes(question.status);
                    const isSkipped = question.status === 'skipped';
                    const typeBadge = question.isCoding ? 'Coding'
                      : question.isSystemDesign ? 'System design'
                      : question.isProjectInterview ? 'Project'
                      : null;
                    return (
                      <Card key={question.id} className="bg-brand-background">
                        <CardContent className="p-4">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-medium text-brand-textSecondary">{index + 1}.</span>
                            {isCompleted
                              ? <Badge variant="success">{isSkipped ? 'Skipped' : 'Completed'}</Badge>
                              : <Badge variant="neutral">Not started</Badge>}
                            {question.difficulty && <Badge variant="neutral">{question.difficulty}</Badge>}
                            {typeBadge && <Badge variant="primary">{typeBadge}</Badge>}
                            <div className="ml-auto flex items-center gap-2">
                              {question.finalScore !== undefined && (
                                <span className="text-sm font-medium text-brand-primary">
                                  {Math.round(question.finalScore * 100)}%
                                </span>
                              )}
                              <SaveQuestionButton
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
                                  source: { kind: 'session', sessionId, questionId: question.id },
                                  answer: answer ?? undefined,
                                }}
                              />
                            </div>
                          </div>
                          <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-brand-text">{question.question}</p>
                          <div className="mt-3">
                            {!answer ? (
                              <Button
                                size="sm"
                                isLoading={answerLoading === question.id}
                                onClick={() => revealAnswer(question.id)}
                              >
                                Answer
                              </Button>
                            ) : (
                              <div className="space-y-3">
                                <AnswerView
                                  answer={answer}
                                  hint={{
                                    isCoding: question.isCoding,
                                    isSystemDesign: question.isSystemDesign,
                                    difficulty: question.difficulty,
                                    questionType: question.questionType,
                                  }}
                                />
                                {!isCompleted && (
                                  <Button
                                    size="sm"
                                    isLoading={completingId === question.id}
                                    onClick={() => completeQuestion(section.id, question.id)}
                                  >
                                    Mark as complete
                                  </Button>
                                )}
                              </div>
                            )}
                          </div>
                        </CardContent>
                      </Card>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default SectionQuestionsPanel;
