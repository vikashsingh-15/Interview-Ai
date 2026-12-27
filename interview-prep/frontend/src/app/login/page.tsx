'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { LoginForm } from '@/components/auth/LoginForm';
import { useAuth } from '@/components/providers/AuthProvider';

export default function LoginPage() {
  const router = useRouter();
  const { isAuthenticated, isLoading } = useAuth();

  useEffect(() => {
    if (!isLoading && isAuthenticated) {
      const requestedPath = new URLSearchParams(window.location.search).get('next');
      const destination = requestedPath?.startsWith('/') && !requestedPath.startsWith('//')
        ? requestedPath
        : '/dashboard';
      router.replace(destination);
    }
  }, [isAuthenticated, isLoading, router]);

  // Never show the Google button until the session check has answered, so a
  // signed-in user is not asked to sign in again while the API is starting.
  if (isLoading || isAuthenticated) {
    return <main className="flex min-h-[calc(100vh-4rem)] flex-col items-center justify-center gap-4 bg-brand-background" role="status" aria-label="Checking your sign-in"><div className="h-10 w-10 animate-spin rounded-full border-b-2 border-brand-secondary" /><p className="text-sm text-brand-textSecondary">Checking your sign-in…</p></main>;
  }

  return <main className="max-w-md mx-auto p-8 space-y-5"><h1 className="text-2xl font-bold">Sign in with Google</h1><LoginForm /></main>;
}
