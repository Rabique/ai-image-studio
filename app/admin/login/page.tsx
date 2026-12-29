"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import type { Provider } from "@supabase/supabase-js";
import { getSupabaseBrowserClient, isSupabaseConfigured } from "../../../lib/supabase/client";
import { useAuth } from "../../components/auth-provider";
import "../admin.css";

function AdminLogin() {
  const search = useSearchParams();
  const { user, signOut, error: authError } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function signIn(provider: Provider) {
    setBusy(true);
    setError("");
    try {
      document.cookie = `admin_oauth=1; Path=/dashboard; Max-Age=600; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
      const { error: signInError } = await getSupabaseBrowserClient().auth.signInWithOAuth({
        provider, options: { redirectTo: `${window.location.origin}/dashboard` },
      });
      if (signInError) throw signInError;
    } catch (reason) {
      document.cookie = "admin_oauth=; Path=/dashboard; Max-Age=0; SameSite=Lax";
      setError(reason instanceof Error ? reason.message : "로그인을 시작하지 못했습니다.");
      setBusy(false);
    }
  }

  return <main className="admin-login">
    <section className="admin-login-card">
      <span className="admin-kicker">PERSONACANVAS ADMIN</span>
      <h1>관리자 로그인</h1>
      <p>관리자 권한이 지정된 계정으로 로그인하세요.</p>
      {search.get("error") === "forbidden" && <p className="admin-error" role="alert">이 계정에는 관리자 권한이 없습니다.</p>}
      {search.get("error") === "oauth_callback" && <p className="admin-error" role="alert">로그인을 완료하지 못했습니다. 다시 시도해 주세요.</p>}
      {error && <p className="admin-error" role="alert">{error}</p>}
      {authError && <p className="admin-error" role="alert">{authError}</p>}
      {user && <div className="admin-login-current">
        <p>현재 로그인: {user.email ?? "계정"}</p>
        <Link href="/admin">관리자 페이지로 이동</Link>
        <button type="button" onClick={() => void signOut()}>로그아웃 후 다른 계정 사용</button>
      </div>}
      <button className="admin-button" disabled={busy || !isSupabaseConfigured} onClick={() => void signIn("google")} type="button">Google로 로그인</button>
      <button className="admin-button admin-button-light" disabled={busy || !isSupabaseConfigured} onClick={() => void signIn("kakao")} type="button">카카오로 로그인</button>
      {!isSupabaseConfigured && <p className="admin-error">로그인 설정이 완료되지 않았습니다.</p>}
      <Link className="admin-home-link" href="/">사이트로 돌아가기</Link>
    </section>
  </main>;
}

export default function AdminLoginPage() {
  return <Suspense fallback={<p role="status">로그인 화면을 불러오고 있습니다.</p>}><AdminLogin /></Suspense>;
}
