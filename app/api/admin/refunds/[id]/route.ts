import { adminError, getAdminAccess } from "../../../../../lib/admin/auth";
import { sameOriginRequest } from "../../../../../lib/billing/request";
import { getSupabaseAdminClient } from "../../../../../lib/supabase/admin";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!sameOriginRequest(request)) return Response.json({ error: "허용되지 않은 요청입니다." }, { status: 403 });
  const access = await getAdminAccess();
  if (access.status !== 200) return adminError(access.status);
  const { id } = await context.params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return Response.json({ error: "환불 요청이 올바르지 않습니다." }, { status: 400 });
  }
  let value: unknown;
  try { value = await request.json(); } catch { return Response.json({ error: "요청 형식이 올바르지 않습니다." }, { status: 400 }); }
  if (!value || typeof value !== "object" || !("status" in value) || !("note" in value)
    || !["reviewing", "approved", "rejected"].includes(String(value.status))
    || typeof value.note !== "string" || value.note.length > 2000) {
    return Response.json({ error: "검토 내용이 올바르지 않습니다." }, { status: 400 });
  }
  const status = String(value.status);
  const now = new Date().toISOString();
  const { data, error } = await getSupabaseAdminClient().from("refund_requests").update({
    status, resolution_note: value.note.trim() || null, resolved_by: access.userId,
    resolved_at: status === "reviewing" ? null : now, updated_at: now,
  }).eq("id", id).in("status", ["pending", "reviewing"]).select("id").maybeSingle();
  if (error) {
    console.error("Refund review update failed:", error.message);
    return Response.json({ error: "검토 내용을 저장하지 못했습니다." }, { status: 503 });
  }
  if (!data) return Response.json({ error: "이미 처리되었거나 존재하지 않는 요청입니다." }, { status: 409 });
  return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
