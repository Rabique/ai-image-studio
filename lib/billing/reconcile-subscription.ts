import { isPlanKey, type PlanKey } from "./catalog";
import { getPolarProductKey, polarRequest } from "../polar";
import { getSupabaseAdminClient, type SupabaseJson } from "../supabase/admin";

type PolarSnapshot = {
  id: string;
  status: string;
  product_id: string;
  current_period_start: string;
  current_period_end: string;
  cancel_at_period_end: boolean;
  pending_update: null | { product_id: string; applies_at: string };
  created_at: string;
  modified_at: string | null;
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isDate(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

export function parsePolarSubscription(value: unknown, id: string): {
  snapshot: PolarSnapshot;
  product: PlanKey;
  pending: PlanKey | null;
} {
  if (!isObject(value) || value.id !== id || typeof value.status !== "string"
    || typeof value.product_id !== "string" || !isDate(value.created_at)
    || (value.modified_at !== null && !isDate(value.modified_at))
    || !isDate(value.current_period_start) || !isDate(value.current_period_end)
    || typeof value.cancel_at_period_end !== "boolean") {
    throw new Error("Polar returned an invalid subscription snapshot.");
  }
  const product = getPolarProductKey(value.product_id);
  let pending: PlanKey | null = null;
  if (value.pending_update !== null) {
    if (!isObject(value.pending_update) || typeof value.pending_update.product_id !== "string"
      || !isDate(value.pending_update.applies_at)) {
      throw new Error("Polar returned an invalid pending subscription update.");
    }
    const pendingProduct = getPolarProductKey(value.pending_update.product_id);
    if (!isPlanKey(pendingProduct)) throw new Error("Polar pending subscription product is not configured.");
    pending = pendingProduct;
  }
  if (!isPlanKey(product)) {
    throw new Error("Polar subscription product is not configured.");
  }
  return {
    snapshot: value as PolarSnapshot,
    product,
    pending,
  };
}

export async function reconcileSubscription(userId: string) {
  const db = getSupabaseAdminClient();
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data: target, error: targetError } = await db.rpc("get_polar_subscription_sync_target", { p_user_id: userId });
    if (targetError) throw new Error(`Subscription lookup failed: ${targetError.message}`);
    if (!target) return null;
    const raw = await polarRequest<unknown>(`/v1/subscriptions/${encodeURIComponent(target.id)}`);
    const current = parsePolarSubscription(raw, target.id);
    const { data, error } = await db.rpc("reconcile_polar_subscription", {
      p_user_id: userId,
      p_revision: target.revision,
      p_subscription: raw as SupabaseJson,
      p_product_key: current.product,
      p_pending_product_key: current.pending,
    });
    if (error) throw new Error(`Subscription reconciliation failed: ${error.message}`);
    if (data === "reconciled") return current;
    if (data !== "retry") throw new Error("Unexpected subscription reconciliation result.");
  }
  throw new Error("Subscription changed while reconciling.");
}
