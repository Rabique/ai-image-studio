"use client";

import Image from "next/image";
import Link from "next/link";
import { useMemo, useState } from "react";
import { AppShell } from "../components/app-shell";
import { Icon } from "../components/ui-icon";

const artworks = [
  { title: "네온 서울 스트리트", description: "비 오는 밤 네온사인이 비치는 서울 골목, 시네마틱 조명", image: "/personacanvas/neon-seoul.webp", type: "edit", kind: "얼굴 고정 편집", date: "오늘" },
  { title: "파리 카페 필름 화보", description: "따스한 오후 햇살이 비치는 파리 카페 테라스", image: "/personacanvas/paris-cafe.webp", type: "edit", kind: "얼굴 고정 편집", date: "오늘" },
  { title: "보타닉 3D 일러스트", description: "신비로운 유리 온실, 보타닉 감성의 3D 디지털 일러스트", image: "/personacanvas/botanical-3d.webp", type: "edit", kind: "얼굴 고정 편집", date: "어제" },
  { title: "전시 그래픽 포스터", description: "딥 틸과 코랄 컬러의 기하학적 그래픽 전시 포스터", image: "/personacanvas/exhibition-poster.webp", type: "create", kind: "새 이미지 생성", date: "어제" },
  { title: "미니멀 스킨케어 보틀", description: "아침 햇살과 트래버틴 스톤 위의 스킨케어 제품 화보", image: "/personacanvas/skincare-product.webp", type: "create", kind: "새 이미지 생성", date: "12월 18일" },
  { title: "캐릭터 프로필", description: "얼굴 특징점 잠금용 참조 캐릭터 이미지", image: "/personacanvas/portrait.webp", type: "original", kind: "참조 이미지", date: "12월 17일" },
];

const filters = [
  { value: "all", label: "전체" },
  { value: "edit", label: "얼굴 고정 편집" },
  { value: "create", label: "새 이미지 생성" },
  { value: "original", label: "참조 이미지" },
];

export default function GalleryPage() {
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [favorites, setFavorites] = useState<string[]>([]);

  const visibleArtworks = useMemo(
    () =>
      artworks.filter((artwork) => {
        const matchesFilter = filter === "all" || artwork.type === filter;
        const matchesQuery = `${artwork.title} ${artwork.description}`
          .toLowerCase()
          .includes(query.trim().toLowerCase());
        return matchesFilter && matchesQuery;
      }),
    [filter, query],
  );

  function toggleFavorite(title: string) {
    setFavorites((current) =>
      current.includes(title)
        ? current.filter((favorite) => favorite !== title)
        : [...current, title],
    );
  }

  return (
    <AppShell>
      <div className="library-page">
        <div className="page-heading library-heading">
          <div>
            <div className="eyebrow"><span className="eyebrow-dot" /> YOUR CREATIVE SPACE</div>
            <h1>내 보관함</h1>
            <p>작업 예시와 참조 이미지를 한곳에서 둘러보세요.</p>
          </div>
          <Link className="button-primary library-create" href="/dashboard">
            <Icon name="sparkles" size={16} /> 새 작업 시작
          </Link>
        </div>

        <section className="library-summary" aria-label="보관함 요약">
          <div className="summary-intro">
            <span className="summary-icon"><Icon name="image" size={19} /></span>
            <div><strong>샘플 갤러리</strong><p>화면 미리보기용 Stitch 예시 이미지</p></div>
          </div>
          <div className="summary-count"><strong>06</strong><span>예시 이미지</span></div>
          <div className="summary-count"><strong>03</strong><span>얼굴 고정 편집</span></div>
          <div className="summary-count"><strong>02</strong><span>새 이미지 생성</span></div>
        </section>

        <div className="gallery-toolbar">
          <div className="filter-tabs" role="group" aria-label="이미지 유형 필터">
            {filters.map((item) => (
              <button
                aria-pressed={filter === item.value}
                className={`filter-tab${filter === item.value ? " is-active" : ""}`}
                key={item.value}
                onClick={() => setFilter(item.value)}
                type="button"
              >
                {item.label}
                <span>{item.value === "all" ? artworks.length : artworks.filter((artwork) => artwork.type === item.value).length}</span>
              </button>
            ))}
          </div>
          <label className="search-field">
            <Icon name="search" size={17} />
            <input onChange={(event) => setQuery(event.target.value)} placeholder="이미지 검색" value={query} />
            {query && <button aria-label="검색어 지우기" onClick={() => setQuery("")} type="button"><Icon name="x" size={14} /></button>}
          </label>
        </div>

        {visibleArtworks.length > 0 ? (
          <div className="gallery-grid">
            {visibleArtworks.map((artwork, index) => {
              const isFavorite = favorites.includes(artwork.title);
              return (
                <article className="artwork-card" key={artwork.title}>
                  <div className={`artwork-image${index === 3 || index === 4 ? " is-landscape" : ""}`}>
                    <Image alt={artwork.title} fill priority={index === 0} sizes="(max-width: 640px) 100vw, (max-width: 1000px) 50vw, 33vw" src={artwork.image} />
                    <span className="artwork-kind">{artwork.kind}</span>
                    <button
                      aria-label={isFavorite ? `${artwork.title} 즐겨찾기 해제` : `${artwork.title} 즐겨찾기`}
                      aria-pressed={isFavorite}
                      className={`favorite-button${isFavorite ? " is-favorite" : ""}`}
                      onClick={() => toggleFavorite(artwork.title)}
                      type="button"
                    >
                      <Icon name="heart" size={17} />
                    </button>
                    <a className="artwork-download" download href={artwork.image} aria-label={`${artwork.title} 다운로드`}>
                      <Icon name="download" size={16} />
                    </a>
                  </div>
                  <div className="artwork-info">
                    <div className="artwork-title-row"><h2>{artwork.title}</h2><span>{artwork.date}</span></div>
                    <p>{artwork.description}</p>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="empty-state">
            <span className="empty-icon"><Icon name="search" size={22} /></span>
            <h2>검색 결과가 없어요</h2>
            <p>다른 단어를 검색하거나 필터를 바꿔보세요.</p>
            <button className="button-secondary" onClick={() => { setQuery(""); setFilter("all"); }} type="button">필터 초기화</button>
          </div>
        )}
      </div>
    </AppShell>
  );
}
