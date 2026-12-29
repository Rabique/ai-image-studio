import { getAdminAccess, adminError } from "../../../../lib/admin/auth";
import { getLivePlans } from "../../../../lib/billing/live-plans";
import { getPolarEnvironment } from "../../../../lib/polar";
import { getSupabaseAdminClient } from "../../../../lib/supabase/admin";

export async function GET() {
  const access = await getAdminAccess();
  if (access.status !== 200) return adminError(access.status);

  try {
    const admin = getSupabaseAdminClient();
    const [users, subscriptions, payments, refunds, polarRefunds, pendingRefunds, plans, operations] = await Promise.all([
      admin.from("users").select("id,email,full_name,role,created_at", { count: "exact" }).order("created_at", { ascending: false }).limit(100),
      admin.from("user_subscriptions").select("user_id,product_key,status,current_period_end", { count: "exact" }).order("current_period_end", { ascending: false }).limit(100),
      admin.from("payment_history").select("polar_environment,polar_order_id,user_id,product_name,status,paid,currency,total_amount,refunded_amount,provider_created_at", { count: "exact" }).order("provider_created_at", { ascending: false }).limit(100),
      admin.from("refund_requests").select("*", { count: "exact" }).order("created_at", { ascending: false }).limit(100),
      admin.from("polar_refunds").select("polar_environment,polar_refund_id,polar_order_id,refund_request_id,status,currency,amount,provider_created_at").order("provider_created_at", { ascending: false }).limit(100),
      admin.from("refund_requests").select("id", { count: "exact", head: true }).in("status", ["pending", "reviewing"]),
      getLivePlans().then(
        (data) => ({ data, error: null }),
        (error: unknown) => {
          console.error("Admin plan lookup failed:", error instanceof Error ? error.message : "unknown error");
          return { data: null, error: "요금제 정보를 확인하지 못했습니다." };
        },
      ),
      admin.from("plan_price_operations").select("*").eq("environment", getPolarEnvironment()).is("completed_at", null),
    ]);
    const failed = [users, subscriptions, payments, refunds, polarRefunds, pendingRefunds, operations].find((result) => result.error);
    if (failed?.error) throw failed.error;
    return Response.json({
      users: users.data, subscriptions: subscriptions.data, payments: payments.data, refunds: refunds.data, polarRefunds: polarRefunds.data,
      plans: plans.data, plansError: plans.error, operations: operations.data, environment: getPolarEnvironment(),
      counts: {
        users: users.count, subscriptions: subscriptions.count, payments: payments.count,
        refunds: refunds.count, pendingRefunds: pendingRefunds.count,
      },
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Admin data lookup failed:", error instanceof Error ? error.message : "database or provider error");
    return Response.json({ error: "관리 데이터를 불러오지 못했습니다. 다시 시도해 주세요." }, { status: 503 });
  }
}
