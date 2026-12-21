"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { Icon } from "./components/ui-icon";

const examples = [
  { name: "네온 서울", image: "/personacanvas/neon-seoul.webp", prompt: "비 오는 밤 네온사인이 비치는 서울 골목, 시네마틱 조명" },
  { name: "파리 필름 화보", image: "/personacanvas/paris-cafe.webp", prompt: "따스한 오후 햇살이 비치는 파리 카페 테라스" },
  { name: "보타닉 3D", image: "/personacanvas/botanical-3d.webp", prompt: "신비로운 유리 온실, 보타닉 감성의 3D 일러스트" },
];

export function StudioPage() {
  const [mode, setMode] = useState<"edit" | "create">("edit");
  const [prompt, setPrompt] = useState(examples[0].prompt);
  const [selectedExample, setSelectedExample] = useState(0);
  const [aspectRatio, setAspectRatio] = useState("2:3");
  const [compare, setCompare] = useState(false);
  const [referencePreview, setReferencePreview] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const uploadInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!referencePreview) return;
    return () => URL.revokeObjectURL(referencePreview);
  }, [referencePreview]);

  const activeExample = examples[selectedExample];
  const referenceImage = referencePreview ?? "/personacanvas/portrait.webp";

  function chooseFile(file?: File) {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setNotice("이미지 파일만 업로드할 수 있어요.");
      return;
    }
    setReferencePreview(URL.createObjectURL(file));
    setNotice("참조 이미지 미리보기를 업데이트했어요.");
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
          <span><strong>얼굴 정체성 보호</strong><small>보존 모델 연동 후 제공돼요</small></span>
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

          <div className="mode-tabs" role="tablist" aria-label="이미지 작업 모드">
            <button
              aria-selected={mode === "edit"}
              className={mode === "edit" ? "mode-tab is-active" : "mode-tab"}
              onClick={() => setMode("edit")}
              role="tab"
              type="button"
            >
              <Icon name="lock" size={16} /> 얼굴 고정 편집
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
                <span className="optional-label">얼굴 고정</span>
              </div>
              <div className="reference-card">
                <div className="reference-thumb">
                  <Image alt="참조 인물 미리보기" fill sizes="64px" src={referenceImage} unoptimized />
                </div>
                <div className="reference-copy">
                  <strong>{referencePreview ? "새 참조 이미지" : "캐릭터 프로필"}</strong>
                  <span><Icon name="lock" size={12} /> 모델 연동 후 적용</span>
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
                  accept="image/*"
                  className="visually-hidden"
                  onChange={(event) => chooseFile(event.target.files?.[0])}
                  ref={uploadInput}
                  type="file"
                />
              </div>
              <p className="helper-text">참조 이미지는 브라우저에서 미리보기됩니다. AI 편집은 모델 연동 후 가능해요.</p>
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
                  }}
                  type="button"
                >
                  {example.name}
                </button>
              ))}
            </div>
          </section>

          {mode === "edit" && (
            <section className="form-section">
              <div className="section-label"><span>변경할 항목</span><span className="helper-inline">여러 개 선택 가능</span></div>
              <div className="scope-chips">
                <span className="scope-chip is-selected"><Icon name="check" size={13} /> 의상</span>
                <span className="scope-chip is-selected"><Icon name="check" size={13} /> 배경</span>
                <span className="scope-chip"><Icon name="sparkles" size={13} /> 조명</span>
                <span className="scope-chip"><Icon name="image" size={13} /> 화풍</span>
              </div>
            </section>
          )}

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
          </section>

          <button
            className="button-primary generate-button"
            onClick={() => setNotice("이미지 생성 API가 아직 연결되지 않았어요. 모델 API 연동 후 이 버튼에서 생성 요청을 처리할 수 있습니다.")}
            type="button"
          >
            <Icon name="sparkles" size={17} />
            {mode === "edit" ? "얼굴 고정 편집 시작" : "이미지 생성 시작"}
            <span className="button-credit">연동 대기</span>
          </button>
          <p className="privacy-note"><Icon name="lock" size={13} /> 업로드 이미지는 현재 브라우저에서만 미리보기 돼요.</p>
        </aside>

        <section className="canvas-column" aria-label="작업 캔버스">
          <div className="canvas-card">
            <div className="canvas-toolbar">
              <div className="canvas-title">
                <span className="canvas-live-dot" />
                <strong>미리보기 캔버스</strong>
                <span className="preview-tag">STITCH 예시</span>
              </div>
              <div className="canvas-actions">
                <button
                  aria-pressed={compare}
                  className={`toolbar-button${compare ? " is-active" : ""}`}
                  onClick={() => setCompare((value) => !value)}
                  type="button"
                >
                  <Icon name="layers" size={15} /> {compare ? "비교 보기" : "원본 비교"}
                </button>
                <button
                  aria-label="미리보기 다운로드"
                  className="icon-button canvas-download"
                  onClick={() => setNotice("예시 이미지 다운로드는 보관함에서 이미지 카드를 선택해 이용할 수 있어요.")}
                  type="button"
                >
                  <Icon name="download" size={16} />
                </button>
                <button aria-label="캔버스 추가 메뉴" className="icon-button canvas-more" onClick={() => setNotice("추가 캔버스 도구는 연동 후 제공됩니다.")} type="button">
                  <Icon name="more" size={17} />
                </button>
              </div>
            </div>

            <div className={`canvas-stage${compare ? " is-comparing" : ""}`}>
              {compare && (
                <div className="compare-panel">
                  <Image alt="원본 참조 이미지" fill sizes="(max-width: 700px) 90vw, 35vw" src={referenceImage} unoptimized />
                  <span className="image-caption"><Icon name="lock" size={12} /> 원본</span>
                </div>
              )}
              <div className="result-panel">
                <Image
                  alt={`${activeExample.name} 예시 이미지`}
                  className="canvas-artwork"
                  fill
                  priority
                  sizes="(max-width: 700px) 90vw, 60vw"
                  src={activeExample.image}
                />
                <span className="image-caption"><Icon name="sparkles" size={12} /> {activeExample.name} · 예시 이미지</span>
                <span className="canvas-watermark">PERSONACANVAS / PREVIEW</span>
              </div>
            </div>

            <div className="canvas-meta">
              <div>
                <span className="meta-label">PROMPT</span>
                <p>{prompt || "프롬프트를 입력하면 이곳에 표시됩니다."}</p>
              </div>
              <span className="meta-ratio">{aspectRatio}</span>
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
