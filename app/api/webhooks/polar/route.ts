import { Webhook, WebhookVerificationError } from "standardwebhooks";
import { isBillingProductKey } from "../../../../lib/billing/catalog";
import { getPolarEnvironment, getPolarProductKey, getPolarWebhookSecret, polarRequest } from "../../../../lib/polar";
import { getSupabaseAdminClient, type SupabaseJson } from "../../../../lib/supabase/admin";

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getProductKey(productId: unknown, metadata: unknown) {
  if (typeof productId === "string") {
    const configuredKey = getPolarProductKey(productId);
    if (configuredKey) return configuredKey;
  }
  if (isObject(metadata) && isBillingProductKey(metadata.app_product_key)) {
    return metadata.app_product_key;
  }
  return null;
}

export async function POST(request: Request) {
  const webhookId = request.headers.get("webhook-id");
  const webhookTimestamp = request.headers.get("webhook-timestamp");
  const webhookSignature = request.headers.get("webhook-signature");
  if (!webhookId || !webhookTimestamp || !webhookSignature) {
    return Response.json({ error: "Webhook 서명 헤더가 없습니다." }, { status: 400 });
  }

  let secret: string;
  try {
    secret = getPolarWebhookSecret();
  } catch (error) {
    console.error("Polar webhook is not configured:", error instanceof Error ? error.message : "unknown error");
    return Response.json({ error: "Webhook 설정이 완료되지 않았습니다." }, { status: 503 });
  }

  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch {
    return Response.json({ error: "Webhook 본문을 읽지 못했습니다." }, { status: 400 });
  }
  if (rawBody.length > 1_000_000) {
    return Response.json({ error: "Webhook 본문 크기가 너무 큽니다." }, { status: 413 });
  }

  let verified: unknown;
  try {
    verified = new Webhook(secret).verify(rawBody, {
      "webhook-id": webhookId,
      "webhook-timestamp": webhookTimestamp,
      "webhook-signature": webhookSignature,
    });
  } catch (error) {
    if (!(error instanceof WebhookVerificationError)) {
      console.error("Polar webhook verification failed:", error instanceof Error ? error.message : "unknown error");
    }
    return Response.json({ error: "Webhook 서명이 올바르지 않습니다." }, { status: 400 });
  }

  if (!isObject(verified) || typeof verified.type !== "string" || !isObject(verified.data)) {
    return Response.json({ error: "Webhook 형식이 올바르지 않습니다." }, { status: 400 });
  }
  let eventData = verified.data;
  const orderSubscription = isObject(eventData.subscription) ? eventData.subscription : null;
  const orderSubscriptionId = verified.type === "order.paid"
    ? (typeof eventData.subscription_id === "string" ? eventData.subscription_id
      : typeof orderSubscription?.id === "string" ? orderSubscription.id : null)
    : null;
  if (verified.type === "subscription.updated" || orderSubscriptionId) {
    const subscriptionId = verified.type === "subscription.updated" ? eventData.id : orderSubscriptionId;
    if (typeof subscriptionId !== "string" || !subscriptionId) {
      return Response.json({ error: "구독 정보가 올바르지 않습니다." }, { status: 400 });
    }
    try {
      const current = await polarRequest<unknown>(`/v1/subscriptions/${encodeURIComponent(subscriptionId)}`);
      if (!isObject(current) || current.id !== subscriptionId
        || typeof (current.modified_at ?? current.created_at) !== "string"
        || typeof current.status !== "string" || typeof current.product_id !== "string"
        || typeof current.current_period_start !== "string" || typeof current.current_period_end !== "string"
        || typeof current.cancel_at_period_end !== "boolean" || current.pending_update === undefined) {
        console.error("Polar returned an invalid current subscription.");
        return Response.json({ error: "현재 구독 상태를 확인하지 못했습니다." }, { status: 503 });
      }
      if (verified.type === "subscription.updated") {
        eventData = current;
      } else {
        const latestProduct = getProductKey(current.product_id, current.metadata);
        const pending = isObject(current.pending_update) ? current.pending_update : null;
        const latestPendingProduct = getPolarProductKey(
          typeof pending?.product_id === "string" ? pending.product_id : null,
        );
        if (!latestProduct || latestProduct === "topup" || current.pending_update === undefined) {
          console.error("Polar returned an unmapped current subscription.");
          return Response.json({ error: "현재 구독 상품을 확인하지 못했습니다." }, { status: 503 });
        }
        eventData = {
          ...eventData,
          app_current_subscription: current,
          app_current_product_key: latestProduct,
          app_current_pending_product_key: latestPendingProduct,
        };
      }
    } catch (error) {
      console.error("Polar subscription reconciliation failed:", error instanceof Error ? error.message : "unknown error");
      return Response.json({ error: "현재 구독 상태를 확인하지 못했습니다." }, { status: 503 });
    }
  }
  const productId = eventData.product_id;
  const product = getProductKey(
    productId,
    eventData.metadata,
  );
  const subscription = isObject(eventData.subscription) ? eventData.subscription : null;
  const currentProduct = getProductKey(
    productId ?? subscription?.product_id,
    eventData.metadata ?? subscription?.metadata,
  );
  const pendingUpdate = isObject(eventData.pending_update) ? eventData.pending_update : null;
  const pendingProduct = getPolarProductKey(
    typeof pendingUpdate?.product_id === "string" ? pendingUpdate.product_id : null,
  );
  const resolvedProduct = currentProduct ?? product;
  if (resolvedProduct === "topup" && verified.type === "subscription.updated") {
    return Response.json({ error: "구독 상품 설정이 올바르지 않습니다." }, { status: 400 });
  }

  try {
    const admin = getSupabaseAdminClient();
    const { data: result, error } = await admin.rpc("process_polar_webhook", {
      p_webhook_id: webhookId,
      p_event_type: verified.type,
      p_event_data: eventData as SupabaseJson,
      p_product_key: resolvedProduct,
      p_pending_product_key: pendingProduct,
    });
    const snapshotKind = ["order.created", "order.updated", "order.paid", "order.refunded"].includes(verified.type)
      ? "order"
      : ["refund.created", "refund.updated"].includes(verified.type) ? "refund" : null;
    const snapshot = snapshotKind ? await admin.rpc("sync_polar_billing_snapshot", {
      p_environment: getPolarEnvironment(),
      p_kind: snapshotKind,
      p_data: verified.data as SupabaseJson,
    }) : null;
    if (error) {
      console.error("Polar webhook database processing failed:", error.message);
    }
    if (snapshot?.error) console.error("Polar billing history synchronization failed:", snapshot.error.message);
    if (error || snapshot?.error) return Response.json({ error: "Webhook을 처리하지 못했습니다." }, { status: 500 });
    if (result === "refund_requires_manual_review") {
      console.warn("Polar refund requires manual credit review:", eventData.id);
    }
    return Response.json({ received: true, result }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Polar webhook processing failed:", error instanceof Error ? error.message : "unknown error");
    return Response.json({ error: "Webhook을 처리하지 못했습니다." }, { status: 500 });
  }
}
