"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { useAuth } from "../components/auth-provider";

function AuthForm() {
  const { error, isConfigured, isLoading, signInWithGoogle, signInWithKakao } = useAuth();
  const searchParams = useSearchParams();
  const callbackError = searchParams.get("error") === "oauth_callback";

  return (
    <main className="auth-page">
      <section className="auth-frame" aria-label="PersonaCanvas 로그인">
        <div className="auth-card">
          <h1>로그인</h1>
          <p className="auth-description">Google 또는 카카오 계정으로 간편하게 시작하세요.</p>

          <div className="social-login-options">
            <button
              className="social-button google-button"
              disabled={!isConfigured || isLoading}
              onClick={() => void signInWithGoogle()}
              type="button"
            >
              <svg aria-hidden="true" viewBox="0 0 48 48" width="17" height="17">
                <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.3l7.8 6.1C12.2 13.6 17.6 9.5 24 9.5Z" transform="translate(0 5)" />
                <path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.7 6.9l7.6 5.9c4.4-4.1 6.8-10.1 6.8-17.3Z" transform="translate(0 -3)" />
                <path fill="#FBBC05" d="M10.4 28.7c-.6-1.5-.9-3.1-.9-4.7s.3-3.2.9-4.7l-7.8-6.1A23.9 23.9 0 0 0 0 24c0 3.9.9 7.6 2.6 10.8l7.8-6.1Z" />
                <path fill="#34A853" d="M24 48c6.5 0 12-2.1 16-5.8l-7.6-5.9c-2.1 1.4-4.8 2.2-8.4 2.2-6.4 0-11.8-4.1-13.6-9.8l-7.8 6.1C6.5 42.6 14.6 48 24 48Z" />
              </svg>
              Google로 계속하기
            </button>
            <button
              className="social-button kakao-button"
              disabled={!isConfigured || isLoading}
              onClick={() => void signInWithKakao()}
              type="button"
            >
              <span className="kakao-mark" aria-hidden="true"><i /><i /><i /></span>
              카카오로 계속하기
            </button>
          </div>

          {!isConfigured && (
            <p className="auth-status" role="status">
              로그인을 사용하려면 .env.local에 Supabase URL과 publishable key를 설정하세요.
            </p>
          )}
          {isLoading && <p className="auth-status" role="status">로그인 상태를 확인하고 있습니다.</p>}
          {callbackError && <p className="auth-error" role="alert">로그인을 완료하지 못했습니다. 다시 시도해 주세요.</p>}
          {error && <p className="auth-error" role="alert">{error}</p>}
          <p className="auth-terms">
            계속하면 서비스 이용약관 및 개인정보 처리방침에 동의한 것으로 간주됩니다.
          </p>
        </div>
      </section>
    </main>
  );
}

export default function AuthPage() {
  return <Suspense fallback={<p role="status">로그인 화면을 불러오고 있습니다.</p>}><AuthForm /></Suspense>;
}