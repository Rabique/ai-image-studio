"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AdminPayment, AdminPolarRefund, AdminRefundRequest, AdminSubscription, AdminUser, PlanPriceOperation } from "../../lib/supabase/admin";
import type { PlanKey } from "../../lib/billing/catalog";
import { useAuth } from "../components/auth-provider";

export type AdminSection = "dashboard" | "members" | "payments" | "refunds" | "plans";
type Plan = { key: PlanKey; name: string; price: number; priceId: string; credits: number };
type AdminData = {
  users: AdminUser[];
  subscriptions: AdminSubscription[];
  payments: AdminPayment[];
  refunds: AdminRefundRequest[];
  polarRefunds: AdminPolarRefund[];
  plans: Plan[] | null;
  plansError: string | null;
  operations: PlanPriceOperation[];
  environment: string;
  counts: { users: number; subscriptions: number; payments: number; refunds: number; pendingRefunds: number };
};

const navigation: { key: AdminSection; label: string; href: string }[] = [
  { key: "dashboard", label: "대시보드", href: "/admin" },
  { key: "members", label: "회원관리", href: "/admin/members" },
  { key: "payments", label: "결제관리", href: "/admin/payments" },
  { key: "refunds", label: "환불관리", href: "/admin/refunds" },
  { key: "plans", label: "요금제 관리", href: "/admin/plans" },
];

function date(value: string) {
  return new Date(value).toLocaleString("ko-KR");
}

function amount(value: number, currency: string) {
  return currency.toLowerCase() === "krw"
    ? `₩${value.toLocaleString("ko-KR")}`
    : `${value.toLocaleString("ko-KR")} (${currency}, 최소 단위)`;
}

function RefundReview({ refund, onSave }: {
  refund: AdminRefundRequest;
  onSave: (url: string, method: string, body: object) => Promise<boolean>;
}) {
  const [note, setNote] = useState(refund.resolution_note ?? "");
  const [status, setStatus] = useState("reviewing");
  if (!["pending", "reviewing"].includes(refund.status)) {
    return <span>{refund.resolution_note || "-"}</span>;
  }
  return <form className="admin-review" onSubmit={(event) => {
    event.preventDefault();
    if (status === "approved" && !window.confirm("승인 기록만 저장합니다. 실제 Polar 환불은 실행되지 않습니다. 계속할까요?")) return;
    void onSave(`/api/admin/refunds/${refund.id}`, "PATCH", { status, note });
  }}>
    <select aria-label="검토 상태" value={status} onChange={(event) => setStatus(event.target.value)}>
      <option value="reviewing">검토 중</option><option value="approved">승인 기록</option><option value="rejected">거절</option>
    </select>
    <input aria-label="검토 메모" maxLength={2000} value={note} onChange={(event) => setNote(event.target.value)} placeholder="검토 메모" />
    <button className="admin-small-button" type="submit">저장</button>
  </form>;
}

function PlanEditor({ plan, operation, onSave }: {
  plan: Plan; operation?: PlanPriceOperation;
  onSave: (url: string, method: string, body: object) => Promise<boolean>;
}) {
  const [price, setPrice] = useState(String(plan.price));
  const [credits, setCredits] = useState(String(plan.credits));
  return <article className="admin-plan">
    <h3>{plan.name}</h3>
    <p>신규 결제 ₩{plan.price.toLocaleString("ko-KR")} · 이후 지급 {plan.credits.toLocaleString("ko-KR")} 크레딧</p>
    <form onSubmit={(event) => {
      event.preventDefault();
      if (!window.confirm(`${plan.name} 신규 결제 가격을 ₩${Number(price).toLocaleString("ko-KR")}로 변경하시겠습니까? 기존 구독의 청구 가격은 유지됩니다.`)) return;
      void onSave("/api/admin/plans", "POST", { action: "price", key: plan.key, price: Number(price), priceId: plan.priceId });
    }}>
      <label>신규 결제 가격 (원)<input type="number" min="800" max="999999999" step="1" required value={price} onChange={(event) => setPrice(event.target.value)} /></label>
      <button className="admin-small-button" type="submit" disabled={Boolean(operation)}>Polar 가격 변경</button>
    </form>
    <form onSubmit={(event) => {
      event.preventDefault();
      if (!window.confirm(`${plan.name}의 이후 신규·갱신 결제에 지급할 크레딧을 ${credits}로 변경하시겠습니까? 이미 지급된 크레딧은 유지됩니다.`)) return;
      void onSave("/api/admin/plans", "POST", { action: "credits", key: plan.key, credits: Number(credits) });
    }}>
      <label>이후 지급 크레딧<input type="number" min="1" max="1000000" step="1" required value={credits} onChange={(event) => setCredits(event.target.value)} /></label>
      <button className="admin-small-button" type="submit">크레딧 변경</button>
    </form>
    {operation && <div className="admin-warning">
      이전 가격 변경 결과 확인 필요: 요청 ₩{operation.requested_price.toLocaleString("ko-KR")}, 현재 Polar 가격 ₩{plan.price.toLocaleString("ko-KR")}.
      Polar 대시보드에서 최종 상태를 직접 확인한 뒤 검토를 완료하세요. 요청 후 30초가 지나야 합니다.
      <button className="admin-small-button" type="button" onClick={() => {
        if (window.confirm("Polar 대시보드에서 실제 가격과 변경 결과를 직접 확인했습니까?")) {
          void onSave("/api/admin/plans", "POST", { action: "review", key: plan.key, operationId: operation.id });
        }
      }}>확인 완료</button>
    </div>}
  </article>;
}

