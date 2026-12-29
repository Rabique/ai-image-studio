import { isPlanKey } from "../../../../lib/billing/catalog";
import { parsePolarSubscription, reconcileSubscription } from "../../../../lib/billing/reconcile-subscription";
import { getBillingUser, isBillingResponse, sameOriginRequest } from "../../../../lib/billing/request";
import { getPolarProductId, PolarApiError, PolarConfigurationError, polarRequest } from "../../../../lib/polar";
import { getSupabaseAdminClient } from "../../../../lib/supabase/admin";

export async function POST(request: Request) {
  if (!sameOriginRequest(request)) {
    return Response.json({ error: "허용되지 않은 요청입니다." }, { status: 403 });
  }

  const auth = await getBillingUser();
  if (isBillingResponse(auth)) return auth.response;

  let body: { plan?: unknown };
  try {
    const value: unknown = await request.json();
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid body");
    body = value;
  } catch {
    return Response.json({ error: "요청 형식이 올바르지 않습니다." }, { status: 400 });
  }
  if (!isPlanKey(body.plan)) {
    return Response.json({ error: "변경할 플랜을 확인해 주세요." }, { status: 400 });
  }

  let updateRequested = false;
  try {
    const current = await reconcileSubscription(auth.userId);
    const { data: subscription, error } = await getSupabaseAdminClient().rpc(
      "get_current_subscription_for_user",
      { p_user_id: auth.userId },
    );
    if (error) {
      console.error("Current subscription lookup failed:", error.message);
      return Response.json({ error: "현재 구독 상태를 확인하지 못했습니다." }, { status: 503 });
    }
    if (!current || !subscription || subscription.polar_subscription_id !== current.snapshot.id
      || current.snapshot.status !== "active" || current.snapshot.cancel_at_period_end
      || subscription.status !== "active" || subscription.cancel_at_period_end) {
      return Response.json(
        { error: "플랜 변경은 해지 예약이 없는 활성 구독에서만 이용할 수 있습니다." },
        { status: 409 },
      );
    }
    if (current.product !== subscription.product_key || current.pending !== subscription.pending_product_key) {
      return Response.json({ error: "구독 정보가 변경되었습니다. 새로고침 후 다시 확인해 주세요." }, { status: 409 });
    }
    if (current.product === body.plan && !current.pending) {
      return Response.json({ error: "이미 이용 중인 플랜입니다." }, { status: 409 });
    }
    if (current.pending === body.plan) {
      return Response.json({ error: "이미 해당 플랜으로 변경 예약되어 있습니다." }, { status: 409 });
    }

    const subscriptionId = encodeURIComponent(subscription.polar_subscription_id);
    const cancelChange = current.product === body.plan;
    const update = cancelChange
      ? { pending_update: null }
      : { product_id: getPolarProductId(body.plan), proration_behavior: "next_period" };
    updateRequested = true;
    const raw = await polarRequest<unknown>(`/v1/subscriptions/${subscriptionId}`, {
      method: "PATCH",
      body: JSON.stringify(update),
    });
    const updated = parsePolarSubscription(raw, current.snapshot.id);
    if (updated.product !== current.product || updated.snapshot.status !== "active"
      || updated.snapshot.cancel_at_period_end || updated.pending !== (cancelChange ? null : body.plan)
      || Date.parse(updated.snapshot.current_period_end) !== Date.parse(current.snapshot.current_period_end)
      || (updated.snapshot.pending_update
        && Date.parse(updated.snapshot.pending_update.applies_at) !== Date.parse(current.snapshot.current_period_end))) {
      throw new Error("Polar plan change response does not match the requested subscription.");
    }
    const reconciled = await reconcileSubscription(auth.userId);
    if (!reconciled || reconciled.snapshot.id !== current.snapshot.id
      || reconciled.product !== current.product || reconciled.snapshot.status !== "active"
      || reconciled.snapshot.cancel_at_period_end || reconciled.pending !== (cancelChange ? null : body.plan)
      || Date.parse(reconciled.snapshot.current_period_end) !== Date.parse(current.snapshot.current_period_end)) {
      throw new Error("Polar plan change could not be confirmed.");
    }
    return Response.json(
      { status: cancelChange ? "change_canceled" : "scheduled", plan: body.plan },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    if (updateRequested) {
      console.error("Polar plan change could not be confirmed:", error instanceof Error ? error.message : "unknown error");
      return Response.json({
        error: "플랜 변경 결과를 확인하지 못했습니다. 다시 요청하기 전에 Polar 구독결제관리에서 확인해 주세요.",
        verificationRequired: true,
      }, { status: 502 });
    }
    if (error instanceof PolarConfigurationError) {
      console.error("Polar plan change is not configured:", error.message);
      return Response.json({ error: "Polar 결제 설정이 완료되지 않았습니다." }, { status: 503 });
    }
    if (error instanceof PolarApiError) {
      console.error("Polar plan change failed:", error.status);
      return Response.json({ error: "플랜 변경을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요." }, { status: 502 });
    }
    console.error("Polar plan change failed:", error instanceof Error ? error.message : "unknown error");
    return Response.json({ error: "플랜 변경을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요." }, { status: 502 });
  }
}
