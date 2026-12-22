"use client";

import Link from "next/link";
import { useAuth } from "./auth-provider";
import { Icon } from "./ui-icon";

export function AuthAccount() {
  const { user, isLoading, signOut } = useAuth();
  if (isLoading) return <span className="auth-account-loading" role="status">확인 중</span>;
  if (!user) {
    return (
      <Link className="avatar-link" href="/auth" aria-label="로그인">
        <span className="avatar-placeholder">P</span>
        <span className="avatar-label">로그인</span>
      </Link>
    );
  }

  const metadataName = user.user_metadata?.full_name ?? user.user_metadata?.name;
  const displayName = typeof metadataName === "string" ? metadataName : user.email ?? "사용자";
  const avatarInitial = displayName.charAt(0).toLocaleUpperCase("ko-KR") || "U";

  return (
    <>
      <span className="avatar-link" title={user.email ?? displayName}>
        <span className="avatar-placeholder">{avatarInitial}</span>
        <span className="avatar-label">{displayName}</span>
      </span>
      <button className="auth-signout-button" onClick={() => void signOut()} type="button">로그아웃</button>
    </>
  );
}

export function AuthError() {
  const { error, clearError } = useAuth();
  if (!error) return null;
  return (
    <div className="toast-message auth-global-toast" role="alert">
      <span><Icon name="lock" size={17} /></span><p>{error}</p>
      <button aria-label="인증 오류 닫기" onClick={clearError} type="button"><Icon name="x" size={16} /></button>
    </div>
  );
}
