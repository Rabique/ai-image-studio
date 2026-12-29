import "server-only";
import { getPolarProductId, polarRequest } from "../polar";
import { getSupabaseAdminClient } from "../supabase/admin";
import { subscriptionPlans, type PlanKey } from "./catalog";

type PolarPrice = {
  id: string;
  amount_type: string;
  price_currency: string | null;
  price_amount: number | null;
  is_archived: boolean;
};

type PolarProduct = {
  id: string;
  recurring_interval: string | null;
  recurring_interval_count: number | null;
  is_archived: boolean;
  prices: PolarPrice[];
};

export async function getPlanProduct(key: PlanKey) {
  const id = getPolarProductId(key);
  const product = await polarRequest<PolarProduct>(`/v1/products/${encodeURIComponent(id)}`);
  if (product.id !== id || product.is_archived || product.recurring_interval !== "month"
    || product.recurring_interval_count !== 1 || !Array.isArray(product.prices)) {
    throw new Error("Polar product configuration is invalid.");
  }
  const active = product.prices.filter((price) => price.is_archived === false);
  const krw = active.filter((price) => price.amount_type === "fixed" && price.price_currency === "krw");
  if (krw.length !== 1 || typeof krw[0].id !== "string"
    || typeof krw[0].price_amount !== "number" || !Number.isSafeInteger(krw[0].price_amount) || krw[0].price_amount < 0
    || active.some((price) => typeof price.id !== "string" || price.amount_type !== "fixed")) {
    throw new Error("Polar product prices are not supported.");
  }
  return { id, priceId: krw[0].id, price: krw[0].price_amount, otherPriceIds: active.filter((price) => price.id !== krw[0].id).map((price) => price.id) };
}

export async function getLivePlans() {
  const admin = getSupabaseAdminClient();
  return Promise.all(subscriptionPlans.map(async (plan) => {
    const [product, result] = await Promise.all([
      getPlanProduct(plan.key),
      admin.from("plan_credit_settings").select("credits").eq("product_key", plan.key)
        .order("effective_at", { ascending: false }).limit(1).single(),
    ]);
    if (result.error || !result.data) throw new Error(`Plan credit settings unavailable: ${plan.key}`);
    return { ...plan, price: product.price, priceId: product.priceId, credits: result.data.credits };
  }));
}
