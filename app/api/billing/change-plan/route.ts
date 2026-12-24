import { isPlanKey } from "../../../../lib/billing/catalog";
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
    body = await request.json();
  } catch {
    return Response.json({ error: "요청 형식이 올바르지 않습니다." }, { status: 400 });
  }
  if (!isPlanKey(body.plan)) {
    return Response.json({ error: "변경할 플랜을 확인해 주세요." }, { status: 400 });
  }

  try {
    const { data: subscription, error } = await getSupabaseAdminClient().rpc(
      "get_current_subscription_for_user",
      { p_user_id: auth.userId },
    );
    if (error) {
      console.error("Current subscription lookup failed:", error.message);
      return Response.json({ error: "현재 구독 상태를 확인하지 못했습니다." }, { status: 503 });
    }
    if (!subscription || subscription.status !== "active" || subscription.cancel_at_period_end) {
      return Response.json(
        { error: "플랜 변경은 해지 예약이 없는 활성 구독에서만 이용할 수 있습니다." },
        { status: 409 },
      );
    }
    if (subscription.product_key === body.plan && !subscription.pending_product_key) {
      return Response.json({ error: "이미 이용 중인 플랜입니다." }, { status: 409 });
    }
    if (subscription.pending_product_key === body.plan) {
      return Response.json({ error: "이미 해당 플랜으로 변경 예약되어 있습니다." }, { status: 409 });
    }

    const subscriptionId = encodeURIComponent(subscription.polar_subscription_id);
    const update = subscription.product_key === body.plan
      ? { pending_update: null }
      : { product_id: getPolarProductId(body.plan), proration_behavior: "next_period" };
    await polarRequest(`/v1/subscriptions/${subscriptionId}`, {
      method: "PATCH",
      body: JSON.stringify(update),
    });
    return Response.json(
      { status: subscription.product_key === body.plan ? "change_canceled" : "scheduled", plan: body.plan },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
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