export function AdminPanel({ section }: { section: AdminSection }) {
  const { signOut, error: authError } = useAuth();
  const [data, setData] = useState<AdminData | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const loadSequence = useRef(0);

  const load = useCallback(async () => {
    const sequence = ++loadSequence.current;
    try {
      const response = await fetch("/api/admin/data", { cache: "no-store" });
      const result = await response.json() as AdminData & { error?: string };
      if (!response.ok) throw new Error(result.error ?? "관리 데이터를 불러오지 못했습니다.");
      if (sequence !== loadSequence.current) return null;
      setData(result);
      setError("");
      return result;
    } catch (reason) {
      if (sequence !== loadSequence.current) return null;
      setData(null);
      setError(reason instanceof Error ? reason.message : "관리 데이터를 불러오지 못했습니다.");
      return null;
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function refresh() {
    setRefreshing(true);
    setNotice("");
    try {
      const result = await load();
      if (result) {
        setNotice(result.plansError
          ? "데이터를 새로 불러왔지만 요금제 정보는 확인하지 못했습니다."
          : "최신 데이터를 불러왔습니다.");
      }
    } finally {
      setRefreshing(false);
    }
  }

  async function save(url: string, method: string, body: object) {
    if (busy) return false;
    setBusy(true);
    setNotice("");
    try {
      const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "변경 내용을 저장하지 못했습니다.");
      setNotice("저장했습니다.");
      await load();
      return true;
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : "변경 내용을 저장하지 못했습니다.");
      await load();
      return false;
    } finally { setBusy(false); }
  }

  const name = (id: string | null) => {
    if (!id) return "연결된 회원 없음";
    const user = data?.users.find((item) => item.id === id);
    return user?.email || user?.full_name || id;
  };
  const title = navigation.find((item) => item.key === section)?.label;
  return <div className="admin-shell">
    <aside className="admin-sidebar">
      <Link href="/admin" className="admin-brand">persona<span>canvas</span><small>ADMIN</small></Link>
      <nav aria-label="관리자 메뉴">{navigation.map((item) =>
        <Link key={item.key} href={item.href} aria-current={section === item.key ? "page" : undefined}>{item.label}</Link>,
      )}</nav>
      <div className="admin-sidebar-bottom"><Link href="/">사이트로 이동</Link><button type="button" onClick={() => void signOut()}>로그아웃</button></div>
    </aside>
    <main className="admin-main">
      <header className="admin-heading"><div><span className="admin-kicker">ADMIN CONSOLE</span><h1>{title}</h1></div><button className="admin-small-button" onClick={() => void refresh()} type="button" disabled={refreshing}>{refreshing ? "새로고침 중..." : "새로고침"}</button></header>
      {error && <p className="admin-error" role="alert">{error}</p>}
      {authError && <p className="admin-error" role="alert">{authError}</p>}
      {notice && <p className="admin-notice" role="status">{notice}</p>}
      {!data && !error && <p role="status">데이터를 불러오고 있습니다.</p>}
      {data && <>
        {section === "dashboard" && <div className="admin-stat-grid">
          {[
            ["회원", data.counts.users, "/admin/members"], ["구독 기록", data.counts.subscriptions, "/admin/members"],
            ["결제 기록", data.counts.payments, "/admin/payments"], ["검토 대기 환불", data.counts.pendingRefunds, "/admin/refunds"],
          ].map(([label, count, href]) => <Link className="admin-stat" href={String(href)} key={String(label)}><span>{label}</span><strong>{count}</strong></Link>)}
        </div>}
        {section === "members" && <section className="admin-card">
          <h2>회원 목록</h2><p>최근 100명 · 구독 상태는 최근 구독 기록 100건 기준</p>
          <div className="admin-table-wrap"><table><thead><tr><th>회원</th><th>역할</th><th>구독</th><th>가입일</th></tr></thead><tbody>
            {data.users.map((user) => {
              const sub = data.subscriptions.find((item) => item.user_id === user.id);
              return <tr key={user.id}><td>{user.email || user.full_name || user.id}</td><td>{user.role ?? "-"}</td><td>{sub ? `${sub.product_key} · ${sub.status}` : "최근 기록 없음"}</td><td>{date(user.created_at)}</td></tr>;
            })}
          </tbody></table></div>
        </section>}
        {section === "payments" && <section className="admin-card">
          <h2>결제 이력</h2><p>최근 100건 · Polar 동기화 기준 · 테스트 및 운영 환경 포함</p>
          <div className="admin-table-wrap"><table><thead><tr><th>날짜</th><th>회원</th><th>상품</th><th>금액</th><th>환불액</th><th>상태</th><th>환경</th></tr></thead><tbody>
            {data.payments.map((payment) => <tr key={`${payment.polar_environment}:${payment.polar_order_id}`}><td>{date(payment.provider_created_at)}</td><td>{name(payment.user_id)}</td><td>{payment.product_name ?? "-"}</td><td>{amount(payment.total_amount, payment.currency)}</td><td>{amount(payment.refunded_amount, payment.currency)}</td><td>{payment.status}</td><td>{payment.polar_environment}</td></tr>)}
          </tbody></table></div>
          {!data.payments.length && <p>결제 이력이 없습니다.</p>}
        </section>}
        {section === "refunds" && <><section className="admin-card">
          <h2>환불 요청</h2><p>최근 100건 · 승인 기록은 실제 환불을 실행하지 않습니다.</p>
          <div className="admin-table-wrap"><table><thead><tr><th>신청일</th><th>회원 / 주문</th><th>사유 / 요청액</th><th>상태</th><th>검토</th></tr></thead><tbody>
            {data.refunds.map((refund) => <tr key={refund.id}><td>{date(refund.created_at)}</td><td>{name(refund.user_id)}<br />{refund.polar_order_id}<br />{refund.polar_environment}</td><td>{refund.reason}<br />{refund.requested_amount === null ? "-" : `${refund.requested_amount.toLocaleString("ko-KR")} (최소 단위)`}</td><td>{refund.status}</td><td><RefundReview refund={refund} onSave={save} /></td></tr>)}
          </tbody></table></div>
          {!data.refunds.length && <p>환불 요청이 없습니다. 현재 고객용 환불 신청 기능은 제공되지 않습니다.</p>}
        </section><section className="admin-card admin-refund-history">
          <h2>Polar 실제 환불 이력</h2><p>최근 100건 · 신청과 연결되지 않은 환불도 표시합니다.</p>
          <div className="admin-table-wrap"><table><thead><tr><th>날짜</th><th>주문</th><th>금액</th><th>상태</th><th>환경</th></tr></thead><tbody>
            {data.polarRefunds.map((refund) => <tr key={`${refund.polar_environment}:${refund.polar_refund_id}`}><td>{date(refund.provider_created_at)}</td><td>{refund.polar_order_id}</td><td>{amount(refund.amount, refund.currency)}</td><td>{refund.status}</td><td>{refund.polar_environment}</td></tr>)}
          </tbody></table></div>
          {!data.polarRefunds.length && <p>동기화된 환불 이력이 없습니다.</p>}
        </section></>}
        {section === "plans" && <section>
          <div className="admin-card"><h2>요금제 설정</h2><p>연결된 Polar 환경: <strong>{data.environment}</strong>. 가격은 신규 결제에 적용되며 기존 구독자의 청구 가격은 유지됩니다. 크레딧은 이후 신규·갱신 결제부터 적용됩니다. 기존 지급분은 변경되지 않습니다.</p></div>
          {data.plansError && <p className="admin-error" role="alert">{data.plansError}</p>}
          <div className="admin-plan-grid">{data.plans?.map((plan) => <PlanEditor key={`${plan.key}:${plan.priceId}:${plan.credits}`} plan={plan} operation={data.operations.find((item) => item.product_key === plan.key)} onSave={save} />)}</div>
        </section>}
      </>}
    </main>
  </div>;
}
