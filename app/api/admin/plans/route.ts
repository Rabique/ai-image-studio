import { adminError, getAdminAccess } from "../../../../lib/admin/auth";
import { isPlanKey } from "../../../../lib/billing/catalog";
import { getPlanProduct } from "../../../../lib/billing/live-plans";
import { sameOriginRequest } from "../../../../lib/billing/request";
import { getPolarEnvironment, polarRequest } from "../../../../lib/polar";
import { getSupabaseAdminClient } from "../../../../lib/supabase/admin";

export async function POST(request: Request) {
  if (!sameOriginRequest(request)) return Response.json({ error: "허용되지 않은 요청입니다." }, { status: 403 });
  const access = await getAdminAccess();
  if (access.status !== 200) return adminError(access.status);
  let value: unknown;
  try { value = await request.json(); } catch { return Response.json({ error: "요청 형식이 올바르지 않습니다." }, { status: 400 }); }
  if (!value || typeof value !== "object" || !("key" in value) || !isPlanKey(value.key) || !("action" in value)) {
    return Response.json({ error: "요금제 설정이 올바르지 않습니다." }, { status: 400 });
  }
  const key = value.key;
  const admin = getSupabaseAdminClient();
  if (value.action === "credits") {
    if (!("credits" in value) || typeof value.credits !== "number" || !Number.isSafeInteger(value.credits)
      || value.credits < 1 || value.credits > 1_000_000) {
      return Response.json({ error: "크레딧은 1~1,000,000 정수여야 합니다." }, { status: 400 });
    }
    const { error } = await admin.from("plan_credit_settings").insert({ product_key: key, credits: value.credits, changed_by: access.userId });
    if (error) {
      console.error("Plan credit update failed:", error.message);
      return Response.json({ error: "크레딧 설정을 저장하지 못했습니다." }, { status: 503 });
    }
    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  }

  const environment = getPolarEnvironment();
  if (value.action === "review") {
    if (!("operationId" in value) || typeof value.operationId !== "string") {
      return Response.json({ error: "변경 기록이 올바르지 않습니다." }, { status: 400 });
    }
    try {
      const current = await getPlanProduct(key);
      const { data, error } = await admin.from("plan_price_operations")
        .update({ completed_at: new Date().toISOString(), outcome: "reviewed" })
        .eq("id", value.operationId).eq("product_key", key).eq("environment", environment)
        .lte("started_at", new Date(Date.now() - 30_000).toISOString())
        .is("completed_at", null).select("id").maybeSingle();
      if (error) throw error;
      if (!data) return Response.json({ error: "변경 기록이 이미 처리되었거나 확인 대기 중입니다. 30초 후 다시 시도하세요." }, { status: 409 });
      return Response.json({ ok: true, currentPrice: current.price }, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      console.error("Price operation review failed:", error instanceof Error ? error.message : "database error");
      return Response.json({ error: "Polar 가격을 확인하지 못했습니다." }, { status: 503 });
    }
  }

  if (value.action !== "price" || !("price" in value) || typeof value.price !== "number"
    || !Number.isSafeInteger(value.price) || value.price < 800 || value.price > 999_999_999
    || !("priceId" in value) || typeof value.priceId !== "string") {
    return Response.json({ error: "원화 가격은 800~999,999,999 정수여야 합니다." }, { status: 400 });
  }
  let operationId: string | null = null;
  try {
    const current = await getPlanProduct(key);
    if (current.priceId !== value.priceId) {
      return Response.json({ error: "Polar 가격이 변경되었습니다. 새로고침 후 다시 확인하세요." }, { status: 409 });
    }
    if (current.price === value.price) return Response.json({ ok: true });
    const { data: operation, error } = await admin.from("plan_price_operations").insert({
      environment, product_key: key, requested_price: value.price, original_price_id: current.priceId, initiated_by: access.userId,
    }).select("id").single();
    if (error || !operation) {
      if (error?.code === "23505") return Response.json({ error: "이전 가격 변경 결과를 먼저 확인해 주세요." }, { status: 409 });
      throw error ?? new Error("Price operation could not be recorded.");
    }
    operationId = operation.id;
    await polarRequest(`/v1/products/${encodeURIComponent(current.id)}`, {
      method: "PATCH",
      body: JSON.stringify({ prices: [
        ...current.otherPriceIds.map((id) => ({ id })),
        { amount_type: "fixed", price_amount: value.price, price_currency: "krw" },
      ] }),
    });
    const confirmed = await getPlanProduct(key);
    if (confirmed.price !== value.price) throw new Error("Polar price did not match the requested value.");
    const result = await admin.from("plan_price_operations")
      .update({ completed_at: new Date().toISOString(), outcome: "confirmed" })
      .eq("id", operationId).is("completed_at", null).select("id").single();
    if (result.error || !result.data) throw result.error ?? new Error("Price operation could not be completed.");
    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Plan price update failed:", error instanceof Error ? error.message : "database or provider error");
    return Response.json({
      error: operationId
        ? "변경 결과를 확인하지 못했습니다. Polar의 실제 가격을 확인하고 검토를 완료하기 전에는 다시 변경할 수 없습니다."
        : "Polar 가격을 확인하거나 변경 요청을 기록하지 못했습니다.",
    }, { status: 503 });
  }
}
