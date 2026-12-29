"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AppShell } from "../components/app-shell";
import { Icon } from "../components/ui-icon";
import { creditTopUp, generationCreditCosts, subscriptionPlans, type BillingProductKey, type PlanKey } from "../../lib/billing/catalog";
import { useLivePlans } from "../../lib/billing/use-live-plans";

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
  const { plans: livePlans, error: plansError } = useLivePlans();
  const [summary, setSummary] = useState<BillingSummary | null>(null);
  const [summaryError, setSummaryError] = useState("");
  const [notice, setNotice] = useState("");
  const [busyProduct, setBusyProduct] = useState<BillingProductKey | "portal" | "cancel" | "resume" | null>(null);
  const [subscriptionNeedsVerification, setSubscriptionNeedsVerification] = useState(false);
  const subscriptionRequestInFlight = useRef(false);

  const loadSummary = useCallback(async () => {
    try {
      const syncResponse = await fetch("/api/billing/sync-subscription", { method: "POST" });
      if (!syncResponse.ok) {
        const sync = await syncResponse.json() as { error?: string };
        throw new Error(sync.error ?? "구독 상태를 확인하지 못했습니다.");
      }
      const response = await fetch("/api/billing/credits", { cache: "no-store" });
      const data = await response.json() as BillingSummary & { error?: string };
      if (!response.ok) throw new Error(data.error ?? "크레딧 정보를 불러오지 못했습니다.");
      setSummary(data);
      setSummaryError("");
      return data;
    } catch (error) {
      setSummary(null);
      setSummaryError(error instanceof Error ? error.message : "크레딧 정보를 불러오지 못했습니다.");
      return null;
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
    let confirmedFailure = false;
    try {
      const response = await fetch("/api/billing/change-plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan }),
      });
      const data = await response.json() as { status?: string; error?: string; verificationRequired?: boolean };
      if (!response.ok) {
        confirmedFailure = response.status < 500 && !data.verificationRequired;
        if (data.verificationRequired || response.status >= 500) setSubscriptionNeedsVerification(true);
        throw new Error(data.error ?? "플랜 변경을 처리하지 못했습니다.");
      }
      if (data.status !== "change_canceled" && data.status !== "scheduled") {
        setSubscriptionNeedsVerification(true);
        throw new Error("플랜 변경 결과를 확인하지 못했습니다. Polar 구독결제관리에서 확인해 주세요.");
      }
      const latest = await loadSummary();
      if (!latest || latest.pending_plan !== (data.status === "scheduled" ? plan : null)) {
        setSubscriptionNeedsVerification(true);
        throw new Error("플랜 변경 결과가 앱에 반영되지 않았습니다. Polar 구독결제관리에서 확인해 주세요.");
      }
      setNotice(data.status === "change_canceled"
        ? "예약된 플랜 변경을 취소했습니다."
        : "다음 결제 주기부터 플랜이 변경되도록 예약했습니다.");
    } catch (error) {
      if (!confirmedFailure) setSubscriptionNeedsVerification(true);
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

  async function changeCancellation(cancel: boolean) {
    if (busyProduct || subscriptionRequestInFlight.current || subscriptionNeedsVerification
      || !summary?.plan || !summary.current_period_end) return;
    if (summary.pending_plan) {
      setNotice(cancel
        ? "예약된 플랜 변경을 먼저 취소한 후 구독 취소를 진행해 주세요."
        : "예약된 플랜 변경이 있습니다. Polar 구독결제관리에서 확인해 주세요.");
      return;
    }
    const { plan, current_period_end: periodEnd } = summary;
    const date = new Date(periodEnd).toLocaleString("ko-KR");
    const confirmation = cancel
      ? `구독을 취소 예약하시겠습니까?\n\n${date}에 구독이 종료되고 자동 결제가 중단됩니다. 현재 주기의 구독 크레딧은 종료 시 만료되며, 별도 충전 크레딧은 유지됩니다.`
      : `구독 취소 예약을 철회하시겠습니까?\n\n구독이 계속 유지되며 ${date}에 자동 결제가 예정됩니다. 현재 주기의 구독 크레딧은 주기 종료 시 만료됩니다.`;
    if (!window.confirm(confirmation)) return;

    subscriptionRequestInFlight.current = true;
    setBusyProduct(cancel ? "cancel" : "resume");
    setNotice("");
    try {
      const response = await fetch(cancel ? "/api/billing/cancel-subscription" : "/api/billing/resume-subscription", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan, periodEnd }),
      });
      const data = await response.json() as { status?: string; error?: string; verificationRequired?: boolean };
      if (!response.ok) {
        if (data.verificationRequired || (response.status >= 500 && data.verificationRequired !== false)) {
          setSubscriptionNeedsVerification(true);
          setNotice(data.verificationRequired && data.error
            ? data.error
            : "구독 변경 결과를 확인하지 못했습니다. 다시 요청하기 전에 Polar 구독결제관리에서 확인해 주세요.");
        } else {
          setNotice(data.error ?? "구독 변경을 처리하지 못했습니다.");
        }
        return;
      }
      if (data.status !== (cancel ? "scheduled" : "resumed")) throw new Error("구독 변경 결과를 확인하지 못했습니다.");
      for (let attempt = 0; attempt < 5; attempt++) {
        if (attempt > 0) await new Promise((resolve) => window.setTimeout(resolve, 1000));
        const latest = await loadSummary();
        if (latest?.plan === plan && latest.subscription_status === "active"
          && latest.cancel_at_period_end === cancel && !latest.pending_plan
          && latest.current_period_end && Date.parse(latest.current_period_end) === Date.parse(periodEnd)) {
          setNotice(cancel
            ? "구독 취소가 예약되었습니다. 현재 결제 주기가 끝나면 종료됩니다."
            : "구독 취소 예약이 철회되었습니다. 다음 결제일부터 구독이 갱신됩니다.");
          return;
        }
      }
      setSubscriptionNeedsVerification(true);
      setNotice("Polar에서 구독 변경을 확인했지만 앱에 아직 반영되지 않았습니다. Polar 구독결제관리에서 확인 후 다시 방문해 주세요.");
    } catch {
      setSubscriptionNeedsVerification(true);
      setNotice("구독 변경 결과를 확인하지 못했습니다. 다시 요청하기 전에 Polar 구독결제관리에서 확인해 주세요.");
    } finally {
      subscriptionRequestInFlight.current = false;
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
            <Icon name="arrow-up-right" size={16} /> Polar 구독결제관리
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
            <div className="billing-status-actions">
              {summary.subscription_status === "active" && (
                <button className="button-secondary cancel-subscription-button" type="button"
                  disabled={busyProduct !== null || subscriptionNeedsVerification}
                  onClick={() => void changeCancellation(!summary.cancel_at_period_end)}>
                  {busyProduct === "cancel" || busyProduct === "resume" ? "확인 중..." : summary.cancel_at_period_end ? "구독 재개" : "구독 취소"}
                </button>
              )}
              <span className="status-badge">
                {summary.cancel_at_period_end
                  ? `다음 주기 구독 취소 예정 · ${new Date(summary.current_period_end).toLocaleDateString("ko-KR")} 종료`
                  : summary.pending_plan
                  ? `${subscriptionPlans.find((plan) => plan.key === summary.pending_plan)?.name ?? summary.pending_plan} 예약 · ${new Date(summary.current_period_end).toLocaleDateString("ko-KR")} 변경`
                  : `다음 결제 ${new Date(summary.current_period_end).toLocaleDateString("ko-KR")}`}
              </span>
            </div>
          )}
        </div>
        {subscriptionNeedsVerification && (
          <p className="billing-verification-warning" role="alert">
            구독 상태를 Polar 구독결제관리에서 확인해 주세요. 확인 후 이 페이지를 새로고침하세요.
          </p>
        )}

        <section className="pricing-section">
          <div className="section-heading">
            <div>
              <span className="panel-kicker">MONTHLY SUBSCRIPTION</span>
              <h2>월간 플랜{summary?.plan && <span className="current-plan-label"> [{subscriptionPlans.find((plan) => plan.key === summary.plan)?.name ?? summary.plan}]</span>}</h2>
            </div>
            <span className="section-caption">표시 가격은 신규 구독 기준 · 최종 금액은 Polar에서 확인 · 크레딧은 이월되지 않음</span>
          </div>
          <div className="plan-grid">
            {subscriptionPlans.map((plan) => {
              const live = livePlans?.find((item) => item.key === plan.key);
              const isCurrent = summary?.plan === plan.key && hasCurrentPlan;
              const isPending = !summary?.cancel_at_period_end && summary?.pending_plan === plan.key;
              const canChange = hasCurrentPlan && summary?.subscription_status === "active" && !summary.cancel_at_period_end;
              const description = plan.key === "premium" ? "High 품질 생성까지 필요한 크리에이터" : plan.description;
              const features = [
                live ? `${live.credits} 크레딧 / 결제 주기` : (plansError || "크레딧 확인 중"),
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
                  <div className="plan-price"><strong>{live ? `₩${live.price.toLocaleString("ko-KR")}` : (plansError || "확인 중")}</strong><span>/ 월</span></div>
                  <div className="plan-separator" />
                  <ul>
                    {features.map((feature) => <li key={feature}><Icon name="check" size={15} />{feature}</li>)}
                  </ul>
                  <button
                    className={`${plan.key === "premium" ? "button-primary" : "button-secondary"} plan-button${isPending ? " is-pending" : ""}`}
                    disabled={!live || !summary || Boolean(busyProduct) || subscriptionNeedsVerification || isPending || (isCurrent && !summary?.pending_plan) || (hasCurrentPlan && Boolean(summary?.cancel_at_period_end))}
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
