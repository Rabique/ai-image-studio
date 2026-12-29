import { isIP } from "node:net";
import { isBillingProductKey } from "../../../../lib/billing/catalog";
import { getBillingUser, isBillingResponse, sameOriginRequest } from "../../../../lib/billing/request";
import { getAppUrl, getPolarEnvironment, getPolarProductId, PolarApiError, PolarConfigurationError, polarRequest } from "../../../../lib/polar";
import { getSupabaseAdminClient } from "../../../../lib/supabase/admin";

type CheckoutResponse = { url: string };

function customerIpAddress(request: Request) {
  const value = request.headers.get("cf-connecting-ip")?.trim();
  return value && isIP(value) ? value : undefined;
}

export async function POST(request: Request) {
  if (!sameOriginRequest(request)) {
    return Response.json({ error: "허용되지 않은 요청입니다." }, { status: 403 });
  }

  const auth = await getBillingUser();
  if (isBillingResponse(auth)) return auth.response;

  let body: { product?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "요청 형식이 올바르지 않습니다." }, { status: 400 });
  }
  if (!isBillingProductKey(body.product)) {
    return Response.json({ error: "구매 상품을 확인해 주세요." }, { status: 400 });
  }

  try {
    const productId = getPolarProductId(body.product);
    const appUrl = getAppUrl();
    if (body.product !== "topup") {
      const { data: summary, error } = await getSupabaseAdminClient().rpc("get_billing_summary", {
        p_user_id: auth.userId,
      });
      if (error) {
        console.error("Active subscription check failed:", error.message);
        return Response.json({ error: "현재 구독 상태를 확인하지 못했습니다." }, { status: 503 });
      }
      if (summary.plan && summary.current_period_end && Date.parse(summary.current_period_end) > Date.now()) {
        return Response.json(
          { error: "현재 구독은 결제 기간 종료 시점부터 변경할 수 있습니다. 결제 관리에서 플랜 변경을 예약해 주세요." },
          { status: 409 },
        );
      }
    }

    const checkout = await polarRequest<CheckoutResponse>("/v1/checkouts/", {
      method: "POST",
      body: JSON.stringify({
        products: [productId],
        locale: "ko",
        external_customer_id: auth.userId,
        customer_email: auth.email ?? undefined,
        customer_ip_address: customerIpAddress(request),
        success_url: `${appUrl}/billing?checkout=success&checkout_id={CHECKOUT_ID}`,
        return_url: `${appUrl}/billing`,
        allow_trial: false,
        metadata: { app_user_id: auth.userId, app_product_key: body.product },
      }),
    });
    const checkoutUrl = new URL(checkout.url);
    const allowedHosts = getPolarEnvironment() === "sandbox"
      ? new Set(["sandbox.polar.sh", "buy.polar.sh"])
      : new Set(["polar.sh", "buy.polar.sh"]);
    if (checkoutUrl.protocol !== "https:" || !allowedHosts.has(checkoutUrl.hostname)) {
      console.error("Polar returned an unexpected checkout URL.");
      return Response.json({ error: "결제 페이지를 열지 못했습니다." }, { status: 502 });
    }
    return Response.json({ url: checkoutUrl.toString() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof PolarConfigurationError) {
      console.error("Polar checkout is not configured:", error.message);
      return Response.json({ error: "Polar 결제 설정이 완료되지 않았습니다." }, { status: 503 });
    }
    if (error instanceof PolarApiError) {
      console.error("Polar checkout creation failed:", error.status);
      return Response.json({ error: "결제 페이지를 만들지 못했습니다. 잠시 후 다시 시도해 주세요." }, { status: 502 });
    }
    console.error("Polar checkout creation failed:", error instanceof Error ? error.message : "unknown error");
    return Response.json({ error: "결제 페이지를 만들지 못했습니다. 잠시 후 다시 시도해 주세요." }, { status: 502 });
  }
}
