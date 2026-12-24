"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import { imageQualities } from "../lib/image-generation";
import { generationCreditCosts } from "../lib/billing/catalog";
import { Icon } from "./components/ui-icon";

const examples = [
  { name: "네온 서울", image: "/personacanvas/neon-seoul.webp", prompt: "비 오는 밤 네온사인이 비치는 서울 골목, 시네마틱 조명" },
  { name: "파리 필름 화보", image: "/personacanvas/paris-cafe.webp", prompt: "따스한 오후 햇살이 비치는 파리 카페 테라스" },
  { name: "보타닉 3D", image: "/personacanvas/botanical-3d.webp", prompt: "신비로운 유리 온실, 보타닉 감성의 3D 일러스트" },
];

type CreditSummary = {
  balance: number;
  high_remaining: number;
};

export function CreditBalance({ credits, loading, error, onRetry }: {
  credits: CreditSummary | null;
  loading: boolean;
  error: string;
  onRetry: () => void;
}) {
  return (
    <div className="studio-balance">
      <span>내 크레딧 잔액</span>
      {loading ? <strong role="status">확인 중...</strong>
        : error ? <div role="alert"><p>{error}</p><button type="button" onClick={onRetry}>다시 확인</button></div>
        : credits ? <div>
          <div role="status">
            <strong>{credits.balance.toLocaleString("ko-KR")} 크레딧</strong>
            <small>High 남은 횟수 {credits.high_remaining.toLocaleString("ko-KR")}회</small>
          </div>
          <button type="button" onClick={onRetry} aria-label="크레딧 잔액 새로고침">새로고침</button>
        </div>
        : <div role="alert"><p>크레딧 정보를 확인하지 못했습니다.</p><button type="button" onClick={onRetry}>다시 확인</button></div>}
    </div>
  );
}

