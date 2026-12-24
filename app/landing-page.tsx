"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { AuthAccount, AuthError } from "./components/auth-account";
import { useAuth } from "./components/auth-provider";
import { Icon } from "./components/ui-icon";

function StartLink({ className, children }: { className: string; children: ReactNode }) {
  const { user, isLoading } = useAuth();
  if (isLoading) return <span aria-disabled="true" className={`${className} auth-link-loading`}>{children}</span>;
  return <Link className={className} href={user ? "/dashboard" : "/auth"}>{children}</Link>;
}

const heroCards = [
  { src: "/personacanvas/exhibition-poster.webp", alt: "전시 포스터 디자인 예시" },
  { src: "/personacanvas/neon-seoul.webp", alt: "서울 네온 스트리트 이미지 예시" },
  { src: "/personacanvas/portrait.webp", alt: "인물 포트레이트 이미지 예시" },
  { src: "/personacanvas/paris-cafe.webp", alt: "파리 카페 이미지 예시" },
  { src: "/personacanvas/botanical-3d.webp", alt: "보타닉 3D 이미지 예시" },
];

const variants = [
  {
    name: "네온 스트리트",
    prompt: "비 오는 밤 네온사인이 비치는 서울 골목, 시네마틱 조명",
  },
  {
    name: "파리 필름 화보",
    prompt: "따스한 오후 햇살이 비치는 파리 카페 테라스",
  },
  {
    name: "3D 일러스트",
    prompt: "유리 온실의 보타닉 감성을 담은 3D 일러스트",
  },
];

const generatedSamples = [
  { src: "/personacanvas/neon-seoul.webp", alt: "네온 인물 화보 디자인 예시", position: "center 30%" },
  { src: "/personacanvas/neon-seoul.webp", alt: "서울 네온 스트리트 디자인 예시", position: "center 35%" },
  { src: "/personacanvas/paris-cafe.webp", alt: "파리 필름 화보 디자인 예시", position: "center 40%" },
  { src: "/personacanvas/botanical-3d.webp", alt: "보타닉 3D 디자인 예시", position: "center" },
  { src: "/personacanvas/exhibition-poster.webp", alt: "타이포그래피 포스터 디자인 예시", position: "center 28%" },
  { src: "/personacanvas/neon-seoul.webp", alt: "네온 인물 스타일 디자인 예시", position: "center 55%" },
  { src: "/personacanvas/botanical-3d.webp", alt: "보타닉 일러스트 디자인 예시", position: "35% 45%" },
  { src: "/personacanvas/neon-seoul.webp", alt: "시네마틱 네온 인물 화보 예시", position: "65% 45%" },
  { src: "/personacanvas/paris-cafe.webp", alt: "골든 아워 파리 화보 예시", position: "30% 30%" },
  { src: "/personacanvas/botanical-3d.webp", alt: "유리 온실 3D 렌더 예시", position: "65% 35%" },
  { src: "/personacanvas/exhibition-poster.webp", alt: "에디토리얼 포스터 디자인 예시", position: "35% 60%" },
  { src: "/personacanvas/exhibition-poster.webp", alt: "에디토리얼 타이포그래피 예시", position: "65% 60%" },
  { src: "/personacanvas/neon-seoul.webp", alt: "매거진 커버 인물 스타일 예시", position: "60% 25%" },
  { src: "/personacanvas/neon-seoul.webp", alt: "레트로 서울 스트리트 예시", position: "40% 60%" },
  { src: "/personacanvas/paris-cafe.webp", alt: "아날로그 필름 카페 화보 예시", position: "60% 60%" },
  { src: "/personacanvas/botanical-3d.webp", alt: "파스텔 보타닉 일러스트 예시", position: "40% 70%" },
];

const plans = [
  {
    name: "Starter",
    description: "개인 테스트 및 가벼운 창작",
    price: 0,
    yearlyPrice: 0,
    features: ["무료 크레딧 제공 예정", "이미지 생성·편집 미리보기", "기본 해상도 다운로드"],
    featured: false,
  },
  {
    name: "Pro Studio",
    description: "크리에이터 및 브랜드 디자이너",
    price: 29_000,
    yearlyPrice: 278_400,
    features: ["월 크레딧 플랜", "참조 이미지 편집", "고해상도 이미지 출력"],
    featured: true,
  },
  {
    name: "Team & API",
    description: "SaaS 제품 연동 및 에이전시",
    price: 89_000,
    yearlyPrice: 854_400,
    features: ["팀 크레딧 공유", "팀 API 연동 계획", "우선 생성 대기열"],
    featured: false,
  },
];

