'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import api from '@/lib/api';
import { useAuth } from '@/components/providers/AuthProvider';
import type { SavedQuestion, SavedQuestionSource } from '@/types';
import type { RevealedAnswer } from '@/components/features/AnswerView';

export interface SavableQuestion {
  question: string;
  topic?: string;
  subtopic?: string;
  difficulty?: string;
  questionType?: string;
  isCoding?: boolean;
  isSystemDesign?: boolean;
  isProjectInterview?: boolean;
  questionId?: string;
  source?: SavedQuestionSource;
  answer?: RevealedAnswer | null;
}

export function normalizeQuestionKey(text: string): string {
  return text.trim().replace(/\s+/g, ' ').replace(/[?.!]+$/, '').toLowerCase();
}

interface SavedQuestionsContextValue {
  items: SavedQuestion[];
  loading: boolean;
  error: string | null;
  isSaved: (question: string | { question: string }) => boolean;
  isBusy: (question: string) => boolean;
  toggleSaved: (question: SavableQuestion) => Promise<boolean>;
  removeSaved: (id: string) => Promise<void>;
  saveAnswer: (id: string, answer: RevealedAnswer) => Promise<void>;
  refresh: () => Promise<void>;
}

const SavedQuestionsContext = createContext<SavedQuestionsContextValue | null>(null);

export function SavedQuestionsProvider({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const [items, setItemsState] = useState<SavedQuestion[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyKeys, setBusyKeys] = useState<Set<string>>(new Set());
  const itemsRef = useRef<SavedQuestion[]>([]);

  const setItems = useCallback((updater: SavedQuestion[] | ((prev: SavedQuestion[]) => SavedQuestion[])) => {
    setItemsState((prev) => {
      const next = typeof updater === 'function' ? (updater as (p: SavedQuestion[]) => SavedQuestion[])(prev) : updater;
      itemsRef.current = next;
      return next;
    });
  }, []);

  const refresh = useCallback(async () => {
    if (!isAuthenticated) {
      setItems([]);
      return;
    }
    setLoading(true);
    try {
      const res = await api.get('/saved-questions');
      setItems(res.data.data ?? []);
      setError(null);
    } catch (err: any) {
      setError(err?.response?.data?.error?.message || 'Could not load saved questions.');
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated, setItems]);

  useEffect(() => {
    if (authLoading) return;
    if (!isAuthenticated) {
      itemsRef.current = [];
      setItemsState([]);
      setLoading(false);
      setError(null);
      return;
    }
    void refresh();
  }, [authLoading, isAuthenticated, refresh]);

  const isSaved = useCallback((question: string | { question: string }) => {
    const text = typeof question === 'string' ? question : question.question;
    const key = normalizeQuestionKey(text);
    return itemsRef.current.some(
      (item) => item.questionKey === key || normalizeQuestionKey(item.question) === key,
    );
  }, []);

  const isBusy = useCallback((question: string) => {
    return busyKeys.has(normalizeQuestionKey(question));
  }, [busyKeys]);

  const markBusy = useCallback((key: string, busy: boolean) => {
    setBusyKeys((prev) => {
      const next = new Set(prev);
      if (busy) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);

  const toggleSaved = useCallback(async (question: SavableQuestion) => {
    const key = normalizeQuestionKey(question.question);
    const existing = itemsRef.current.find(
      (item) => item.questionKey === key || normalizeQuestionKey(item.question) === key,
    );
    markBusy(key, true);
    setError(null);
    try {
      if (existing) {
        await api.delete(`/saved-questions/${existing.id}`);
        setItems((prev) => prev.filter((item) => item.id !== existing.id));
        return false;
      }
      const res = await api.post('/saved-questions', {
        question: question.question,
        topic: question.topic,
        subtopic: question.subtopic,
        difficulty: question.difficulty,
        questionType: question.questionType,
        isCoding: question.isCoding,
        isSystemDesign: question.isSystemDesign,
        isProjectInterview: question.isProjectInterview,
        questionId: question.questionId,
        source: question.source,
        answer: question.answer || undefined,
      });
      const saved: SavedQuestion = res.data.data;
      if (saved?.id) {
        setItems((prev) => [
          saved,
          ...prev.filter((item) => item.id !== saved.id && item.questionKey !== saved.questionKey),
        ]);
      }
      return true;
    } catch (err: any) {
      setError(err?.response?.data?.error?.message || 'Could not update the saved question. Try again.');
      throw err;
    } finally {
      markBusy(key, false);
    }
  }, [setItems, markBusy]);

  const removeSaved = useCallback(async (id: string) => {
    setError(null);
    try {
      await api.delete(`/saved-questions/${id}`);
      setItems((prev) => prev.filter((item) => item.id !== id));
    } catch (err: any) {
      setError(err?.response?.data?.error?.message || 'Could not remove the saved question. Try again.');
      throw err;
    }
  }, [setItems]);

  const saveAnswer = useCallback(async (id: string, answer: RevealedAnswer) => {
    setError(null);
    try {
      const res = await api.patch(`/saved-questions/${id}`, { answer });
      const updated: SavedQuestion | undefined = res.data.data;
      setItems((prev) => prev.map((item) => (
        item.id === id ? (updated?.id ? updated : { ...item, answer }) : item
      )));
    } catch (err: any) {
      setError(err?.response?.data?.error?.message || 'Could not save the answer. Try again.');
      throw err;
    }
  }, [setItems]);

  const value = useMemo<SavedQuestionsContextValue>(() => ({
    items,
    loading,
    error,
    isSaved,
    isBusy,
    toggleSaved,
    removeSaved,
    saveAnswer,
    refresh,
  }), [items, loading, error, isSaved, isBusy, toggleSaved, removeSaved, saveAnswer, refresh]);

  return (
    <SavedQuestionsContext.Provider value={value}>
      {children}
    </SavedQuestionsContext.Provider>
  );
}

export function useSavedQuestions(): SavedQuestionsContextValue {
  const context = useContext(SavedQuestionsContext);
  if (!context) throw new Error('useSavedQuestions must be used inside SavedQuestionsProvider');
  return context;
}
