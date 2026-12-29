import assert from "node:assert/strict";
import test from "node:test";
import { syncPolarBillingHistory } from "../scripts/sync-polar-billing-history.mjs";

test("backfill pages through orders and refunds without copying customer details", async () => {
  const saved = [];
  const fetcher = async (url, options) => {
    if (url.hostname === "example.supabase.co") {
      saved.push(JSON.parse(options.body));
      return Response.json("synced");
    }
    const page = Number(url.searchParams.get("page"));
    if (url.pathname === "/v1/orders/") {
      return Response.json({
        items: [{ id: `order-${page}`, customer: { external_id: "user-1", email: "private@example.test" }, metadata: {} }],
        pagination: { max_page: 2 },
      });
    }
    assert.equal(url.pathname, "/v1/refunds/");
    return Response.json({
      items: [{ id: "refund-1", order_id: "order-1", metadata: { refund_request_id: "request-1", secret: "omit" } }],
      pagination: { max_page: 1 },
    });
  };
  const counts = await syncPolarBillingHistory({
    environment: "sandbox",
    polarToken: "test",
    supabaseUrl: "https://example.supabase.co",
    supabaseKey: "test",
    fetcher,
  });
  assert.deepEqual(counts, { order: 2, refund: 1 });
  assert.deepEqual(saved.map(({ p_environment, p_kind }) => [p_environment, p_kind]), [
    ["sandbox", "order"], ["sandbox", "order"], ["sandbox", "refund"],
  ]);
  assert.deepEqual(saved[0].p_data.customer, { external_id: "user-1" });
  assert.deepEqual(saved[2].p_data.metadata, { refund_request_id: "request-1" });
  assert.doesNotMatch(JSON.stringify(saved), /private@example\.test|"secret"/);
});

test("backfill reports failed writes instead of treating them as success", async () => {
  const fetcher = async (url) => url.hostname === "example.supabase.co"
    ? new Response(null, { status: 500 })
    : Response.json({ items: [{ id: "order-1" }], pagination: { max_page: 1 } });
  await assert.rejects(syncPolarBillingHistory({
    environment: "sandbox",
    polarToken: "test",
    supabaseUrl: "https://example.supabase.co",
    supabaseKey: "test",
    fetcher,
  }), /Supabase order synchronization failed with HTTP 500/);
});
