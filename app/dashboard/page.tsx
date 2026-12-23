import { io } from "next/cache";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { isUnauthenticated } from "../../lib/supabase/auth-errors";
import { getSupabaseServerClient } from "../../lib/supabase/server";
import { AppShell } from "../components/app-shell";
import { StudioPage } from "../studio-page";

async function ProtectedDashboard() {
  await io();
  const supabase = await getSupabaseServerClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error && !isUnauthenticated(error)) {
    throw error;
  }
  if (!data?.claims?.sub) redirect("/auth");

  return (
    <AppShell>
      <StudioPage />
    </AppShell>
  );
}

export default function DashboardPage() {
  return (
    <Suspense fallback={<p role="status">로그인 상태를 확인하고 있습니다.</p>}>
      <ProtectedDashboard />
    </Suspense>
  );
}
