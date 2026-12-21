"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Icon } from "./ui-icon";

const navigation = [
  { href: "/dashboard", label: "스튜디오", icon: "sparkles" as const },
  { href: "/gallery", label: "내 보관함", icon: "grid" as const },
  { href: "/billing", label: "요금제", icon: "wallet" as const },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <div className="app-frame">
      <header className="topbar">
        <Link className="brand" href="/" aria-label="PersonaCanvas 홈">
          <span className="brand-mark">
            <Icon name="sparkles" size={19} />
          </span>
          <span>persona<span className="brand-light">canvas</span></span>
        </Link>

        <button
          aria-expanded={menuOpen}
          aria-label={menuOpen ? "메뉴 닫기" : "메뉴 열기"}
          className="mobile-menu-button"
          onClick={() => setMenuOpen((open) => !open)}
          type="button"
        >
          <Icon name={menuOpen ? "x" : "menu"} />
        </button>

        <nav className={`main-nav${menuOpen ? " is-open" : ""}`} aria-label="주 메뉴">
          {navigation.map((item) => {
            const active = pathname === item.href;
            return (
              <Link
                aria-current={active ? "page" : undefined}
                className={`nav-link${active ? " is-active" : ""}`}
                href={item.href}
                key={item.href}
                onClick={() => setMenuOpen(false)}
              >
                <Icon name={item.icon} size={16} />
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="topbar-actions">
          <span className="setup-pill"><span /> 연동 준비 중</span>
          <Link className="avatar-link" href="/login" aria-label="로그인">
            <span className="avatar-placeholder">P</span>
            <span className="avatar-label">로그인</span>
          </Link>
        </div>
      </header>
      <main className="page-content">{children}</main>
      <footer className="app-footer">
        <span>PersonaCanvas</span>
        <span>얼굴은 그대로, 스타일은 자유롭게.</span>
      </footer>
    </div>
  );
}
