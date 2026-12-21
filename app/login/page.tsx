"use client";

import Link from "next/link";
import { useState } from "react";
import { Icon } from "../components/ui-icon";

export default function LoginPage() {
  const [notice, setNotice] = useState("");

  return (
    <main className="auth-page">
      <Link aria-label="PersonaCanvas 홈으로" className="auth-back" href="/">
        <Icon name="arrow-right" size={16} /> 스튜디오로 돌아가기
      </Link>
      <div className="auth-decoration auth-decoration-one" />
      <div className="auth-decoration auth-decoration-two" />
      <section className="auth-card">
        <Link className="brand auth-brand" href="/">
          <span className="brand-mark"><Icon name="sparkles" size={19} /></span>
          <span>persona<span className="brand-light">canvas</span></span>
        </Link>
        <span className="auth-eyebrow">YOUR CREATIVE SPACE</span>
        <h1>창작을 시작해볼까요?</h1>
        <p className="auth-description">계속하려면 소셜 계정으로 로그인하세요.</p>

        <div className="social-login-options">
          <button className="social-button google-button" onClick={() => setNotice("Google 로그인은 Supabase OAuth 설정 후 사용할 수 있습니다.")} type="button">
            <svg aria-hidden="true" className="google-g" viewBox="0 0 48 48" width="19" height="19">
              <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.3l7.8 6.1C12.2 13.6 17.6 9.5 24 9.5Z" transform="translate(0 5)" />
              <path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.7 6.9l7.6 5.9c4.4-4.1 6.8-10.1 6.8-17.3Z" transform="translate(0 -3)" />
              <path fill="#FBBC05" d="M10.4 28.7c-.6-1.5-.9-3.1-.9-4.7s.3-3.2.9-4.7l-7.8-6.1A23.9 23.9 0 0 0 0 24c0 3.9.9 7.6 2.6 10.8l7.8-6.1Z" transform="translate(0)" />
              <path fill="#34A853" d="M24 48c6.5 0 12-2.1 16-5.8l-7.6-5.9c-2.1 1.4-4.8 2.2-8.4 2.2-6.4 0-11.8-4.1-13.6-9.8l-7.8 6.1C6.5 42.6 14.6 48 24 48Z" transform="translate(0)" />
            </svg>
            Google로 계속하기
            <Icon className="social-arrow" name="arrow-up-right" size={15} />
          </button>
          <button className="social-button kakao-button" onClick={() => setNotice("카카오 로그인은 Supabase OAuth 설정 후 사용할 수 있습니다.")} type="button">
            <span className="kakao-mark" aria-hidden="true"><i /><i /><i /></span>
            카카오로 계속하기
            <Icon className="social-arrow" name="arrow-up-right" size={15} />
          </button>
        </div>

        <div className="auth-divider"><span>간편하고 안전하게</span></div>
        <div className="auth-security">
          <span><Icon name="lock" size={15} /></span>
          <p>이메일과 비밀번호를 별도로 저장하지 않아요.<br />로그인은 Google 또는 카카오 계정으로 진행됩니다.</p>
        </div>
        <p className="auth-terms">계속하면 서비스 이용약관 및 개인정보 처리방침에 동의한 것으로 간주됩니다.</p>
      </section>
      <p className="auth-footer">PERSONACANVAS <span>·</span> CREATE WITH CONFIDENCE</p>
      {notice && (
        <div className="toast-message auth-toast" role="status">
          <span><Icon name="lock" size={17} /></span><p>{notice}</p>
          <button aria-label="알림 닫기" onClick={() => setNotice("")} type="button"><Icon name="x" size={16} /></button>
        </div>
      )}
    </main>
  );
}
