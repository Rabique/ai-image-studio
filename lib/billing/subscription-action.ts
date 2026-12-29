import { isPlanKey } from "./catalog";
import { getBillingUser, isBillingResponse, sameOriginRequest } from "./request";
import { getPolarProductKey, PolarApiError, PolarConfigurationError, polarRequest } from "../polar";
import { getSupabaseAdminClient } from "../supabase/admin";

type PolarSubscription = {
  id: string;
  status: string;
  product_id: string;
  current_period_end: string;
  cancel_at_period_end: boolean;
  pending_update: unknown;
};

function sameDate(first: string, second: string) {
  const timestamp = Date.parse(first);
  return Number.isFinite(timestamp) && timestamp === Date.parse(second);
}

export async function changeSubscriptionCancellation(request: Request, cancel: boolean) {
  if (!sameOriginRequest(request)) {
    return Response.json({ error: "허용되지 않은 요청입니다." }, { status: 403 });
  }
  const auth = await getBillingUser();
  if (isBillingResponse(auth)) return auth.response;

  let body: { plan?: unknown; periodEnd?: unknown };
  try {
    const value: unknown = await request.json();
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid body");
    body = value;
  } catch {
    return Response.json({ error: "요청 형식이 올바르지 않습니다." }, { status: 400 });
  }
  if (!isPlanKey(body.plan) || typeof body.periodEnd !== "string" || !Number.isFinite(Date.parse(body.periodEnd))) {
    return Response.json({ error: "구독 정보를 다시 확인해 주세요." }, { status: 400 });
  }

  let updateRequested = false;
  try {
    if (!cancel) {
      const { data: ready, error } = await getSupabaseAdminClient().rpc("billing_subscription_ordering_ready");
      if (error || ready !== true) {
        console.error("Subscription ordering protection is not available:", error?.message ?? "not ready");
        return Response.json({
          error: "구독 재개를 준비 중입니다. Polar 구독결제관리에서 확인해 주세요.",
          verificationRequired: false,
        }, { status: 503 });
      }
    }
    const { data: subscription, error } = await getSupabaseAdminClient().rpc(
      "get_current_subscription_for_user",
      { p_user_id: auth.userId },
    );
    if (error) {
      console.error("Current subscription lookup failed:", error.message);
      return Response.json({ error: "현재 구독 상태를 확인하지 못했습니다." }, { status: 503 });
    }
    if (!subscription || subscription.status !== "active" || subscription.product_key !== body.plan
      || !sameDate(subscription.current_period_end, body.periodEnd) || Date.parse(body.periodEnd) <= Date.now()) {
      return Response.json({ error: "구독 정보가 변경되었거나 종료되었습니다. 새로고침 후 다시 확인해 주세요." }, { status: 409 });
    }

    const path = `/v1/subscriptions/${encodeURIComponent(subscription.polar_subscription_id)}`;
    const current = await polarRequest<PolarSubscription>(path);
    if (current.id !== subscription.polar_subscription_id || current.status !== "active"
      || getPolarProductKey(current.product_id) !== body.plan
      || typeof current.current_period_end !== "string" || !sameDate(current.current_period_end, body.periodEnd)
      || Date.parse(current.current_period_end) <= Date.now()
      || typeof current.cancel_at_period_end !== "boolean" || current.pending_update === undefined) {
      return Response.json({ error: "Polar의 구독 정보가 다릅니다. Polar 구독결제관리에서 확인해 주세요." }, { status: 409 });
    }
    if (current.pending_update !== null && !(cancel && current.cancel_at_period_end)) {
      return Response.json({
        error: cancel
          ? "예약된 플랜 변경을 먼저 취소한 후 구독 취소를 진행해 주세요."
          : "예약된 구독 변경이 있습니다. Polar 구독결제관리에서 확인해 주세요.",
      }, { status: 409 });
    }
    const result = cancel ? "scheduled" : "resumed";
    if (current.cancel_at_period_end === cancel) {
      return Response.json({ status: result }, { headers: { "Cache-Control": "no-store" } });
    }

    updateRequested = true;
    const updated = await polarRequest<PolarSubscription>(path, {
      method: "PATCH",
      body: JSON.stringify({ cancel_at_period_end: cancel }),
    });
    if (updated.id !== current.id || updated.status !== "active" || updated.cancel_at_period_end !== cancel
      || getPolarProductKey(updated.product_id) !== body.plan || typeof updated.current_period_end !== "string"
      || !sameDate(updated.current_period_end, body.periodEnd)
      || Date.parse(updated.current_period_end) <= Date.now() || updated.pending_update !== null) {
      console.error("Polar subscription update response did not match the confirmed subscription.");
      return Response.json({
        error: "구독 변경 결과를 확인하지 못했습니다. 다시 요청하기 전에 Polar 구독결제관리에서 확인해 주세요.",
        verificationRequired: true,
      }, { status: 502 });
    }
    return Response.json({ status: result }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof PolarConfigurationError) {
      console.error("Polar subscription change is not configured:", error.message);
    } else if (error instanceof PolarApiError) {
      console.error("Polar subscription change request failed:", error.status);
    } else {
      console.error("Polar subscription change failed:", error instanceof Error ? error.message : "unknown error");
    }
    if (updateRequested) {
      return Response.json({
        error: "구독 변경 요청의 처리 결과를 확인하지 못했습니다. 다시 요청하기 전에 Polar 구독결제관리에서 확인해 주세요.",
        verificationRequired: true,
      }, { status: 502 });
    }
    return Response.json({ error: "구독 상태를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요." }, { status: 503 });
  }
}