export function LandingPage() {
  const { user, isLoading } = useAuth();
  const [selectedVariant, setSelectedVariant] = useState(0);
  const [selectedSample, setSelectedSample] = useState<(typeof generatedSamples)[number] | null>(null);
  const [isYearly, setIsYearly] = useState(false);
  const sampleButtonRef = useRef<HTMLButtonElement | null>(null);
  const activeVariant = variants[selectedVariant];

  useEffect(() => {
    if (!selectedSample) return;

    const previousOverflow = document.body.style.overflow;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSelectedSample(null);
    };

    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
      sampleButtonRef.current?.focus();
      sampleButtonRef.current = null;
    };
  }, [selectedSample]);

  return (
    <div className="landing-page">
      <header className="landing-header">
        <Link className="brand" href="/" aria-label="PersonaCanvas 홈">
          <span className="brand-mark"><Icon name="sparkles" size={19} /></span>
          <span>persona<span className="brand-light">canvas</span></span>
        </Link>
        <nav className="landing-nav" aria-label="랜딩 페이지 메뉴">
          <a href="#landing-cta">스튜디오</a>
          <a href="#face-lock">기능</a>
          <a href="#pricing">요금제</a>
        </nav>
        <div className="landing-actions">
          {(user || isLoading) && <AuthAccount />}
          {!user && <StartLink className="button-primary landing-header-cta">시작하기</StartLink>}
        </div>
      </header>
      <AuthError />

      <main>
        <section className="landing-hero" id="hero">
          <div className="hero-content">
            <div className="hero-top-copy">
              <div className="hero-badge">
                <span className="hero-badge-icon"><Icon name="lock" size={14} /></span>
                <span>AI 이미지 생성 · 참조 이미지 편집</span>
                <span className="hero-badge-separator">·</span>
                <span className="hero-badge-preview">PREVIEW</span>
              </div>
              <h1>당신의 아이디어를,<br /><span>세상의 모든 스타일로.</span></h1>
            </div>
            <div className="hero-bottom-copy">
              <p className="hero-description">
                프롬프트로 새로운 장면을 만들고, 참조 이미지로 스타일을 바꿔보세요.
                인물 편집부터 제품 이미지까지 하나의 캔버스에서 시작할 수 있어요.
              </p>
              <p className="hero-integration-note">
                <span /> Ideogram 4.6 생성 · 편집 베타
              </p>
            </div>
          </div>
          <div aria-label="PersonaCanvas 이미지 스타일 예시" className="hero-card-stage" role="group">
            {heroCards.map((card) => (
              <div className="hero-fan-card" key={card.src}>
                <Image
                  alt={card.alt}
                  fill
                  loading="eager"
                  sizes="(max-width: 680px) 38vw, 220px"
                  src={card.src}
                />
              </div>
            ))}
          </div>
          <div className="hero-bottom-line"><span>MADE FOR YOUR IMAGINATION</span><span>SCROLL TO EXPLORE <Icon name="arrow-right" size={12} /></span></div>
        </section>

        <section className="landing-section face-lock-section" id="face-lock">
          <div className="landing-section-heading face-lock-heading">
            <div>
              <span className="section-overline">REFERENCE IMAGE EDITING</span>
              <h2>참조 이미지로,<br className="mobile-break" /> 새로운 장면을 만들어보세요.</h2>
              <p>참조 인물 사진으로 다양한 의상과 배경, 조명과 화풍을 구상해보세요.</p>
            </div>
            <div className="variant-switcher" role="group" aria-label="쇼케이스 스타일 선택">
              {variants.map((variant, index) => (
                <button
                  aria-pressed={selectedVariant === index}
                  className={selectedVariant === index ? "is-active" : ""}
                  key={variant.name}
                  onClick={() => setSelectedVariant(index)}
                  type="button"
                >
                  {variant.name}
                </button>
              ))}
            </div>
          </div>

          <div className="landing-comparison">
            <article className="comparison-card original-card">
              <div className="comparison-card-heading">
                <div><span className="comparison-dot original-dot" /><h3>참조 이미지</h3></div>
                <span className="comparison-label">ORIGINAL</span>
              </div>
              <div className="comparison-image">
                <Image alt="Stitch 디자인의 원본 캐릭터 참조 예시" fill sizes="(max-width: 700px) 90vw, 35vw" src="/personacanvas/portrait.webp" />
                <div className="face-lock-overlay">
                  <span><Icon name="image" size={14} /> 참조 이미지</span>
                  <span className="preview-label">예시 화면</span>
                </div>
              </div>
              <div className="comparison-caption"><strong>업로드한 참조 이미지</strong><span>브라우저 업로드 미리보기</span></div>
            </article>

            <div className="comparison-connector"><Icon name="arrow-right" size={18} /><span>STYLE<br />TRANSFER</span></div>

            <article className="comparison-card result-card">
              <div className="comparison-card-heading">
                <div><span className="comparison-dot result-dot" /><h3>{activeVariant.name}</h3></div>
                <span className="comparison-label">STITCH SAMPLE</span>
              </div>
            <div className="comparison-image result-image">
              <div
                aria-label="16가지 이미지 디자인 예시"
                className="result-sample-grid"
                data-variant={selectedVariant}
                role="list"
              >
                {generatedSamples.map((sample) => (
                  <div key={`${sample.src}-${sample.alt}`} role="listitem">
                    <button
                      aria-label={`${sample.alt} 크게 보기`}
                      className="result-sample-tile"
                      onClick={(event) => {
                        sampleButtonRef.current = event.currentTarget;
                        setSelectedSample(sample);
                      }}
                      type="button"
                    >
                      <Image
                        alt={sample.alt}
                        fill
                        sizes="(max-width: 700px) 22vw, 12vw"
                        src={sample.src}
                        style={{ objectPosition: sample.position }}
                      />
                    </button>
                  </div>
                ))}
              </div>
            </div>
            <div className="comparison-caption"><strong>{activeVariant.name} 스타일 16종 미리보기</strong><span>{activeVariant.prompt}</span></div>
            </article>
          </div>
          <p className="sample-disclaimer"><Icon name="image" size={14} /> 화면의 이미지는 디자인 예시입니다. 생성·편집은 개발 환경에서만 가능하며 얼굴 동일성은 보장되지 않습니다.</p>
        </section>

        {selectedSample && (
          <div
            aria-label={`${selectedSample.alt} 크게 보기`}
            aria-modal="true"
            className="sample-lightbox"
            data-variant={selectedVariant}
            onClick={(event) => {
              if (event.target === event.currentTarget) setSelectedSample(null);
            }}
            role="dialog"
          >
            <div className="sample-lightbox-content">
              <button
                aria-label="이미지 미리보기 닫기"
                autoFocus
                className="sample-lightbox-close"
                onClick={() => setSelectedSample(null)}
                type="button"
              >
                <Icon name="x" size={20} />
              </button>
              <div className="sample-lightbox-image">
                <Image
                  alt={selectedSample.alt}
                  fill
                  sizes="(max-width: 700px) 90vw, 80vw"
                  src={selectedSample.src}
                  style={{ objectPosition: selectedSample.position }}
                />
              </div>
            </div>
          </div>
        )}

        <section className="landing-features-section" id="showcase">
          <div className="landing-section landing-features-inner">
            <div className="landing-section-heading feature-heading">
              <div>
                <span className="section-overline">ONE CREATIVE WORKSPACE</span>
                <h2>생성부터 리터칭까지,<br />하나의 워크스페이스에서.</h2>
                <p>이미지 제작에 필요한 도구를 한곳에 모았습니다.</p>
              </div>
              <StartLink className="text-link">대시보드 둘러보기 <Icon name="arrow-right" size={15} /></StartLink>
            </div>
            <div className="feature-cards">
              <article className="feature-card">
                <div className="feature-image">
                  <Image alt="타이포그래피가 적용된 Stitch 포스터 디자인 예시" fill sizes="(max-width: 700px) 90vw, 30vw" src="/personacanvas/exhibition-poster.webp" />
                  <span className="feature-number">01 / CREATE</span>
                </div>
                <div className="feature-card-copy">
                  <span className="feature-icon"><Icon name="image" size={17} /></span>
                  <h3>텍스트·포스터 정밀 생성</h3>
                  <p>개발 환경에서 프롬프트로 포스터와 그래픽 시안을 생성할 수 있어요.</p>
                </div>
              </article>
              <article className="feature-card">
                <div className="feature-image">
                  <Image alt="자연광이 비치는 제품 사진 Stitch 예시" fill sizes="(max-width: 700px) 90vw, 30vw" src="/personacanvas/skincare-product.webp" />
                  <span className="feature-number">02 / RETOUCH</span>
                </div>
                <div className="feature-card-copy">
                  <span className="feature-icon"><Icon name="layers" size={17} /></span>
                  <h3>제품·배경 리터칭</h3>
                  <p>참조 이미지를 바탕으로 배경, 분위기, 스타일을 바꾸는 편집을 시험할 수 있어요.</p>
                </div>
              </article>
              <article className="feature-card api-feature-card" id="api">
                <div className="api-card-top">
                  <span className="api-feature-icon"><Icon name="zap" size={18} /></span>
                  <span className="api-status">BETA · LOGIN REQUIRED</span>
                </div>
                <span className="feature-number">03 / GENERATE</span>
                <h3>Ideogram 이미지 생성</h3>
                <p>로그인 후 이미지를 생성하고 개인 보관함에 저장할 수 있습니다. 계정당 하루 5회까지 제공됩니다.</p>
                <div className="api-code-preview">
                  <span><i /> <i /> <i /></span>
                  <code><em>POST</em> /api/generate<br /><b>provider</b>: <strong>ideogram</strong><br /><b>prompt</b>: <strong>your idea</strong></code>
                </div>
                <StartLink className="api-card-link">편집기 미리보기 <Icon name="arrow-up-right" size={15} /></StartLink>
              </article>
            </div>
          </div>
        </section>

        <section className="landing-cta-section" id="landing-cta">
          <div className="landing-cta-surface">
            <div className="landing-cta-copy">
              <span className="section-overline">YOUR NEXT CREATION</span>
              <h2>다음 장면을,<br />당신의 아이디어로.</h2>
              <p>대시보드에서 이미지 생성·편집 스튜디오를 미리 확인해보세요.</p>
              <StartLink className="button-primary landing-cta-button">
                대시보드에서 시작하기 <Icon name="arrow-right" size={16} />
              </StartLink>
            </div>
            <div aria-hidden="true" className="landing-cta-art">
              <div className="landing-cta-image cta-image-back">
                <Image alt="" fill sizes="(max-width: 700px) 25vw, 15vw" src="/personacanvas/neon-seoul.webp" />
              </div>
              <div className="landing-cta-image cta-image-front">
                <Image alt="" fill sizes="(max-width: 700px) 32vw, 18vw" src="/personacanvas/portrait.webp" />
              </div>
              <span className="cta-art-mark"><Icon name="sparkles" size={20} /></span>
            </div>
          </div>
        </section>

        <section className="landing-section landing-pricing" id="pricing">
          <div className="pricing-heading">
            <div className="pricing-intro">
              <span className="section-overline">PLANS FOR EVERY CREATOR</span>
              <h2>필요한 만큼만,<br />투명한 크레딧 요금제.</h2>
              <p>이미지 제작 규모와 팀 상황에 맞는 플랜을 확인해보세요.</p>
              <Link className="text-link pricing-details-link" href="/billing">요금제 미리보기 <Icon name="arrow-right" size={15} /></Link>
            </div>
            <div className="pricing-period-wrap">
              <span className="pricing-period-label">결제 주기</span>
              <div aria-label="요금제 결제 주기" className={`pricing-period-toggle${isYearly ? " is-yearly" : ""}`} role="group">
                <span aria-hidden="true" className="pricing-period-indicator" />
                <button aria-pressed={!isYearly} onClick={() => setIsYearly(false)} type="button">월간</button>
                <button aria-pressed={isYearly} onClick={() => setIsYearly(true)} type="button">
                  연간 <span className="pricing-discount">20% 할인</span>
                </button>
              </div>
            </div>
          </div>
          <div className="landing-plan-grid-shell">
            <div className="landing-plan-grid">
              {plans.map((plan) => (
                <article className={`landing-plan-card${plan.featured ? " is-featured" : ""}`} key={plan.name}>
                  {plan.featured && <span className="landing-plan-badge">CREATOR FAVORITE</span>}
                  <div className="landing-plan-title">
                    <span className="landing-plan-icon"><Icon name={plan.featured ? "sparkles" : "layers"} size={18} /></span>
                    <h3>{plan.name}</h3>
                  </div>
                  <p className="landing-plan-description">{plan.description}</p>
                  <div aria-live="polite" className="landing-plan-price">
                    <strong key={`${plan.name}-${isYearly ? "yearly" : "monthly"}`}>
                      ₩{(isYearly ? plan.yearlyPrice : plan.price).toLocaleString("ko-KR")}
                    </strong>
                    <span>/{isYearly ? "년" : "월"}</span>
                  </div>
                  <div className="landing-plan-includes">
                    <h4>포함 기능</h4>
                    <ul>
                      {plan.features.map((feature) => (
                        <li key={feature}><Icon name="check" size={15} /><span>{feature}</span></li>
                      ))}
                    </ul>
                  </div>
                  <StartLink className={plan.featured ? "button-primary landing-plan-button" : "button-secondary landing-plan-button"}>
                    대시보드에서 시작하기 <Icon name="arrow-right" size={14} />
                  </StartLink>
                </article>
              ))}
            </div>
          </div>
          <p className="pricing-preview-note"><Icon name="clock" size={14} /> 연간 금액은 20% 할인 예시이며, 실제 요금과 결제는 Polar 연동 후 확정됩니다.</p>
        </section>
      </main>

      <footer className="landing-footer">
        <Link className="brand" href="/" aria-label="PersonaCanvas 홈">
          <span className="brand-mark"><Icon name="sparkles" size={17} /></span>
          <span>persona<span className="brand-light">canvas</span></span>
        </Link>
        <span className="landing-footer-copy">아이디어를 자유로운 이미지로.</span>
        <div><a href="#pricing">요금제</a><StartLink className="">대시보드</StartLink></div>
        <span className="landing-copyright">© 2026 PersonaCanvas · UI 미리보기</span>
      </footer>
    </div>
  );
}