export function StudioPage() {
  const [mode, setMode] = useState<"edit" | "create">("edit");
  const [prompt, setPrompt] = useState(examples[0].prompt);
  const [selectedExample, setSelectedExample] = useState(0);
  const [aspectRatio, setAspectRatio] = useState("2:3");
  const [quality, setQuality] = useState<(typeof imageQualities)[number]>("low");
  const [compare, setCompare] = useState(false);
  const [referencePreview, setReferencePreview] = useState<string | null>(null);
  const [referenceFile, setReferenceFile] = useState<File | null>(null);
  const [result, setResult] = useState<{ id: string; prompt: string; ratio: string; reference: File | null } | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [notice, setNotice] = useState("");
  const [credits, setCredits] = useState<CreditSummary | null>(null);
  const [creditsLoading, setCreditsLoading] = useState(true);
  const [creditsError, setCreditsError] = useState("");
  const uploadInput = useRef<HTMLInputElement>(null);

  const refreshCredits = useCallback(async () => {
    setCreditsLoading(true);
    try {
      const response = await fetch("/api/billing/credits", { cache: "no-store" });
      const data = await response.json() as { balance?: unknown; high_remaining?: unknown; error?: unknown } | null;
      if (!response.ok) {
        throw new Error(typeof data?.error === "string" && data.error ? data.error : "크레딧 정보를 불러오지 못했습니다.");
      }
      if (typeof data?.balance !== "number" || !Number.isSafeInteger(data.balance) || data.balance < 0 ||
          typeof data.high_remaining !== "number" || !Number.isSafeInteger(data.high_remaining) || data.high_remaining < 0) {
        throw new Error("크레딧 정보를 확인하지 못했습니다. 다시 시도해 주세요.");
      }
      setCredits({ balance: data.balance, high_remaining: data.high_remaining });
      setCreditsError("");
    } catch (error) {
      setCredits(null);
      setCreditsError(error instanceof Error && error.message ? error.message : "크레딧 정보를 불러오지 못했습니다.");
    } finally {
      setCreditsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!referencePreview) return;
    return () => URL.revokeObjectURL(referencePreview);
  }, [referencePreview]);

  useEffect(() => {
    const timer = window.setTimeout(() => void refreshCredits(), 0);
    return () => window.clearTimeout(timer);
  }, [refreshCredits]);

  const activeExample = examples[selectedExample];
  const referenceImage = referencePreview ?? "/personacanvas/portrait.webp";
  const creditCost = generationCreditCosts[quality];
  const cannotAfford = credits !== null && credits.balance < creditCost;
  const highUnavailable = quality === "high" && credits !== null && credits.high_remaining === 0;

  function chooseFile(file?: File) {
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 900_000 || file.size === 0) {
      setNotice("900KB 이하의 PNG, JPEG 또는 WebP 파일을 선택해 주세요.");
      return;
    }
    setReferenceFile(file);
    setReferencePreview(URL.createObjectURL(file));
    setCompare(false);
    setNotice("참조 이미지 미리보기를 업데이트했어요.");
  }

  async function generate() {
    if (isGenerating) return;
    if (!prompt.trim()) {
      setNotice("프롬프트를 입력해 주세요.");
      return;
    }
    if (mode === "edit" && !referenceFile) {
      setNotice("편집할 참조 이미지를 업로드해 주세요.");
      return;
    }
    setIsGenerating(true);
    setNotice("");
    const form = new FormData();
    form.set("prompt", prompt);
    form.set("mode", mode);
    form.set("ratio", aspectRatio);
    form.set("quality", quality);
    if (mode === "edit" && referenceFile) form.set("image", referenceFile);
    try {
      const response = await fetch("/api/generate", { method: "POST", body: form });
      const data: { id?: string; error?: string } = await response.json();
      if (!response.ok || !data.id) throw new Error(data.error ?? "이미지 생성에 실패했습니다.");
      setResult({ id: data.id, prompt, ratio: aspectRatio, reference: mode === "edit" ? referenceFile : null });
      setCompare(false);
      setNotice("이미지를 생성해 개인 보관함에 저장했어요.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "요청 상태를 확인하지 못했습니다. Replicate 과금 내역을 확인하세요.");
    } finally {
      setIsGenerating(false);
      void refreshCredits();
    }
  }

  return (
    <div className="studio-page">
      <div className="page-heading studio-heading">
        <div>
          <div className="eyebrow"><span className="eyebrow-dot" /> CREATIVE WORKSPACE</div>
          <h1>오늘은 어떤 장면을 만들까요?</h1>
          <p>프롬프트로 시작하거나, 참조 이미지의 스타일을 바꿔보세요.</p>
        </div>
        <div className="heading-note">
          <span className="note-icon"><Icon name="lock" size={17} /></span>
          <span><strong>참조 이미지 편집</strong><small>얼굴 동일성은 보장되지 않아요</small></span>
        </div>
      </div>

      <div className="workspace-grid">
        <aside className="control-panel">
          <div className="panel-title-row">
            <div>
              <span className="panel-kicker">NEW CREATION</span>
              <h2>이미지 만들기</h2>
            </div>
            <span className="panel-index">01</span>
          </div>

          <CreditBalance credits={credits} loading={creditsLoading} error={creditsError} onRetry={() => void refreshCredits()} />

          <div className="mode-tabs" role="tablist" aria-label="이미지 작업 모드">
            <button
              aria-selected={mode === "edit"}
              className={mode === "edit" ? "mode-tab is-active" : "mode-tab"}
              onClick={() => setMode("edit")}
              role="tab"
              type="button"
            >
              <Icon name="image" size={16} /> 이미지 편집
            </button>
            <button
              aria-selected={mode === "create"}
              className={mode === "create" ? "mode-tab is-active" : "mode-tab"}
              onClick={() => setMode("create")}
              role="tab"
              type="button"
            >
              <Icon name="sparkles" size={16} /> 새 이미지 생성
            </button>
          </div>

          {mode === "edit" && (
            <section className="form-section reference-section">
              <div className="section-label">
                <span>참조 이미지</span>
                <span className="optional-label">업로드 필수</span>
              </div>
              <div className="reference-card">
                <div className="reference-thumb">
                  <Image alt="참조 인물 미리보기" fill sizes="64px" src={referenceImage} unoptimized />
                </div>
                <div className="reference-copy">
                  <strong>{referenceFile ? referenceFile.name : "이미지를 선택해 주세요"}</strong>
                  <span>PNG, JPEG, WebP · 최대 900KB</span>
                </div>
                <button
                  aria-label="참조 이미지 업로드"
                  className="icon-button"
                  onClick={() => uploadInput.current?.click()}
                  type="button"
                >
                  <Icon name="upload" size={16} />
                </button>
                <input
                  accept="image/png,image/jpeg,image/webp"
                  className="visually-hidden"
                  onChange={(event) => chooseFile(event.target.files?.[0])}
                  ref={uploadInput}
                  type="file"
                />
              </div>
              <p className="helper-text">편집 시 참조 이미지가 Replicate로 전송됩니다. 얼굴 보존과 특정 영역 편집은 보장되지 않아요.</p>
            </section>
          )}

          <section className="form-section">
            <div className="section-label">
              <label htmlFor="prompt">프롬프트</label>
              <span className="char-count">{prompt.length} / 500</span>
            </div>
            <textarea
              id="prompt"
              maxLength={500}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder="만들고 싶은 이미지의 장면과 분위기를 적어주세요."
              value={prompt}
            />
            <div className="preset-row" aria-label="프롬프트 예시">
              {examples.map((example, index) => (
                <button
                  className={`preset-chip${selectedExample === index ? " is-selected" : ""}`}
                  key={example.name}
                  onClick={() => {
                    setSelectedExample(index);
                    setPrompt(example.prompt);
                    setResult(null);
                  }}
                  type="button"
                >
                  {example.name}
                </button>
              ))}
            </div>
          </section>

          <section className="form-section output-section">
            <div className="section-label"><span>출력 설정</span><span className="helper-inline">고해상도</span></div>
            <div className="setting-label">화면 비율</div>
            <div className="ratio-options" role="group" aria-label="화면 비율">
              {["1:1", "2:3", "3:2", "16:9"].map((ratio) => (
                <button
                  aria-pressed={aspectRatio === ratio}
                  className={aspectRatio === ratio ? "ratio-option is-active" : "ratio-option"}
                  key={ratio}
                  onClick={() => setAspectRatio(ratio)}
                  type="button"
                >
                  <span className={`ratio-icon ratio-${ratio.replace(":", "-")}`} />
                  {ratio}
                </button>
              ))}
            </div>
            <div className="setting-label">품질</div>
            <div className="quality-options" role="group" aria-label="이미지 품질">
              {imageQualities.map((option) => (
                <button
                  aria-pressed={quality === option}
                  className={quality === option ? "ratio-option is-active" : "ratio-option"}
                  disabled={option === "high" && credits !== null && credits.high_remaining === 0}
                  key={option}
                  onClick={() => setQuality(option)}
                  type="button"
                >
                  {option}
                </button>
              ))}
            </div>
            <p className="helper-text">Low {generationCreditCosts.low} · Medium {generationCreditCosts.medium} · High {generationCreditCosts.high} 크레딧</p>
          </section>

          <button
            className="button-primary generate-button"
            disabled={isGenerating || creditsLoading || Boolean(creditsError) || credits === null || cannotAfford || highUnavailable}
            onClick={generate}
            type="button"
          >
            <Icon name="sparkles" size={17} />
            {isGenerating ? "생성 및 저장 중..." : mode === "edit" ? "이미지 편집 시작" : "이미지 생성 시작"}
            <span className="button-credit">1회 비용 {creditCost} 크레딧</span>
          </button>
          <p className="privacy-note"><Icon name="lock" size={13} /> 분당 3회 · UTC 하루 30회 요청 시도 제한 · 실패 시 크레딧은 차감되지 않습니다.</p>
        </aside>

        <section className="canvas-column" aria-label="작업 캔버스">
          <div className="canvas-card">
            <div className="canvas-toolbar">
              <div className="canvas-title">
                <span className="canvas-live-dot" />
                <strong>미리보기 캔버스</strong>
                <span className="preview-tag">{result ? "내 생성 이미지" : "STITCH 예시"}</span>
              </div>
              <div className="canvas-actions">
                <button
                  aria-pressed={compare}
                  className={`toolbar-button${compare ? " is-active" : ""}`}
                  disabled={Boolean(result) && (!result?.reference || result.reference !== referenceFile)}
                  onClick={() => setCompare((value) => !value)}
                  type="button"
                >
                  <Icon name="layers" size={15} /> {compare ? "비교 보기" : "원본 비교"}
                </button>
                {result ? (
                  <a aria-label="생성 이미지 다운로드" className="icon-button canvas-download" download href={`/api/images/${result.id}?download=1`}>
                    <Icon name="download" size={16} />
                  </a>
                ) : (
                  <button aria-label="미리보기 다운로드" className="icon-button canvas-download" onClick={() => setNotice("예시 이미지는 보관함에서 다운로드할 수 있어요.")} type="button">
                    <Icon name="download" size={16} />
                  </button>
                )}
                <button aria-label="캔버스 추가 메뉴" className="icon-button canvas-more" onClick={() => setNotice("추가 캔버스 도구는 연동 후 제공됩니다.")} type="button">
                  <Icon name="more" size={17} />
                </button>
              </div>
            </div>

            <div className={`canvas-stage${isGenerating ? " is-generating" : compare ? " is-comparing" : ""}`}>
              {isGenerating ? (
                <div className="canvas-loading" role="status">
                  <span className="visually-hidden">이미지를 생성하고 저장하고 있습니다.</span>
                  <div className="canvas-loading-circle" aria-hidden="true">
                    <div className="canvas-loading-ring" />
                    <span className="canvas-loading-letters">
                      {Array.from("Generating", (letter, index) => (
                        <span className="canvas-loading-letter" key={index} style={{ animationDelay: `${index * 0.1}s` }}>{letter}</span>
                      ))}
                    </span>
                  </div>
                  <p aria-hidden="true">이미지를 만들고 있어요</p>
                </div>
              ) : (
                <>
                  {compare && (
                    <div className="compare-panel">
                      <Image alt="원본 참조 이미지" fill sizes="(max-width: 700px) 90vw, 35vw" src={referenceImage} unoptimized />
                      <span className="image-caption"><Icon name="lock" size={12} /> 원본</span>
                    </div>
                  )}
                  <div className="result-panel">
                    <Image
                      alt={result ? "생성된 이미지" : `${activeExample.name} 예시 이미지`}
                      className="canvas-artwork"
                      fill
                      priority
                      sizes="(max-width: 700px) 90vw, 60vw"
                      src={result ? `/api/images/${result.id}` : activeExample.image}
                      unoptimized={Boolean(result)}
                    />
                    <span className="image-caption"><Icon name="sparkles" size={12} /> {result ? "내 생성 이미지" : `${activeExample.name} · 예시 이미지`}</span>
                    {!result && <span className="canvas-watermark">PERSONACANVAS / PREVIEW</span>}
                  </div>
                </>
              )}
            </div>

            <div className="canvas-meta">
              <div>
                <span className="meta-label">PROMPT</span>
                <p>{result?.prompt ?? (prompt || "프롬프트를 입력하면 이곳에 표시됩니다.")}</p>
              </div>
              <span className="meta-ratio">{result?.ratio ?? aspectRatio}</span>
            </div>
          </div>

          <div className="recent-section">
            <div className="recent-heading">
              <div><h2>스타일 미리보기</h2><p>예시를 눌러 프롬프트를 바꿔보세요.</p></div>
              <span>{examples.length} PREVIEWS</span>
            </div>
            <div className="recent-grid">
              {examples.map((example, index) => (
                <button
                  aria-pressed={selectedExample === index}
                  className={`recent-card${selectedExample === index ? " is-selected" : ""}`}
                  key={example.name}
                  onClick={() => {
                    setSelectedExample(index);
                    setPrompt(example.prompt);
                    setResult(null);
                  }}
                  type="button"
                >
                  <span className="recent-thumb">
                    <Image alt="" fill sizes="(max-width: 600px) 30vw, 140px" src={example.image} />
                  </span>
                  <span className="recent-copy"><strong>{example.name}</strong><small>STITCH 예시 이미지</small></span>
                  <Icon name="arrow-up-right" size={15} className="recent-arrow" />
                </button>
              ))}
            </div>
          </div>
        </section>
      </div>

      {notice && (
        <div className="toast-message" role="status">
          <span><Icon name="image" size={17} /></span>
          <p>{notice}</p>
          <button aria-label="알림 닫기" onClick={() => setNotice("")} type="button"><Icon name="x" size={16} /></button>
        </div>
      )}
    </div>
  );
}
