import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { getAdminAccess } from "../../../lib/admin/auth";
import { AdminPanel, type AdminSection } from "../admin-panel";
import "../admin.css";

const sections: AdminSection[] = ["dashboard", "members", "payments", "refunds", "plans"];

async function AdminContent({ params }: { params: Promise<{ section?: string[] }> }) {
  const { section } = await params;
  const current = section?.[0] ?? "dashboard";
  if ((section?.length ?? 0) > 1 || !sections.includes(current as AdminSection)) notFound();
  const access = await getAdminAccess();
  if (access.status === 401) redirect("/admin/login");
  if (access.status === 403) redirect("/admin/login?error=forbidden");
  if (access.status === 503) throw new Error("관리자 권한을 확인하지 못했습니다.");
  return <AdminPanel section={current as AdminSection} />;
}

export default function AdminPage({ params }: { params: Promise<{ section?: string[] }> }) {
  return <Suspense fallback={<p role="status">관리자 권한을 확인하고 있습니다.</p>}><AdminContent params={params} /></Suspense>;
}
