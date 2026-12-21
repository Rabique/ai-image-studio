"use client";

import Link from "next/link";
import { useState } from "react";
import { AppShell } from "../components/app-shell";
import { Icon } from "../components/ui-icon";

const plans = [
  {
    name: "Pro Studio",
    price: "₩29,000",
    period: "/ 월",
    description: "꾸준히 이미지를 만드는 1인 크리에이터",
    features: ["월 2,000 크레딧", "얼굴 고정 프로필", "고해상도 이미지 출력", "개인 상업적 이용"],
    featured: false,
  },
  {
    name: "Team & API",
    price: "₩89,000",
    period: "/ 월",
    description: "팀 협업과 서비스 연동이 필요한 팀",
    features: ["월 8,000 크레딧", "팀 크레딧 공유", "API 연동 준비", "우선 생성 대기열"],
    featured: true,
  },
];

export default function BillingPage() {
  const [notice, setNotice] = useState("");

  return (
    <AppShell>
      <div className="billing-page">
        <div className="page-heading billing-heading">
          <div>
            <div className="eyebrow"><span className="eyebrow-dot" /> SIMPLE, CREATOR-FIRST PRICING</div>
            <h1>필요한 만큼, 창작에 집중하세요.</h1>
            <p>구독과 크레딧 결제는 Polar 연동 후 이용할 수 있어요.</p>
          </div>
          <button className="button-secondary portal-button" onClick={() => setNotice("Polar 고객 포털은 결제 연동 후 사용할 수 있습니다.")} type="button">
            <Icon name="arrow-up-right" size={16} /> 결제 관리
          </button>
        </div>

        <div className="billing-status">
          <span className="status-icon"><Icon name="wallet" size={18} /></span>
          <div><strong>결제 서비스 연결 대기</strong><p>현재 실제 구독 또는 크레딧 결제는 처리되지 않습니다.</p></div>
          <span className="status-badge">POLAR 준비 중</span>
        </div>

        <section className="pricing-section">
          <div className="section-heading">
            <div><span className="panel-kicker">MEMBERSHIP</span><h2>플랜 미리보기</h2></div>
            <span className="section-caption">언제든 변경 가능</span>
          </div>
          <div className="plan-grid">
            {plans.map((plan) => (
              <article className={`plan-card${plan.featured ? " is-featured" : ""}`} key={plan.name}>
                {plan.featured && <span className="popular-badge">TEAM PICK</span>}
                <div className="plan-mark"><Icon name={plan.featured ? "layers" : "sparkles"} size={19} /></div>
                <h3>{plan.name}</h3>
                <p className="plan-description">{plan.description}</p>
                <div className="plan-price"><strong>{plan.price}</strong><span>{plan.period}</span></div>
                <div className="plan-separator" />
                <ul>
                  {plan.features.map((feature) => <li key={feature}><Icon name="check" size={15} />{feature}</li>)}
                </ul>
                <button
                  className={plan.featured ? "button-primary plan-button" : "button-secondary plan-button"}
                  onClick={() => setNotice("Polar 결제 상품과 Supabase 크레딧 처리를 연결한 뒤 이용할 수 있습니다.")}
                  type="button"
                >
                  Polar 연동 후 이용 가능 <Icon name="arrow-right" size={15} />
                </button>
              </article>
            ))}
          </div>
        </section>

        <section className="topup-card">
          <div className="topup-icon"><Icon name="zap" size={20} /></div>
          <div className="topup-copy"><span className="panel-kicker">ONE-TIME TOP-UP</span><h2>크레딧이 더 필요하신가요?</h2><p>추가 크레딧은 만료 없이 사용할 수 있도록 설계할 예정입니다.</p></div>
          <div className="topup-offer"><strong>1,000 <small>크레딧</small></strong><span>가격 및 구성 준비 중</span></div>
          <button className="button-secondary" onClick={() => setNotice("크레딧 상품은 Polar 상품 설정 후 공개됩니다.")} type="button">상품 준비 중</button>
        </section>

        <div className="billing-footnote"><Icon name="lock" size={14} /> 결제 처리는 Polar, 사용자와 크레딧 정보는 Supabase 연동을 준비하고 있습니다.</div>
        <div className="billing-bottom-link"><span>이미 계정이 있으신가요?</span><Link href="/login">Google 또는 카카오로 로그인 <Icon name="arrow-right" size={14} /></Link></div>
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
