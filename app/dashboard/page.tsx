import { io } from "next/cache";
import localFont from "next/font/local";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { isUnauthenticated } from "../../lib/supabase/auth-errors";
import { getSupabaseServerClient } from "../../lib/supabase/server";
import { AppShell } from "../components/app-shell";
import { StudioPage } from "../studio-page";

const dashboardFont = localFont({
  src: "../fonts/CormorantGaramond-Variable.ttf",
  weight: "300 700",
  variable: "--font-dashboard-latin",
  adjustFontFallback: false,
});

const dashboardKoreanFont = localFont({
  src: [
    { path: "../fonts/Dongle-Regular.ttf", weight: "400" },
    { path: "../fonts/Dongle-Bold.ttf", weight: "700" },
  ],
  variable: "--font-dashboard-korean",
  adjustFontFallback: false,
  preload: false,
});

async function ProtectedDashboard() {
  await io();
  const supabase = await getSupabaseServerClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error && !isUnauthenticated(error)) {
    throw error;
  }
  if (!data?.claims?.sub) redirect("/auth");

  return (
    <div className={`${dashboardFont.variable} ${dashboardKoreanFont.variable} dashboard-typography`}>
      <AppShell>
        <StudioPage />
      </AppShell>
    </div>
  );
}

export default function DashboardPage() {
  return (
    <Suspense fallback={<p role="status">로그인 상태를 확인하고 있습니다.</p>}>
      <ProtectedDashboard />
    </Suspense>
  );
}
