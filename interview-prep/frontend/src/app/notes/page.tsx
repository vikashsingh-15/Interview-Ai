'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '@/components/providers/AuthProvider';
import { SignInPrompt } from '@/components/auth/SignInPrompt';
import { useSavedQuestions } from '@/components/providers/SavedQuestionsProvider';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/Input';
import { Textarea } from '@/components/ui/Textarea';
import { AnswerView, RevealedAnswer } from '@/components/features/AnswerView';
import { RichTextEditor } from '@/components/features/RichTextEditor';
import { sanitizeHtml } from '@/lib/sanitize-html';
import api from '@/lib/api';
import type { NoteItem, SavedQuestion } from '@/types';

function formatUpdated(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString();
}

export default function NotesAndSavedPage() {
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const {
    items: savedItems,
    loading: savedLoading,
    error: savedError,
    removeSaved,
    saveAnswer,
  } = useSavedQuestions();

  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [notesLoading, setNotesLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);

  const [question, setQuestion] = useState('');
  const [answerHtml, setAnswerHtml] = useState('');
  const [editorKey, setEditorKey] = useState(0);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [savedBusyId, setSavedBusyId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);

  const loadNotes = useCallback(async (query: string) => {
    setNotesLoading(true);
    try {
      const res = await api.get('/notes', { params: query.trim() ? { q: query.trim() } : undefined });
      setNotes(res.data.data ?? []);
      setError(null);
    } catch (err: any) {
      setError(err?.response?.data?.error?.message || 'Could not load notes. Try again.');
    } finally {
      setNotesLoading(false);
    }
  }, []);

  useEffect(() => {
    if (authLoading) return;
    if (!isAuthenticated) {
      setNotes([]);
      setNotesLoading(false);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      if (!cancelled) void loadNotes(search);
    }, search ? 300 : 0);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [authLoading, isAuthenticated, search, loadNotes]);

  const resetForm = () => {
    setEditingId(null);
    setQuestion('');
    setAnswerHtml('');
    setEditorKey((key) => key + 1);
  };

  const startEdit = (note: NoteItem) => {
    setError(null);
    setEditingId(note.id);
    setQuestion(note.question);
    setAnswerHtml(note.answerHtml);
    setEditorKey((key) => key + 1);
    if (typeof document !== 'undefined') {
      document.getElementById('note-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const saveNote = async () => {
    if (saving) return;
    const trimmedQuestion = question.trim();
    if (!trimmedQuestion) {
      setError('Add a question before saving the note.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const payload = { question: trimmedQuestion, answerHtml: sanitizeHtml(answerHtml || '') };
      if (editingId) await api.patch(`/notes/${editingId}`, payload);
      else await api.post('/notes', payload);
      resetForm();
      await loadNotes(search);
    } catch (err: any) {
      setError(err?.response?.data?.error?.message || 'Could not save the note. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const deleteNote = async (note: NoteItem) => {
    if (deletingId) return;
    if (typeof window !== 'undefined' && !window.confirm('Delete this note? This cannot be undone.')) return;
    setDeletingId(note.id);
    setError(null);
    try {
      await api.delete(`/notes/${note.id}`);
      setNotes((prev) => prev.filter((item) => item.id !== note.id));
      if (editingId === note.id) resetForm();
    } catch (err: any) {
      setError(err?.response?.data?.error?.message || 'Could not delete the note. Try again.');
    } finally {
      setDeletingId(null);
    }
  };

  const loadSavedAnswer = async (item: SavedQuestion, regenerate: boolean) => {
    if (savedBusyId) return;
    const source = item.source;
    if (!source || !source.questionId) {
      setError('This question has no answer source yet. Generate its answer from the question page, then save it again.');
      return;
    }
    setSavedBusyId(item.id);
    setError(null);
    try {
      let res;
      if (source.kind === 'session' && source.sessionId) {
        const base = `/sessions/${source.sessionId}/questions/${source.questionId}`;
        res = regenerate ? await api.post(`${base}/generate-answer`) : await api.get(`${base}/answer`);
      } else {
        res = regenerate
          ? await api.post(`/sessions/question/${source.questionId}/generate-answer`)
          : await api.get(`/sessions/question/${source.questionId}/answer`);
      }
      await saveAnswer(item.id, res.data.data);
    } catch (err: any) {
      setError(err?.response?.data?.error?.message || 'Could not load the answer. Try again.');
    } finally {
      setSavedBusyId(null);
    }
  };

  const removeSavedItem = async (item: SavedQuestion) => {
    if (removingId) return;
    setRemovingId(item.id);
    setError(null);
    try {
      await removeSaved(item.id);
    } catch (err: any) {
      setError(err?.response?.data?.error?.message || 'Could not remove the saved question. Try again.');
    } finally {
      setRemovingId(null);
    }
  };

  if (authLoading) {
    return (
      <div className="min-h-screen bg-brand-background px-4 py-10">
        <div className="mx-auto max-w-4xl">
          <p role="status" className="text-sm text-brand-textSecondary">Checking your sign-in…</p>
        </div>
      </div>
    );
  }
  if (!isAuthenticated) return <SignInPrompt pageName="your notes and saved questions" returnTo="/notes" />;

  const displayedError = error || savedError;

  return (
    <div className="min-h-screen bg-brand-background">
      <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6 lg:px-8">
        <h1 className="text-3xl font-bold text-brand-primary">Notes &amp; Saved</h1>
        <p className="mt-2 text-brand-textSecondary">
          Keep your own interview notes and return to the questions you saved. Only you can see these items.
        </p>

        {displayedError && (
          <Card className="mt-6 border-red-200 bg-red-50">
            <CardContent className="p-4">
              <p role="alert" className="text-sm text-red-600">{displayedError}</p>
            </CardContent>
          </Card>
        )}

        {/* My Notes */}
        <section id="my-notes" className="mt-8" aria-labelledby="my-notes-heading">
          <h2 id="my-notes-heading" className="text-2xl font-semibold text-brand-primary">My Notes</h2>

          <Card id="note-form" className="mt-4">
            <CardHeader>
              <CardTitle>{editingId ? 'Edit note' : 'New note'}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <Textarea
                label="Question"
                value={question}
                onChange={(event) => setQuestion(event.target.value)}
                placeholder="Type or paste a question"
                rows={3}
                maxLength={5000}
              />
              <div>
                <label htmlFor="note-answer" className="mb-1 block text-sm font-medium text-brand-text">
                  Answer
                </label>
                <RichTextEditor
                  key={editorKey}
                  id="note-answer"
                  value={answerHtml}
                  onChange={setAnswerHtml}
                  placeholder="Type or paste an answer. Headings, lists, bold text, tables and code blocks keep their formatting."
                />
                <p className="mt-1 text-xs text-brand-textSecondary">
                  Paste formatted answers from the Copy answer button or from other pages. Formatting is kept and checked before display.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" onClick={saveNote} isLoading={saving}>
                  {editingId ? 'Save changes' : 'Save note'}
                </Button>
                {editingId && (
                  <Button type="button" variant="secondary" onClick={resetForm} disabled={saving}>
                    Cancel
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <div className="w-full max-w-md">
              <Input
                aria-label="Search notes"
                placeholder="Search notes by question or answer"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            {search && (
              <Button type="button" size="sm" variant="ghost" onClick={() => setSearch('')}>
                Clear search
              </Button>
            )}
          </div>

          {notesLoading ? (
            <p role="status" className="mt-4 text-sm text-brand-textSecondary">Loading notes…</p>
          ) : notes.length === 0 ? (
            <Card className="mt-4">
              <CardContent className="p-8 text-center">
                <p className="text-sm text-brand-textSecondary">
                  {search.trim()
                    ? `No notes match "${search.trim()}".`
                    : 'No notes yet. Add your first note above.'}
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="mt-4 space-y-3">
              {notes.map((note) => (
                <Card key={note.id}>
                  <CardContent className="p-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="whitespace-pre-wrap break-words text-sm font-semibold text-brand-primary">
                          {note.question}
                        </p>
                        {note.updatedAt && (
                          <p className="mt-1 text-xs text-brand-textSecondary">
                            Updated {formatUpdated(note.updatedAt)}
                          </p>
                        )}
                      </div>
                      <div className="flex shrink-0 gap-2">
                        <Button type="button" size="sm" variant="secondary" onClick={() => startEdit(note)}>
                          Edit
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          isLoading={deletingId === note.id}
                          onClick={() => void deleteNote(note)}
                        >
                          Delete
                        </Button>
                      </div>
                    </div>
                    <div className="mt-3 border-t border-brand-border pt-3">
                      {note.answerHtml ? (
                        <div
                          className="note-answer break-words text-sm leading-7 text-brand-text"
                          dangerouslySetInnerHTML={{ __html: sanitizeHtml(note.answerHtml) }}
                        />
                      ) : (
                        <p className="text-sm text-brand-textSecondary">No answer added yet.</p>
                      )}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </section>

        {/* Saved Questions */}
        <section id="saved-questions" className="mt-12" aria-labelledby="saved-questions-heading">
          <h2 id="saved-questions-heading" className="text-2xl font-semibold text-brand-primary">Saved Questions</h2>
          <p className="mt-1 text-sm text-brand-textSecondary">
            Use the Save button on questions in Dashboard, History or practice. Click it again to remove a saved question.
          </p>

          {savedLoading ? (
            <p role="status" className="mt-4 text-sm text-brand-textSecondary">Loading saved questions…</p>
          ) : savedItems.length === 0 ? (
            <Card className="mt-4">
              <CardContent className="p-8 text-center">
                <p className="text-sm text-brand-textSecondary">
                  No saved questions yet. Use the Save button on any question to add it here.
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="mt-4 space-y-3">
              {savedItems.map((item) => {
                const answer = item.answer as RevealedAnswer | undefined;
                return (
                  <Card key={item.id}>
                    <CardContent className="p-5">
                      <p className="whitespace-pre-wrap break-words text-sm font-semibold text-brand-primary">
                        {item.question}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        {item.topic && <Badge variant="neutral">{item.topic}</Badge>}
                        {item.difficulty && <Badge variant="neutral">{item.difficulty.toLowerCase()}</Badge>}
                        {item.isCoding && <Badge variant="primary">Coding</Badge>}
                        {item.isSystemDesign && <Badge variant="primary">System design</Badge>}
                        {item.isProjectInterview && <Badge variant="primary">Project</Badge>}
                      </div>

                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        {!answer && item.source?.questionId && (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              isLoading={savedBusyId === item.id}
                              onClick={() => void loadSavedAnswer(item, false)}
                            >
                              Show answer
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              isLoading={savedBusyId === item.id}
                              onClick={() => void loadSavedAnswer(item, true)}
                            >
                              Generate answer
                            </Button>
                          </>
                        )}
                        {!answer && !item.source?.questionId && (
                          <p className="text-xs text-brand-textSecondary">
                            No answer was generated for this question. Open the question and use its Answer button.
                          </p>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          isLoading={removingId === item.id}
                          onClick={() => void removeSavedItem(item)}
                        >
                          Remove
                        </Button>
                      </div>

                      {answer && (
                        <div className="mt-3 border-t border-brand-border pt-3">
                          <AnswerView
                            answer={answer}
                            hint={{
                              isCoding: item.isCoding,
                              isSystemDesign: item.isSystemDesign,
                              difficulty: item.difficulty,
                              questionType: item.questionType,
                            }}
                          />
                        </div>
                      )}
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
