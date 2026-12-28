"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { AppShell } from "../components/app-shell";
import { Icon } from "../components/ui-icon";
import { creditTopUp, generationCreditCosts, subscriptionPlans, type BillingProductKey, type PlanKey } from "../../lib/billing/catalog";

type BillingSummary = {
  balance: number;
  high_remaining: number;
  plan: PlanKey | null;
  subscription_status: string | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  pending_plan: PlanKey | null;
};

export default function BillingPage() {
  const [summary, setSummary] = useState<BillingSummary | null>(null);
  const [summaryError, setSummaryError] = useState("");
  const [notice, setNotice] = useState("");
  const [busyProduct, setBusyProduct] = useState<BillingProductKey | "portal" | null>(null);

  const loadSummary = useCallback(async () => {
    try {
      const response = await fetch("/api/billing/credits", { cache: "no-store" });
      const data = await response.json() as BillingSummary & { error?: string };
      if (!response.ok) throw new Error(data.error ?? "크레딧 정보를 불러오지 못했습니다.");
      setSummary(data);
      setSummaryError("");
    } catch (error) {
      setSummaryError(error instanceof Error ? error.message : "크레딧 정보를 불러오지 못했습니다.");
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadSummary(), 0);
    function refreshOnRestore(event: PageTransitionEvent) {
      if (event.persisted) void loadSummary();
    }
    window.addEventListener("pageshow", refreshOnRestore);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pageshow", refreshOnRestore);
    };
  }, [loadSummary]);

  async function openCheckout(product: BillingProductKey) {
    if (busyProduct) return;
    setBusyProduct(product);
    setNotice("");
    try {
      const response = await fetch("/api/billing/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ product }),
      });
      const data = await response.json() as { url?: string; error?: string };
      if (!response.ok || !data.url) throw new Error(data.error ?? "결제 페이지를 열지 못했습니다.");
      window.location.assign(data.url);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "결제를 시작하지 못했습니다.");
    } finally {
      setBusyProduct(null);
    }
  }

  async function changePlan(plan: PlanKey) {
    if (busyProduct) return;
    setBusyProduct(plan);
    setNotice("");
    try {
      const response = await fetch("/api/billing/change-plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan }),
      });
      const data = await response.json() as { status?: string; error?: string };
      if (!response.ok) throw new Error(data.error ?? "플랜 변경을 처리하지 못했습니다.");
      setNotice(data.status === "change_canceled"
        ? "예약된 플랜 변경을 취소했습니다."
        : "다음 결제 주기부터 플랜이 변경되도록 예약했습니다.");
      await loadSummary();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "플랜 변경을 처리하지 못했습니다.");
    } finally {
      setBusyProduct(null);
    }
  }

  async function openPortal() {
    if (busyProduct) return;
    setBusyProduct("portal");
    setNotice("");
    try {
      const response = await fetch("/api/billing/portal", { method: "POST" });
      const data = await response.json() as { url?: string; error?: string };
      if (!response.ok || !data.url) throw new Error(data.error ?? "결제 관리 페이지를 열지 못했습니다.");
      window.location.assign(data.url);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "결제 관리 페이지를 열지 못했습니다.");
    } finally {
      setBusyProduct(null);
    }
  }

  const hasCurrentPlan = Boolean(summary?.plan);

  return (
    <AppShell>
      <div className="billing-page">
        <div aria-hidden="true" className="billing-background"><span className="billing-background-glow" /></div>
        <div className="page-heading billing-heading">
          <div>
            <div className="eyebrow"><span className="eyebrow-dot" /> SIMPLE, CREATOR-FIRST PRICING</div>
            <h1>필요한 만큼, 창작에 집중하세요.</h1>
            <p>크레딧은 이미지 생성 성공 시에만 사용되고, 실패한 생성은 자동 복구됩니다.</p>
          </div>
          <button className="button-secondary portal-button" onClick={openPortal} type="button" disabled={busyProduct !== null}>
            <Icon name="arrow-up-right" size={16} /> 구독결제관리
          </button>
        </div>

        <div className="billing-status">
          <span className="status-icon"><Icon name="wallet" size={18} /></span>
          <div>
            <strong>{summary ? `크레딧 잔액 ${summary.balance.toLocaleString("ko-KR")}` : "크레딧 잔액"}</strong>
            <p>
              {summary
                ? `High 남은 횟수 ${summary.high_remaining}회${summary.plan ? ` · ${subscriptionPlans.find((plan) => plan.key === summary.plan)?.name ?? summary.plan} 구독 중` : ""}`
                : summaryError || "잔액을 확인하고 있습니다."}
            </p>
          </div>
          {summary?.current_period_end && hasCurrentPlan && (
            <span className="status-badge">
              {summary.cancel_at_period_end
                ? `다음 주기 구독 취소 예정 · ${new Date(summary.current_period_end).toLocaleDateString("ko-KR")} 종료`
                : summary.pending_plan
                ? `${subscriptionPlans.find((plan) => plan.key === summary.pending_plan)?.name} 예약`
                : `다음 결제 ${new Date(summary.current_period_end).toLocaleDateString("ko-KR")}`}
            </span>
          )}
        </div>

        <section className="pricing-section">
          <div className="section-heading">
            <div>
              <span className="panel-kicker">MONTHLY SUBSCRIPTION</span>
              <h2>월간 플랜{summary?.plan && <span className="current-plan-label"> [{subscriptionPlans.find((plan) => plan.key === summary.plan)?.name ?? summary.plan}]</span>}</h2>
            </div>
            <span className="section-caption">크레딧은 결제 주기 종료 시 만료 · 이월되지 않음</span>
          </div>
          <div className="plan-grid">
            {subscriptionPlans.map((plan) => {
              const isCurrent = summary?.plan === plan.key && hasCurrentPlan;
              const isPending = !summary?.cancel_at_period_end && summary?.pending_plan === plan.key;
              const canChange = hasCurrentPlan && summary?.subscription_status === "active" && !summary.cancel_at_period_end;
              const description = plan.key === "premium" ? "High 품질 생성까지 필요한 크리에이터" : plan.description;
              const features = [
                `${plan.credits} 크레딧 / 결제 주기`,
                "Low 1 · Medium 2 크레딧",
                ...(plan.key === "premium" ? ["High 5 크레딧 · 주기당 최대 5회"] : ["Low · Medium 품질"]),
                "크레딧 FIFO 사용 · 주기 종료 시 만료",
              ];
              let buttonLabel = "구독 시작";
              let buttonAction = () => void openCheckout(plan.key);
              if (isPending) {
                buttonLabel = "변경 예약됨";
              } else if (isCurrent && summary?.pending_plan && !summary.cancel_at_period_end) {
                buttonLabel = "예약 변경 취소";
                buttonAction = () => void changePlan(plan.key);
              } else if (isCurrent) {
                buttonLabel = "현재 이용 중";
              } else if (hasCurrentPlan && summary?.cancel_at_period_end) {
                buttonLabel = "구독 종료 후 이용 가능";
              } else if (canChange) {
                buttonLabel = "다음 결제 주기부터 변경";
                buttonAction = () => void changePlan(plan.key);
              }
              return (
                <article className={`plan-card${plan.key === "premium" ? " is-featured" : ""}${isCurrent ? " is-current" : ""}`} key={plan.key}>
                  {isCurrent && <span className="plan-current-marker" aria-hidden="true">**</span>}
                  {plan.key === "premium" && <span className="popular-badge">HIGH QUALITY</span>}
                  <div className="plan-mark"><Icon name={plan.key === "premium" ? "sparkles" : "layers"} size={19} /></div>
                  <h3>{plan.name}</h3>
                  <p className="plan-description">{description}</p>
                  <div className="plan-price"><strong>₩{plan.price.toLocaleString("ko-KR")}</strong><span>/ 월</span></div>
                  <div className="plan-separator" />
                  <ul>
                    {features.map((feature) => <li key={feature}><Icon name="check" size={15} />{feature}</li>)}
                  </ul>
                  <button
                    className={`${plan.key === "premium" ? "button-primary" : "button-secondary"} plan-button${isPending ? " is-pending" : ""}`}
                    disabled={Boolean(busyProduct) || isPending || (isCurrent && !summary?.pending_plan) || (hasCurrentPlan && Boolean(summary?.cancel_at_period_end))}
                    onClick={buttonAction}
                    type="button"
                  >
                    {busyProduct === plan.key ? "처리 중..." : buttonLabel} <Icon name="arrow-right" size={15} />
                  </button>
                </article>
              );
            })}
          </div>
          {hasCurrentPlan && (
            <p className="pricing-preview-note">
              <Icon name="clock" size={14} /> {summary?.cancel_at_period_end
                ? "구독 종료일까지 현재 주기의 크레딧을 사용할 수 있습니다."
                : "플랜 변경은 다음 결제 주기부터 적용되며, 현재 주기의 크레딧은 예정된 만료일까지 사용할 수 있습니다."}
            </p>
          )}
        </section>

        <section className="topup-card">
          <div className="topup-icon"><Icon name="zap" size={20} /></div>
          <div className="topup-copy">
            <span className="panel-kicker">ONE-TIME TOP-UP</span>
            <h2>{creditTopUp.name}</h2>
            <p>구독과 별도로 구매하며, 남은 크레딧은 이월됩니다. 모든 크레딧은 FIFO로 사용됩니다.</p>
          </div>
          <div className="topup-offer">
            <strong>{creditTopUp.credits} <small>크레딧</small></strong>
            <span>₩{creditTopUp.price.toLocaleString("ko-KR")}</span>
          </div>
          <button className="button-secondary" disabled={busyProduct !== null} onClick={() => void openCheckout("topup")} type="button">
            {busyProduct === "topup" ? "처리 중..." : "충전하기"}
          </button>
        </section>

        <div className="billing-footnote">
          <Icon name="lock" size={14} /> Low {generationCreditCosts.low} · Medium {generationCreditCosts.medium} · High {generationCreditCosts.high} 크레딧. 환불은 구매 후 7일 이내이며, 해당 주문의 크레딧을 전혀 사용하지 않은 경우에만 가능합니다.
        </div>
        <div className="billing-bottom-link"><span>계정으로 계속하기</span><Link href="/auth">Google 또는 카카오로 계속하기 <Icon name="arrow-right" size={14} /></Link></div>
      </div>

      {notice && (
        <div className="toast-message" role="status">
          <span><Icon name="wallet" size={17} /></span><p>{notice}</p>
          <button aria-label="알림 닫기" onClick={() => setNotice("")} type="button"><Icon name="x" size={16} /></button>
        </div>
      )}
    </AppShell>
  );
}
