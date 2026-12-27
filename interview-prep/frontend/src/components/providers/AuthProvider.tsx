'use client';

import React, { createContext, useContext, useState, useEffect, useCallback, useRef, ReactNode } from 'react';
import api from '@/lib/api';
import { User } from '@/types';

interface AuthContextType {
  user: User | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

// The backend can answer slowly on the first request after it has been idle.
// A slow or failed answer is not a sign-out, so wait longer before retrying.
const AUTH_TIMEOUT_MS = 45000;
const RETRY_DELAYS_MS = [1500, 3000, 5000, 10000, 15000, 20000];
const REVALIDATE_AFTER_MS = 30000;
const USER_CACHE_KEY = 'interview-prep-user-cache';

// Remember the last user for this browser tab only. This is a display hint so
// pages can start loading at once. The server still checks the session cookie
// on every request and a 401 clears this cache.
function readCachedUser(): User | null {
  try {
    const raw = window.sessionStorage.getItem(USER_CACHE_KEY);
    return raw ? (JSON.parse(raw) as User) : null;
  } catch {
    return null;
  }
}

function writeCachedUser(user: User | null) {
  try {
    if (user) window.sessionStorage.setItem(USER_CACHE_KEY, JSON.stringify(user));
    else window.sessionStorage.removeItem(USER_CACHE_KEY);
  } catch {
    /* Storage may be unavailable. */
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const alive = useRef(true);
  const inFlight = useRef(false);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const attempts = useRef(0);
  const lastCheck = useRef(0);

  const clearRetry = useCallback(() => {
    if (retryTimer.current) {
      clearTimeout(retryTimer.current);
      retryTimer.current = null;
    }
  }, []);

  // Only HTTP 401 means the session is missing or expired. Timeouts, network
  // errors and server-startup responses keep the user signed in.
  const checkSession = useCallback(async (): Promise<'authenticated' | 'signed-out' | 'unavailable'> => {
    try {
      const response = await api.get('/auth/me', { timeout: AUTH_TIMEOUT_MS });
      const user = response.data?.data;
      // A proxy or error page can return 200 without a user. Treat that like a
      // temporary failure, not a sign-out, so the cached user is kept.
      if (!user || typeof user !== 'object' || typeof user.id !== 'string') return 'unavailable';
      if (!alive.current) return 'authenticated';
      setUser(user);
      writeCachedUser(user);
      setIsLoading(false);
      lastCheck.current = Date.now();
      return 'authenticated';
    } catch (error: any) {
      if (error?.response?.status === 401) {
        if (alive.current) {
          setUser(null);
          writeCachedUser(null);
          setIsLoading(false);
          lastCheck.current = Date.now();
        }
        return 'signed-out';
      }
      return 'unavailable';
    }
  }, []);

  const checkWithRetry = useCallback(() => {
    if (inFlight.current) return;
    inFlight.current = true;
    void (async () => {
      const result = await checkSession();
      inFlight.current = false;
      if (!alive.current) return;
      if (result !== 'unavailable') {
        attempts.current = 0;
        return;
      }
      const delay = RETRY_DELAYS_MS[Math.min(attempts.current, RETRY_DELAYS_MS.length - 1)];
      attempts.current += 1;
      clearRetry();
      retryTimer.current = setTimeout(() => { if (alive.current) checkWithRetry(); }, delay);
    })();
  }, [checkSession, clearRetry]);

  // Fetch current user on mount and retry while the server is unreachable.
  useEffect(() => {
    alive.current = true;
    // Show the cached user and let pages load their data while /auth/me runs.
    const cached = readCachedUser();
    if (cached) {
      setUser(cached);
      setIsLoading(false);
    }
    checkWithRetry();

    // Re-check when the tab or app becomes visible again so a temporary
    // failure (or a session change elsewhere) recovers on its own.
    const revalidate = () => {
      if (document.visibilityState !== 'visible') return;
      if (retryTimer.current) return;
      if (Date.now() - lastCheck.current < REVALIDATE_AFTER_MS) return;
      checkWithRetry();
    };
    window.addEventListener('focus', revalidate);
    window.addEventListener('pageshow', revalidate);
    document.addEventListener('visibilitychange', revalidate);

    return () => {
      alive.current = false;
      clearRetry();
      window.removeEventListener('focus', revalidate);
      window.removeEventListener('pageshow', revalidate);
      document.removeEventListener('visibilitychange', revalidate);
    };
  }, [checkWithRetry, clearRetry]);

  // Logout
  const logout = useCallback(async () => {
    clearRetry();
    try {
      await api.post('/auth/logout');
    } catch (error) {
      console.error('Logout error:', error);
    } finally {
      setUser(null);
      writeCachedUser(null);
      lastCheck.current = Date.now();
    }
  }, [clearRetry]);

  // Refresh user data. Keeps the current user on a temporary failure.
  const refreshUser = useCallback(async () => {
    await checkSession();
  }, [checkSession]);

  const value = {
    user,
    isLoading,
    isAuthenticated: !!user,
    logout,
    refreshUser,
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
