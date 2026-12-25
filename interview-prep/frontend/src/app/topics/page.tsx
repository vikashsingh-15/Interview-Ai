'use client';
import dynamic from 'next/dynamic';
import { useAuth } from '@/components/providers/AuthProvider';
import { SignInPrompt } from '@/components/auth/SignInPrompt';
import { PageSkeleton } from '@/components/ui/Skeleton';

const PracticeScreen = dynamic(
  () => import('@/components/features/PracticeScreen').then((m) => m.PracticeScreen),
  { loading: () => <PageSkeleton variant="cards" label="Loading topics" /> },
);

export default function TopicsPage() {
  const { user, isAuthenticated, isLoading } = useAuth();
  if (isLoading) return <PageSkeleton variant="cards" label="Checking your sign-in" />;
  if (!isAuthenticated) return <SignInPrompt pageName="topics" returnTo="/topics" />;
  const initialTopic = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('topic')?.trim().slice(0, 120) : undefined;
  return <PracticeScreen key={user?.id || 'anonymous'} initialTopic={initialTopic || undefined} />;
}
