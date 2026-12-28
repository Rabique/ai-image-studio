"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { isPlanKey, subscriptionPlans, type PlanKey } from "../../lib/billing/catalog";
import { useAuth } from "./auth-provider";

type BillingSummary = { balance: number; plan: PlanKey | null };

function SubscriptionDetails() {
  const [summary, setSummary] = useState<BillingSummary | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    async function loadSummary() {
      try {
        const response = await fetch("/api/billing/credits", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("구독 정보를 불러오지 못했습니다.");
        const data: unknown = await response.json();
        if (
          typeof data !== "object" || data === null ||
          !("balance" in data) || typeof data.balance !== "number" || !Number.isFinite(data.balance) ||
          !("plan" in data) || (data.plan !== null && !isPlanKey(data.plan))
        ) {
          throw new Error("구독 정보를 확인하지 못했습니다.");
        }
        setSummary({ balance: data.balance, plan: data.plan });
      } catch (requestError) {
        if (!controller.signal.aborted) {
          setError(requestError instanceof Error ? requestError.message : "구독 정보를 불러오지 못했습니다.");
        }
      }
    }
    void loadSummary();
    return () => controller.abort();
  }, []);

  if (error) return <p className="landing-account-message" role="alert">{error}</p>;
  if (!summary) return <p className="landing-account-message" role="status">구독 정보를 확인하고 있습니다.</p>;
  if (!summary.plan) return <p className="landing-account-message">현재 구독 중인 플랜이 없습니다.</p>;
  const plan = subscriptionPlans.find((item) => item.key === summary.plan);

  return (
    <div className="landing-account-subscription">
      <div><span>현재 구독 플랜</span><strong>{plan?.name ?? summary.plan}</strong></div>
      <div><span>잔여 크레딧</span><strong>{summary.balance.toLocaleString("ko-KR")}</strong></div>
      <Link className="landing-account-upgrade" href="/billing">Upgrade <span aria-hidden="true">→</span></Link>
    </div>
  );
}

export function LandingAuthAccount() {
  const { user, isLoading, signOut } = useAuth();
  const [pinned, setPinned] = useState(false);
  const [hovered, setHovered] = useState(false);
  const open = pinned || hovered;
  const accountRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function closeOutside(event: PointerEvent) {
      if (event.target instanceof Node && !accountRef.current?.contains(event.target)) {
        setPinned(false);
        setHovered(false);
      }
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setPinned(false);
        setHovered(false);
        buttonRef.current?.focus();
      }
    }
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  if (isLoading) return <span className="auth-account-loading" role="status">확인 중</span>;
  if (!user) return null;

  const metadataName = user.user_metadata?.full_name ?? user.user_metadata?.name;
  const displayName = typeof metadataName === "string" ? metadataName : user.email ?? "사용자";
  const avatarInitial = displayName.charAt(0).toLocaleUpperCase("ko-KR") || "U";

  return (
    <div
      className="landing-account"
      onPointerEnter={(event) => { if (event.pointerType === "mouse") setHovered(true); }}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse") {
          setHovered(false);
          if (event.currentTarget.contains(document.activeElement)) setPinned(true);
        }
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget) && !hovered) setPinned(false);
      }}
      ref={accountRef}
    >
      <button
        aria-expanded={open}
        aria-label={`${displayName} 프로필`}
        className="avatar-link landing-account-trigger"
        onClick={() => setPinned((value) => !value)}
        ref={buttonRef}
        type="button"
      >
        <span className="landing-account-avatar">
          <span className="avatar-placeholder">{avatarInitial}</span>
          <span aria-hidden="true" className="landing-account-indicator" />
        </span>
        <span className="avatar-label">{displayName}</span>
      </button>
      {open && (
        <div className="landing-account-popover">
          <div className="landing-account-identity"><strong>{displayName}</strong>{user.email && <span>{user.email}</span>}</div>
          <SubscriptionDetails key={user.id} />
          <button className="landing-account-signout" onClick={() => void signOut()} type="button">로그아웃</button>
        </div>
      )}
    </div>
  );
}
