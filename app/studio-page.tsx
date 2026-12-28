"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import { imageQualities } from "../lib/image-generation";
import { generationCreditCosts } from "../lib/billing/catalog";
import { prepareReferenceImage } from "../lib/reference-image";
import { Icon } from "./components/ui-icon";

const exampleImage = "/personacanvas/neon-seoul.webp";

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
      <span>Credit</span>
      {loading ? <strong role="status">확인 중...</strong>
        : error ? <div className="studio-balance-error" role="alert"><p>{error}</p><button type="button" onClick={onRetry}>다시 확인</button></div>
        : credits ? <>
          <div className="studio-balance-values" role="status">
            <strong className="studio-balance-number">{credits.balance.toLocaleString("ko-KR")}</strong>
            <small>high <span className="studio-balance-number">{credits.high_remaining.toLocaleString("ko-KR")}</span></small>
          </div>
          <button className="studio-balance-refresh" type="button" onClick={onRetry} aria-label="크레딧 잔액 새로고침" title="크레딧 잔액 새로고침">
            <Icon name="refresh" size={20} />
          </button>
        </>
        : <div className="studio-balance-error" role="alert"><p>크레딧 정보를 확인하지 못했습니다.</p><button type="button" onClick={onRetry}>다시 확인</button></div>}
    </div>
  );
}

export function StudioPage() {
  const [mode, setMode] = useState<"edit" | "create">("edit");
  const [prompt, setPrompt] = useState("");
  const [aspectRatio, setAspectRatio] = useState("9:16");
  const [quality, setQuality] = useState<(typeof imageQualities)[number]>("low");
  const [compare, setCompare] = useState(false);
  const [referencePreview, setReferencePreview] = useState<string | null>(null);
  const [referenceFile, setReferenceFile] = useState<File | null>(null);
  const [isPreparingReference, setIsPreparingReference] = useState(false);
  const [result, setResult] = useState<{ id: string; prompt: string; ratio: string; reference: File | null } | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [notice, setNotice] = useState("");
  const [credits, setCredits] = useState<CreditSummary | null>(null);
  const [creditsLoading, setCreditsLoading] = useState(true);
  const [creditsError, setCreditsError] = useState("");
  const uploadInput = useRef<HTMLInputElement>(null);
  const referenceSelection = useRef(0);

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

  useEffect(() => () => { referenceSelection.current++; }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void refreshCredits(), 0);
    return () => window.clearTimeout(timer);
  }, [refreshCredits]);

  const referenceImage = referencePreview ?? "/personacanvas/portrait.webp";
  const creditCost = generationCreditCosts[quality];
  const cannotAfford = credits !== null && credits.balance < creditCost;
  const highUnavailable = quality === "high" && credits !== null && credits.high_remaining === 0;

  async function chooseFile(file?: File) {
    if (!file) return;
    const selection = ++referenceSelection.current;
    setReferenceFile(null);
    setReferencePreview(null);
    setCompare(false);
    setIsPreparingReference(true);
    setNotice("");
    try {
      const prepared = await prepareReferenceImage(file);
      if (selection !== referenceSelection.current) return;
      setReferenceFile(prepared);
      setReferencePreview(URL.createObjectURL(prepared));
      setNotice(prepared === file ? "참조 이미지 미리보기를 업데이트했어요." : "참조 이미지를 900KB 이하로 압축했어요.");
    } catch (error) {
      if (selection !== referenceSelection.current) return;
      setNotice(error instanceof Error ? error.message : "이미지를 처리하지 못했습니다. 다른 이미지를 선택해 주세요.");
    } finally {
      if (selection === referenceSelection.current) setIsPreparingReference(false);
    }
  }

  async function generate() {
    if (isGenerating) return;
    if (mode === "edit" && isPreparingReference) {
      setNotice("참조 이미지 처리가 끝날 때까지 기다려 주세요.");
      return;
    }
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
        </div>
      </div>

      <div className="workspace-grid">
        <aside className="control-panel">
          <div className="panel-header">
            <div className="panel-title-row">
              <div>
                <h2>이미지 만들기</h2>
              </div>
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
            </div>
            <CreditBalance credits={credits} loading={creditsLoading} error={creditsError} onRetry={() => void refreshCredits()} />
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
                  <strong>{isPreparingReference ? "이미지 처리 중..." : referenceFile ? referenceFile.name : "이미지를 선택해 주세요"}</strong>
                  <span>PNG, JPEG, WebP</span>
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
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    void chooseFile(file);
                  }}
                  ref={uploadInput}
                  type="file"
                />
              </div>
            </section>
          )}

          <section className="form-section prompt-section">
            <div className="section-label">
              <label htmlFor="prompt">프롬프트</label>
              <span className="char-count">{prompt.length} / 500</span>
            </div>
            <div className="prompt-input-frame">
              <textarea
                id="prompt"
                maxLength={500}
                onChange={(event) => setPrompt(event.target.value)}
                placeholder="만들고 싶은 이미지의 장면과 분위기를 적어주세요."
                value={prompt}
              />
            </div>
          </section>

          <section className="form-section output-section">
            <div className="section-label"><span>출력 설정</span></div>
            <div className="output-settings">
              <div>
                <div className="setting-label">화면 비율</div>
                <div className="ratio-options" role="group" aria-label="화면 비율">
                  {["1:1", "9:16", "16:9"].map((ratio) => (
                    <button
                      aria-pressed={aspectRatio === ratio}
                      className={aspectRatio === ratio ? "ratio-option is-active" : "ratio-option"}
                      key={ratio}
                      onClick={() => setAspectRatio(ratio)}
                      type="button"
                    >
                      {ratio}
                    </button>
                  ))}
                </div>
              </div>
              <div>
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
              </div>
            </div>
            <p className="helper-text"><span className="credit-cost-bracket">[</span> Low {generationCreditCosts.low} · Medium {generationCreditCosts.medium} · High {generationCreditCosts.high} 크레딧 <span className="credit-cost-bracket">]</span></p>
          </section>

          <button
            className={`button-primary generate-button${mode === "edit" ? " is-edit" : ""}`}
            disabled={isGenerating || (mode === "edit" && isPreparingReference) || creditsLoading || Boolean(creditsError) || credits === null || cannotAfford || highUnavailable}
            onClick={generate}
            type="button"
          >
            <Icon name="sparkles" size={17} />
            <span className="generate-button-label">{isGenerating ? "생성 및 저장 중..." : mode === "edit" ? "이미지 편집 시작" : "이미지 생성 시작"}</span>
            {mode === "edit" && !isGenerating && <span className="generate-action-icon" aria-hidden="true"><Icon name="enter" size={16} /></span>}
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
                      alt={result ? "생성된 이미지" : "서울 네온 거리 예시 이미지"}
                      className="canvas-artwork"
                      fill
                      priority
                      sizes="(max-width: 700px) 90vw, (max-width: 1300px) 94vw, 1240px"
                      src={result ? `/api/images/${result.id}` : exampleImage}
                      unoptimized={Boolean(result)}
                    />
                    <span className="image-caption"><Icon name="sparkles" size={12} /> {result ? "내 생성 이미지" : "예시 이미지"}</span>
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
