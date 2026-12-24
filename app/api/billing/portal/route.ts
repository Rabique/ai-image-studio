import { getBillingUser, isBillingResponse, sameOriginRequest } from "../../../../lib/billing/request";
import { getAppUrl, getPolarEnvironment, PolarApiError, PolarConfigurationError, polarRequest } from "../../../../lib/polar";

type CustomerSessionResponse = { customer_portal_url: string };

export async function POST(request: Request) {
  if (!sameOriginRequest(request)) {
    return Response.json({ error: "허용되지 않은 요청입니다." }, { status: 403 });
  }

  const auth = await getBillingUser();
  if (isBillingResponse(auth)) return auth.response;

  try {
    const session = await polarRequest<CustomerSessionResponse>("/v1/customer-sessions/", {
      method: "POST",
      body: JSON.stringify({
        external_customer_id: auth.userId,
        return_url: `${getAppUrl()}/billing`,
      }),
    });
    const portalUrl = new URL(session.customer_portal_url);
    const expectedHost = getPolarEnvironment() === "sandbox" ? "sandbox.polar.sh" : "polar.sh";
    if (portalUrl.protocol !== "https:" || portalUrl.hostname !== expectedHost) {
      console.error("Polar returned an unexpected customer portal URL.");
      return Response.json({ error: "결제 관리 페이지를 열지 못했습니다." }, { status: 502 });
    }
    return Response.json({ url: portalUrl.toString() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof PolarConfigurationError) {
      console.error("Polar customer portal is not configured:", error.message);
      return Response.json({ error: "Polar 결제 설정이 완료되지 않았습니다." }, { status: 503 });
    }
    if (error instanceof PolarApiError) {
      if (error.status === 404) {
        return Response.json({ error: "Polar 결제 내역이 있는 계정만 결제 관리를 이용할 수 있습니다." }, { status: 404 });
      }
      console.error("Polar customer portal session failed:", error.status);
      return Response.json({ error: "결제 관리 페이지를 열지 못했습니다." }, { status: 502 });
    }
    console.error("Polar customer portal session failed:", error instanceof Error ? error.message : "unknown error");
    return Response.json({ error: "결제 관리 페이지를 열지 못했습니다." }, { status: 502 });
  }
}
