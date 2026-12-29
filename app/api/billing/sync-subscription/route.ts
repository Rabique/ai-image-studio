import { reconcileSubscription } from "../../../../lib/billing/reconcile-subscription";
import { getBillingUser, isBillingResponse, sameOriginRequest } from "../../../../lib/billing/request";

export async function POST(request: Request) {
  if (!sameOriginRequest(request)) {
    return Response.json({ error: "허용되지 않은 요청입니다." }, { status: 403 });
  }
  const auth = await getBillingUser();
  if (isBillingResponse(auth)) return auth.response;
  try {
    await reconcileSubscription(auth.userId);
    return Response.json({ status: "synced" }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Polar subscription reconciliation failed:", error instanceof Error ? error.message : "unknown error");
    return Response.json({ error: "구독 상태를 확인하지 못했습니다. Polar 구독결제관리에서 확인해 주세요." }, { status: 503 });
  }
}
