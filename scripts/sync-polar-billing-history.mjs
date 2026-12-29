import { pathToFileURL } from "node:url";

function orderSnapshot(order) {
  return {
    id: order.id,
    created_at: order.created_at,
    modified_at: order.modified_at,
    customer_id: order.customer_id,
    customer: { external_id: order.customer?.external_id },
    metadata: { app_user_id: order.metadata?.app_user_id },
    product_id: order.product_id,
    product: order.product ? { name: order.product.name } : null,
    subscription_id: order.subscription_id,
    billing_reason: order.billing_reason,
    status: order.status,
    paid: order.paid,
    currency: order.currency,
    subtotal_amount: order.subtotal_amount,
    discount_amount: order.discount_amount,
    net_amount: order.net_amount,
    tax_amount: order.tax_amount,
    total_amount: order.total_amount,
    due_amount: order.due_amount,
    refunded_amount: order.refunded_amount,
    refunded_tax_amount: order.refunded_tax_amount,
  };
}

function refundSnapshot(refund) {
  return {
    id: refund.id,
    order_id: refund.order_id,
    created_at: refund.created_at,
    modified_at: refund.modified_at,
    status: refund.status,
    reason: refund.reason,
    currency: refund.currency,
    amount: refund.amount,
    tax_amount: refund.tax_amount,
    metadata: { refund_request_id: refund.metadata?.refund_request_id },
  };
}

export async function syncPolarBillingHistory({ environment, polarToken, supabaseUrl, supabaseKey, fetcher = fetch }) {
  if (!["sandbox", "production"].includes(environment) || !polarToken || !supabaseUrl || !supabaseKey) {
    throw new Error("POLAR_ENVIRONMENT, POLAR_ACCESS_TOKEN, NEXT_PUBLIC_SUPABASE_URL and a Supabase service key are required.");
  }
  const polarUrl = environment === "sandbox" ? "https://sandbox-api.polar.sh" : "https://api.polar.sh";
  const supabase = new URL(supabaseUrl);
  if (supabase.protocol !== "https:" && supabase.hostname !== "localhost" && supabase.hostname !== "127.0.0.1") {
    throw new Error("Supabase URL must use HTTPS outside local development.");
  }
  const counts = { order: 0, refund: 0 };
  for (const [resource, kind, select] of [
    ["orders", "order", orderSnapshot],
    ["refunds", "refund", refundSnapshot],
  ]) {
    let page = 1;
    let maxPage;
    do {
      const url = new URL(`/v1/${resource}/`, polarUrl);
      url.searchParams.set("limit", "100");
      url.searchParams.set("page", String(page));
      url.searchParams.append("sorting", "created_at");
      const response = await fetcher(url, {
        headers: { Authorization: `Bearer ${polarToken}`, "Polar-Version": "2026-10" },
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) throw new Error(`Polar ${resource} list failed with HTTP ${response.status}.`);
      const result = await response.json();
      if (!Array.isArray(result.items) || !Number.isInteger(result.pagination?.max_page)
        || result.pagination.max_page < 0 || result.pagination.max_page > 10_000) {
        throw new Error(`Polar ${resource} list returned invalid pagination.`);
      }
      maxPage = result.pagination.max_page;
      for (const item of result.items) {
        const saved = await fetcher(new URL("/rest/v1/rpc/sync_polar_billing_snapshot", supabase), {
          method: "POST",
          headers: {
            apikey: supabaseKey,
            Authorization: `Bearer ${supabaseKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ p_environment: environment, p_kind: kind, p_data: select(item) }),
          signal: AbortSignal.timeout(20_000),
        });
        if (!saved.ok) throw new Error(`Supabase ${kind} synchronization failed with HTTP ${saved.status}.`);
        const status = await saved.json();
        if (status !== "synced" && status !== "stale") {
          throw new Error(`Supabase ${kind} synchronization returned an unexpected result.`);
        }
        counts[kind]++;
      }
      page++;
    } while (page <= maxPage);
  }
  return counts;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv.includes("--apply")) {
    console.error("Pass --apply to import Polar billing history.");
    process.exitCode = 1;
  } else {
    try {
      const counts = await syncPolarBillingHistory({
        environment: process.env.POLAR_ENVIRONMENT,
        polarToken: process.env.POLAR_ACCESS_TOKEN,
        supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
        supabaseKey: process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SB_SECRET_KEY,
      });
      console.log(`Polar billing history synchronized: ${counts.order} orders, ${counts.refund} refunds.`);
    } catch (error) {
      console.error(error instanceof Error ? error.message : "Polar billing history synchronization failed.");
      process.exitCode = 1;
    }
  }
}
