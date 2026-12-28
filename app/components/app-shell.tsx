"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { AuthAccount, AuthError } from "./auth-account";
import { Icon } from "./ui-icon";

const navigation = [
  { href: "/dashboard", label: "Studio", icon: "sparkles" as const },
  { href: "/gallery", label: "My Gallery", icon: "grid" as const },
  { href: "/billing", label: "Price", icon: "wallet" as const },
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
          <span className="setup-pill"><span /> 크레딧 기반 생성</span>
          <AuthAccount />
        </div>
      </header>
      <AuthError />
      <main className="page-content">{children}</main>
      <footer className="app-footer">
        <span>PersonaCanvas</span>
        <span>아이디어를 자유로운 이미지로.</span>
      </footer>
    </div>
  );
}
