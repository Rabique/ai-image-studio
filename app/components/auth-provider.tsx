"use client";

import type { Provider, User } from "@supabase/supabase-js";
import { useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { getSupabaseBrowserClient, isSupabaseConfigured } from "../../lib/supabase/client";

interface AuthContextValue {
  user: User | null;
  isLoading: boolean;
  isConfigured: boolean;
  error: string | null;
  signInWithGoogle: () => Promise<void>;
  signInWithKakao: () => Promise<void>;
  signOut: () => Promise<void>;
  clearError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(isSupabaseConfigured);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isSupabaseConfigured) {
      return;
    }

    let isActive = true;
    let authStateReceived = false;
    const supabase = getSupabaseBrowserClient();
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (!isActive) return;
      if (event !== "INITIAL_SESSION") authStateReceived = true;
      setUser(session?.user ?? null);
      setIsLoading(false);
      if (event !== "INITIAL_SESSION") setError(null);
      if (event === "SIGNED_OUT") {
        if (window.location.pathname === "/dashboard" || window.location.pathname.startsWith("/dashboard/")) {
          window.location.replace("/auth");
        } else {
          router.refresh();
        }
      }
    });

    void supabase.auth.getSession().then(({ data, error: sessionError }) => {
      if (!isActive || authStateReceived) return;
      if (sessionError) {
        setError(sessionError.message);
      } else {
        setUser(data.session?.user ?? null);
      }
      setIsLoading(false);
    }).catch((sessionError: unknown) => {
      if (!isActive || authStateReceived) return;
      setError(sessionError instanceof Error ? sessionError.message : "로그인 상태를 확인하지 못했습니다.");
      setIsLoading(false);
    });

    return () => {
      isActive = false;
      subscription.unsubscribe();
    };
  }, [router]);

  const signInWithProvider = useCallback(async (provider: Provider) => {
    setError(null);
    try {
      const { error: signInError } = await getSupabaseBrowserClient().auth.signInWithOAuth({
        provider,
        options: { redirectTo: `${window.location.origin}/dashboard` },
      });
      if (signInError) setError(signInError.message);
    } catch (signInError) {
      setError(signInError instanceof Error ? signInError.message : "로그인을 시작하지 못했습니다.");
    }
  }, []);

  const signInWithGoogle = useCallback(() => signInWithProvider("google"), [signInWithProvider]);
  const signInWithKakao = useCallback(() => signInWithProvider("kakao"), [signInWithProvider]);

  const signOut = useCallback(async () => {
    setError(null);
    try {
      const { error: signOutError } = await getSupabaseBrowserClient().auth.signOut();
      if (signOutError) setError(signOutError.message);
    } catch (signOutError) {
      setError(signOutError instanceof Error ? signOutError.message : "로그아웃하지 못했습니다.");
    }
  }, []);

  const clearError = useCallback(() => setError(null), []);

  const value = useMemo(
    () => ({ user, isLoading, isConfigured: isSupabaseConfigured, error, signInWithGoogle, signInWithKakao, signOut, clearError }),
    [user, isLoading, error, signInWithGoogle, signInWithKakao, signOut, clearError],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within an AuthProvider.");
  return context;
}
