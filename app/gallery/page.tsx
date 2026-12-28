"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { galleryImageUrl, loadGalleryPage, type GalleryImage, type GalleryPosition } from "../../lib/gallery";
import { AppShell } from "../components/app-shell";
import { useAuth } from "../components/auth-provider";
import { Icon } from "../components/ui-icon";
import "./gallery.css";

const development = process.env.NODE_ENV === "development";

function Gallery({ userId }: { userId: string | null }) {
  const [images, setImages] = useState<GalleryImage[]>([]);
  const [loading, setLoading] = useState(true);
  const [hasMore, setHasMore] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [selected, setSelected] = useState<GalleryImage | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [copyStatus, setCopyStatus] = useState("");
  const position = useRef<GalleryPosition>({ cursor: null, realDone: !userId, sampleOffset: 0 });
  const inFlight = useRef(false);
  const generation = useRef(0);
  const sentinel = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  const loadMore = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    const currentGeneration = generation.current;
    setLoading(true);
    setLoadError("");
    try {
      const page = await loadGalleryPage(userId, position.current, development);
      if (currentGeneration !== generation.current) return;
      position.current = page.position;
      setImages((current) => [...current, ...page.images]);
      setHasMore(page.hasMore);
    } catch (error) {
      if (currentGeneration !== generation.current) return;
      console.error("Gallery load failed:", error);
      setLoadError("이미지를 불러오지 못했습니다. 다시 시도해 주세요.");
    } finally {
      if (currentGeneration === generation.current) {
        inFlight.current = false;
        setLoading(false);
      }
    }
  }, [userId]);

  useEffect(() => {
    void loadMore();
    return () => {
      generation.current += 1;
      inFlight.current = false;
    };
  }, [loadMore]);

  useEffect(() => {
    const element = sentinel.current;
    if (!element || !hasMore || loading || loadError) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) void loadMore();
    }, { rootMargin: "200px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasMore, loading, loadError, loadMore]);

  useEffect(() => {
    if (selected && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [selected]);

  async function deleteImage(image: GalleryImage) {
    if (deletingId || !window.confirm(image.sample
      ? "이 샘플을 화면에서 삭제하시겠습니까?"
      : "이미지를 영구 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.")) return;
    setDeletingId(image.id);
    setActionError("");
    try {
      if (!image.sample) {
        const response = await fetch(`/api/images/${image.id}`, { method: "DELETE" });
        if (!response.ok) throw new Error(await response.text());
      }
      setImages((current) => current.filter((item) => item.id !== image.id || item.sample !== image.sample));
      if (selected?.id === image.id && selected.sample === image.sample) dialog.current?.close();
    } catch (error) {
      console.error("Image deletion failed:", error);
      setActionError(error instanceof Error && error.message ? error.message : "이미지를 삭제하지 못했습니다. 다시 시도해 주세요.");
    } finally {
      setDeletingId(null);
    }
  }

  async function copyPrompt(prompt: string) {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopyStatus("프롬프트를 복사했습니다.");
    } catch (error) {
      console.error("Prompt copy failed:", error);
      setCopyStatus("복사하지 못했습니다. 다시 시도해 주세요.");
    }
  }

  function downloadUrl(image: GalleryImage) {
    return image.sample
      ? `/_next/image?url=${encodeURIComponent(galleryImageUrl(image))}&w=1080&q=75`
      : `/api/images/${image.id}?download=1`;
  }

  return (
    <section aria-label="내 생성 이미지" className="personal-gallery">
      <div className="recent-heading"><div><h2>내 생성 이미지</h2><p>로그인한 계정에 저장된 이미지입니다.{development && " 개발 환경에서는 샘플 이미지도 표시됩니다."}</p></div></div>
      {!userId && <p>개인 이미지를 보려면 <Link href="/auth">로그인</Link>해 주세요.</p>}
      {actionError && <p role="alert">{actionError}</p>}
      <div className="gallery-grid">
        {images.map((image) => (
          <article className="artwork-card" key={`${image.sample ? "sample" : "image"}-${image.id}`}>
            <div className="artwork-image">
              <button className="gallery-image-button" type="button" aria-label={image.sample ? "샘플 이미지 상세 보기" : "생성 이미지 상세 보기"}
                onClick={() => { setCopyStatus(""); setActionError(""); setSelected(image); }}>
                <Image alt={image.sample ? "개발용 샘플 이미지" : image.prompt} fill sizes="(max-width: 760px) 50vw, 25vw" src={galleryImageUrl(image)} unoptimized={!image.sample} />
              </button>
              {image.sample && <span className="artwork-kind">개발용 샘플</span>}
              <div className="gallery-card-actions">
                <a download={image.sample ? `sample-${image.id}.jpg` : true} href={downloadUrl(image)} aria-label="이미지 다운로드" title="다운로드"><Icon name="download" size={16} /></a>
                <button type="button" disabled={deletingId !== null} onClick={() => void deleteImage(image)} aria-label="이미지 삭제" title="삭제"><Icon name="trash" size={16} /></button>
              </div>
            </div>
          </article>
        ))}
      </div>
      {loading && <p role="status">이미지를 불러오고 있습니다.</p>}
      {loadError && <p role="alert">{loadError} <button type="button" onClick={() => void loadMore()}>다시 시도</button></p>}
      {!loading && !loadError && images.length === 0 && userId && <p>아직 저장된 이미지가 없습니다.</p>}
      {hasMore && !loadError && <div ref={sentinel} className="gallery-load-more">
        <button type="button" className="button-secondary" disabled={loading} onClick={() => void loadMore()}>이미지 더 보기</button>
      </div>}
      <dialog ref={dialog} className="gallery-dialog" aria-labelledby="gallery-dialog-title" onClose={() => setSelected(null)}>
        {selected && <>
          <div className="gallery-dialog-image">
            <Image alt={selected.sample ? "개발용 샘플 이미지" : selected.prompt} fill sizes="(max-width: 760px) 90vw, 60vw" src={galleryImageUrl(selected)} unoptimized={!selected.sample} />
          </div>
          <div className="gallery-dialog-details">
            <button type="button" className="gallery-dialog-close" onClick={() => dialog.current?.close()} aria-label="닫기"><Icon name="x" size={20} /></button>
            <h2 id="gallery-dialog-title">이미지 상세</h2>
            {selected.sample && <p>개발용 샘플 이미지</p>}
            <div className="gallery-prompt">
              <div><h3>사용자 프롬프트</h3>{selected.prompt && <button type="button" onClick={() => void copyPrompt(selected.prompt)} aria-label="사용자 프롬프트 복사" title="복사"><Icon name="copy" size={17} /></button>}</div>
              <p>{selected.prompt || "샘플에는 프롬프트가 없습니다."}</p>
            </div>
            <div className="gallery-prompt"><div><h3>매직 프롬프트</h3></div><p>매직 프롬프트가 없습니다.</p></div>
            <p role="status">{copyStatus}</p>
            <div className="gallery-date"><strong>생성일</strong><span>{selected.created_at ? new Date(selected.created_at).toLocaleString("ko-KR") : "샘플 이미지"}</span></div>
            {actionError && <p role="alert">{actionError}</p>}
            <div className="gallery-dialog-actions">
              <button type="button" className="button-secondary" disabled={deletingId !== null} onClick={() => void deleteImage(selected)}><Icon name="trash" size={16} /> 삭제</button>
              <a className="button-primary" download={selected.sample ? `sample-${selected.id}.jpg` : true} href={downloadUrl(selected)}><Icon name="download" size={16} /> 다운로드</a>
            </div>
          </div>
        </>}
      </dialog>
    </section>
  );
}

export default function GalleryPage() {
  const { user, isLoading, error } = useAuth();
  return (
    <AppShell>
      <div className="library-page">
        <div className="page-heading library-heading">
          <div><div className="eyebrow"><span className="eyebrow-dot" /> YOUR CREATIVE SPACE</div><h1>내 보관함</h1><p>생성한 이미지를 한곳에서 둘러보세요.</p></div>
          <Link className="button-primary library-create" href="/dashboard"><Icon name="sparkles" size={16} /> 새 작업 시작</Link>
        </div>
        {isLoading ? <p role="status">로그인 상태를 확인하고 있습니다.</p>
          : error ? <p role="alert">로그인 상태를 확인하지 못했습니다.</p>
          : <Gallery key={user?.id ?? "anonymous"} userId={user?.id ?? null} />}
      </div>
    </AppShell>
  );
}
