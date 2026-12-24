import { isBillingResponse, getBillingUser } from "../../../../lib/billing/request";
import { getSupabaseAdminClient } from "../../../../lib/supabase/admin";

export async function GET() {
  const auth = await getBillingUser();
  if (isBillingResponse(auth)) return auth.response;

  try {
    const { data, error } = await getSupabaseAdminClient().rpc("get_billing_summary", {
      p_user_id: auth.userId,
    });
    if (error) {
      console.error("Billing summary query failed:", error.message);
      return Response.json({ error: "크레딧 정보를 불러오지 못했습니다." }, { status: 503 });
    }
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Billing summary query failed:", error instanceof Error ? error.message : "unknown error");
    return Response.json({ error: "크레딧 정보를 불러오지 못했습니다." }, { status: 503 });
  }
}
