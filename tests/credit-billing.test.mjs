import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { Webhook } from "standardwebhooks";

const dirname = path.dirname(fileURLToPath(import.meta.url));
const webhookSecret = "whsec_c2VjcmV0";

function loadModule(relativePath, mocks) {
  const filename = path.resolve(dirname, "..", relativePath);
  const source = fs.readFileSync(filename, "utf8");
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const mod = new Module(filename);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const originalRequire = mod.require.bind(mod);
  mod.require = (name) => Object.hasOwn(mocks, name) ? mocks[name] : originalRequire(name);
  mod._compile(code, filename);
  return mod.exports;
}

function loadStudio() {
  return loadModule("app/studio-page.tsx", {
    "next/image": () => null,
    "../lib/image-generation": { imageQualities: ["low", "medium", "high"] },
    "../lib/billing/catalog": { generationCreditCosts: { low: 1, medium: 2, high: 5 } },
    "../lib/reference-image": { prepareReferenceImage: async (file) => file },
    "./components/ui-icon": loadModule("app/components/ui-icon.tsx", {}),
  });
}

test("checkout requests Korean for top-ups and subscriptions", async () => {
  const calls = [];
  const api = loadModule("app/api/billing/checkout/route.ts", {
    "../../../../lib/billing/catalog": { isBillingProductKey: (product) => ["topup", "premium"].includes(product) },
    "../../../../lib/billing/request": {
      sameOriginRequest: () => true,
      getBillingUser: async () => ({ userId: "user-123", email: "test@example.com" }),
      isBillingResponse: () => false,
    },
    "../../../../lib/polar": {
      getAppUrl: () => "https://example.com",
      getPolarEnvironment: () => "sandbox",
      getPolarProductId: (product) => `product-${product}`,
      PolarApiError: class extends Error {},
      PolarConfigurationError: class extends Error {},
      polarRequest: async (url, options) => {
        calls.push({ url, body: JSON.parse(options.body) });
        return { url: "https://sandbox.polar.sh/checkout/test" };
      },
    },
    "../../../../lib/supabase/admin": {
      getSupabaseAdminClient: () => ({ rpc: async () => ({ data: {}, error: null }) }),
    },
  });

  for (const product of ["topup", "premium"]) {
    const request = new Request("https://example.com/api/billing/checkout", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ product }),
    });
    const response = await api.POST(request);
    assert.equal(response.status, 200);
  }
  assert.deepEqual(calls.map(({ url, body }) => [url, body.products, body.locale]), [
    ["/v1/checkouts/", ["product-topup"], "ko"],
    ["/v1/checkouts/", ["product-premium"], "ko"],
  ]);
});

test("Supabase admin accepts the Vercel secret key name and preserves explicit key precedence", (t) => {
  const names = ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "SB_SECRET_KEY"];
  const original = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  t.after(() => {
    for (const name of names) {
      if (original[name] === undefined) delete process.env[name];
      else process.env[name] = original[name];
    }
  });
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.test";
  process.env.SB_SECRET_KEY = "vercel-secret";
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  const calls = [];
  const mocks = { "@supabase/supabase-js": { createClient: (...args) => { calls.push(args); return {}; } } };
  loadModule("lib/supabase/admin.ts", mocks).getSupabaseAdminClient();
  assert.equal(calls[0][1], "vercel-secret");
  process.env.SUPABASE_SERVICE_ROLE_KEY = "explicit-secret";
  loadModule("lib/supabase/admin.ts", mocks).getSupabaseAdminClient();
  assert.equal(calls[1][1], "explicit-secret");
});

test("dashboard shows the database balance separately from the generation cost", async () => {
  const calls = [];
  const api = loadModule("app/api/billing/credits/route.ts", {
    "../../../../lib/billing/request": {
      getBillingUser: async () => ({ userId: "user-123" }),
      isBillingResponse: () => false,
    },
    "../../../../lib/supabase/admin": {
      getSupabaseAdminClient: () => ({
        rpc: async (...args) => {
          calls.push(args);
          return { data: { balance: 100, high_remaining: 10 }, error: null };
        },
      }),
    },
  });
  const response = await api.GET();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(calls, [["get_billing_summary", { p_user_id: "user-123" }]]);
  const { CreditBalance, StudioPage } = loadStudio();
  const balance = renderToStaticMarkup(React.createElement(CreditBalance, {
    credits: await response.json(), loading: false, error: "", onRetry: () => {},
  }));
  assert.match(balance, /<span>Credit<\/span>/);
  assert.match(balance, /<strong class="studio-balance-number">100<\/strong><small>high <span class="studio-balance-number">10<\/span><\/small>/);
  assert.doesNotMatch(balance, /남은 횟수/);
  assert.match(balance, /<button[^>]*aria-label="크레딧 잔액 새로고침"[^>]*><svg[^>]*aria-hidden="true"/);
  const studio = renderToStaticMarkup(React.createElement(StudioPage));
  assert.match(studio, /1회 비용 1 크레딧/);
  assert.match(studio, /class="button-primary generate-button is-edit"[^>]*>.*?<span class="generate-button-label">이미지 편집 시작<\/span>/);
  assert.match(studio, /<span class="generate-action-icon" aria-hidden="true"><svg[^>]*>.*?<\/svg><\/span>/);
});

test("dashboard refresh button invokes the credit refresh callback", () => {
  const { CreditBalance } = loadStudio();
  let retries = 0;
  const component = CreditBalance({
    credits: { balance: 95, high_remaining: 10 }, loading: false, error: "", onRetry: () => { retries++; },
  });
  const success = component.props.children[1];
  const refresh = success.props.children[1];
  assert.equal(refresh.type, "button");
  refresh.props.onClick();
  assert.equal(retries, 1);
});

test("dashboard balance does not show a fabricated value while loading or on error", () => {
  const { CreditBalance } = loadStudio();
  const loading = renderToStaticMarkup(React.createElement(CreditBalance, {
    credits: null, loading: true, error: "", onRetry: () => {},
  }));
  assert.match(loading, /확인 중/);
  assert.doesNotMatch(loading, /<strong[^>]*>0<\/strong>/);
  const failed = renderToStaticMarkup(React.createElement(CreditBalance, {
    credits: null, loading: false, error: "조회 실패", onRetry: () => {},
  }));
  assert.match(failed, /조회 실패/);
  assert.match(failed, /다시 확인/);
  assert.doesNotMatch(failed, /<strong[^>]*>0<\/strong>/);
});

test("dashboard removes style previews and preset labels but retains generation controls", () => {
  const { StudioPage } = loadStudio();
  const studio = renderToStaticMarkup(React.createElement(StudioPage));
  assert.doesNotMatch(studio, /스타일 미리보기|recent-grid|네온 서울|파리 필름 화보|보타닉 3D|고해상도/);
  assert.match(studio, /aria-label="이미지 품질"/);
  assert.doesNotMatch(studio, /비 오는 밤 네온사인이 비치는 서울 골목/);
  assert.match(studio, /0 \/ 500/);
  assert.match(studio, /예시 이미지/);
});

test("dashboard offers the requested aspect ratios and quality choices", () => {
  const { StudioPage } = loadStudio();
  const studio = renderToStaticMarkup(React.createElement(StudioPage));
  const ratios = studio.match(/<div class="ratio-options"[^>]*>.*?<\/div>/)?.[0];
  const qualities = studio.match(/<div class="quality-options"[^>]*>.*?<\/div>/)?.[0];
  assert.ok(ratios);
  assert.ok(qualities);
  assert.deepEqual([...ratios.matchAll(/>(1:1|9:16|16:9|2:3|3:2)<\/button>/g)].map((match) => match[1]), ["1:1", "9:16", "16:9"]);
  assert.equal((ratios.match(/<button[^>]*>[^<]+<\/button>/g) ?? []).length, 3);
  assert.match(ratios, /aria-pressed="true"[^>]*>.*?9:16<\/button>/);
  assert.deepEqual([...qualities.matchAll(/>(low|medium|high)<\/button>/g)].map((match) => match[1]), ["low", "medium", "high"]);
  assert.match(studio, /<span class="credit-cost-bracket">\[<\/span> Low 1 · Medium 2 · High 5 크레딧 <span class="credit-cost-bracket">\]<\/span>/);
});

test("dashboard places the mode tabs beside the creation heading", () => {
  const { StudioPage } = loadStudio();
  const studio = renderToStaticMarkup(React.createElement(StudioPage));
  assert.match(studio, /<div class="panel-header"><div class="panel-title-row">.*?<div class="studio-balance">/);
  const header = studio.match(/<div class="panel-title-row">.*?<div class="studio-balance">/)?.[0];
  assert.ok(header);
  assert.doesNotMatch(header, /NEW CREATION|class="panel-index"/);
  assert.match(header, /이미지 만들기/);
  assert.match(header, /role="tablist" aria-label="이미지 작업 모드"/);
  assert.match(header, /aria-selected="true"[^>]*role="tab"[^>]*>.*?이미지 편집/);
  assert.match(header, /aria-selected="false"[^>]*role="tab"[^>]*>.*?새 이미지 생성/);
});

test("dashboard removes the editing warning while retaining reference image upload", () => {
  const { StudioPage } = loadStudio();
  const studio = renderToStaticMarkup(React.createElement(StudioPage));
  assert.doesNotMatch(studio, /편집 시 참조 이미지가 Replicate로 전송됩니다|얼굴 보존과 특정 영역 편집은 보장되지 않아요/);
  assert.match(studio, /aria-label="참조 이미지 업로드"/);
  assert.match(studio, /PNG, JPEG, WebP/);
  assert.doesNotMatch(studio, /최대 10MB|900KB 초과 시 자동 압축/);
});

test("app navigation labels the dashboard Studio", () => {
  const { AppShell } = loadModule("app/components/app-shell.tsx", {
    "next/link": ({ children, ...props }) => React.createElement("a", props, children),
    "next/navigation": { usePathname: () => "/dashboard" },
    "./auth-account": { AuthAccount: () => null, AuthError: () => null },
    "./ui-icon": { Icon: () => null },
  });
  const markup = renderToStaticMarkup(React.createElement(AppShell));
  assert.match(markup, /href="\/dashboard"[^>]*>Studio<\/a>/);
  assert.doesNotMatch(markup, /Stdio/);
});

function renderBilling(summary, useEffect = () => {}) {
  let stateIndex = 0;
  const BillingPage = loadModule("app/billing/page.tsx", {
    react: {
      ...React,
      useState: () => [([summary, "", "", null, false])[stateIndex++], () => {}],
      useCallback: (callback) => callback,
      useEffect,
      useRef: () => ({ current: false }),
    },
    "next/link": ({ children }) => children,
    "../components/app-shell": { AppShell: ({ children }) => children },
    "../components/ui-icon": { Icon: () => null },
    "../../lib/billing/catalog": loadModule("lib/billing/catalog.ts", {}),
    "../../lib/billing/use-live-plans": { useLivePlans: () => ({ plans: loadModule("lib/billing/catalog.ts", {}).subscriptionPlans, error: "" }) },
  }).default;
  return renderToStaticMarkup(React.createElement(BillingPage));
}

function reconciliationFixture({ results = ["reconciled"], snapshot, onCall = () => {} } = {}) {
  const live = snapshot ?? {
    id: "sub-1", product_id: "standard-id", status: "active",
    created_at: "2026-01-01T00:00:00Z", modified_at: "2026-01-02T00:00:00Z",
    current_period_start: "2027-01-01T00:00:00Z", current_period_end: "2027-02-01T00:00:00Z",
    cancel_at_period_end: false,
    pending_update: { product_id: "premium-id", applies_at: "2027-02-01T00:00:00Z" },
  };
  let attempts = 0;
  const helper = loadModule("lib/billing/reconcile-subscription.ts", {
    "./catalog": loadModule("lib/billing/catalog.ts", {}),
    "../polar": {
      getPolarProductKey: (id) => ({ "standard-id": "standard", "premium-id": "premium" })[id] ?? null,
      polarRequest: async () => live,
    },
    "../supabase/admin": {
      getSupabaseAdminClient: () => ({
        rpc: async (name, args) => {
          onCall(name, args);
          if (name === "get_polar_subscription_sync_target") {
            return { data: { id: "sub-1", revision: String(attempts) }, error: null };
          }
          return { data: results[attempts++], error: null };
        },
      }),
    },
  });
  return { helper, live };
}

test("reconciliation retries a concurrent update and stores the freshly fetched pending plan", async () => {
  const calls = [];
  const { helper } = reconciliationFixture({ results: ["retry", "reconciled"], onCall: (...args) => calls.push(args) });
  const result = await helper.reconcileSubscription("user-1");
  assert.equal(result.pending, "premium");
  assert.equal(calls.filter(([name]) => name === "get_polar_subscription_sync_target").length, 2);
  const writes = calls.filter(([name]) => name === "reconcile_polar_subscription");
  assert.deepEqual(writes.map(([, args]) => args.p_revision), ["0", "1"]);
  assert.equal(writes[1][1].p_pending_product_key, "premium");
});

test("reconciliation rejects unknown pending products rather than erasing the reservation", async () => {
  const { helper, live } = reconciliationFixture();
  assert.throws(() => helper.parsePolarSubscription({
    ...live, pending_update: { product_id: "unknown", applies_at: live.current_period_end },
  }, "sub-1"), /not configured/);
  assert.throws(() => helper.parsePolarSubscription({ ...live, pending_update: undefined }, "sub-1"), /invalid pending/);
});

test("reconciliation fails rather than accepting repeated concurrent changes", async () => {
  const { helper } = reconciliationFixture({ results: ["retry", "retry", "retry"] });
  await assert.rejects(helper.reconcileSubscription("user-1"), /changed while reconciling/);
});

test("subscription synchronization rejects unauthorized requests and reports Polar failures", async () => {
  let allowed = false;
  const route = loadModule("app/api/billing/sync-subscription/route.ts", {
    "../../../../lib/billing/reconcile-subscription": { reconcileSubscription: async () => { throw new Error("offline"); } },
    "../../../../lib/billing/request": {
      getBillingUser: async () => ({ userId: "user-1" }), isBillingResponse: () => false,
      sameOriginRequest: () => allowed,
    },
  });
  const request = new Request("https://example.test/api/billing/sync-subscription", { method: "POST" });
  assert.equal((await route.POST(request)).status, 403);
  allowed = true;
  assert.equal((await route.POST(request)).status, 503);
});

test("plan change confirms the Polar result and reconciled state before reporting success", async () => {
  const { helper, live } = reconciliationFixture();
  const before = helper.parsePolarSubscription({ ...live, pending_update: null }, "sub-1");
  const after = helper.parsePolarSubscription(live, "sub-1");
  let syncs = 0;
  let patch;
  class PolarApiError extends Error {}
  class PolarConfigurationError extends Error {}
  const route = loadModule("app/api/billing/change-plan/route.ts", {
    "../../../../lib/billing/catalog": loadModule("lib/billing/catalog.ts", {}),
    "../../../../lib/billing/reconcile-subscription": {
      parsePolarSubscription: helper.parsePolarSubscription,
      reconcileSubscription: async () => (++syncs === 1 ? before : after),
    },
    "../../../../lib/billing/request": {
      getBillingUser: async () => ({ userId: "user-1" }), isBillingResponse: () => false, sameOriginRequest: () => true,
    },
    "../../../../lib/polar": {
      getPolarProductId: () => "premium-id", PolarApiError, PolarConfigurationError,
      polarRequest: async (_, options) => { patch = JSON.parse(options.body); return live; },
    },
    "../../../../lib/supabase/admin": {
      getSupabaseAdminClient: () => ({ rpc: async () => ({ data: {
        polar_subscription_id: "sub-1", product_key: "standard", pending_product_key: null,
        status: "active", cancel_at_period_end: false,
      }, error: null }) }),
    },
  });
  const request = () => new Request("https://example.test/api/billing/change-plan", {
    method: "POST", body: JSON.stringify({ plan: "premium" }),
  });
  const response = await route.POST(request());
  assert.equal(response.status, 200);
  assert.deepEqual(patch, { product_id: "premium-id", proration_behavior: "next_period" });
  assert.equal(syncs, 2);
  assert.equal((await response.json()).status, "scheduled");

  live.pending_update = null;
  syncs = 0;
  const failed = await route.POST(request());
  assert.equal(failed.status, 502);
  assert.equal((await failed.json()).verificationRequired, true);
});

test("billing displays remaining credits and scheduled cancellation without offering another subscription", () => {
  const summary = {
    balance: 150, high_remaining: 5, plan: "premium", subscription_status: "active",
    current_period_end: "2027-01-28T01:14:13Z", cancel_at_period_end: true, pending_plan: null,
  };
  const markup = renderBilling(summary);
  assert.match(markup, /class="button-secondary portal-button"[^>]*> Polar 구독결제관리/);
  assert.match(markup, /크레딧 잔액 150/);
  assert.match(markup, /Premium 구독 중/);
  assert.doesNotMatch(markup, /계정으로 계속하기|Google 또는 카카오로 계속하기/);
  assert.match(markup, /다음 주기 구독 취소 예정/);
  assert.doesNotMatch(markup, /다음 결제 /);
  assert.equal((markup.match(/class="plan-card[^"]* is-current"/g) ?? []).length, 1);
  assert.match(markup, /class="plan-card is-featured is-current"/);
  assert.equal((markup.match(/disabled=""[^>]*>구독 종료 후 이용 가능/g) ?? []).length, 2);
  assert.match(markup, /disabled=""[^>]*>현재 이용 중/);
  const active = renderBilling({ ...summary, cancel_at_period_end: false });
  assert.match(active, /class="status-badge">다음 결제 /);
  assert.match(active, /구독 취소<\/button><span class="status-badge">다음 결제 /);
  assert.match(markup, /구독 재개<\/button><span class="status-badge">다음 주기 구독 취소 예정/);
  assert.match(active, />다음 결제 주기부터 변경/);
  const start = renderBilling({ ...summary, plan: "start", cancel_at_period_end: false });
  assert.match(start, /class="plan-card is-current"/);
  assert.doesNotMatch(renderBilling(null), /class="plan-card[^"]* is-current"/);
});

function cancellationRoute({ stored = {}, live = {}, update, onRequest = () => {}, origin = true, authenticated = true, cancel = true, ready = true } = {}) {
  const periodEnd = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  const subscription = {
    polar_subscription_id: "sub-1", product_key: "premium", status: "active",
    current_period_end: periodEnd, cancel_at_period_end: false, ...stored,
  };
  const polar = {
    id: "sub-1", status: "active", product_id: "premium-id", current_period_end: periodEnd,
    cancel_at_period_end: !cancel, pending_update: null, ...live,
  };
  class PolarApiError extends Error {}
  class PolarConfigurationError extends Error {}
  const action = loadModule("lib/billing/subscription-action.ts", {
    "./catalog": loadModule("lib/billing/catalog.ts", {}),
    "./request": {
      sameOriginRequest: () => origin,
      getBillingUser: async () => authenticated
        ? { userId: "user-1" }
        : { response: Response.json({ error: "로그인이 필요합니다." }, { status: 401 }) },
      isBillingResponse: (auth) => "response" in auth,
    },
    "../polar": {
      getPolarProductKey: (id) => id === "premium-id" ? "premium" : null,
      PolarApiError, PolarConfigurationError,
      polarRequest: async (path, options) => {
        onRequest(path, options);
        if (!options) return polar;
        if (update instanceof Error) throw update;
        return typeof update === "function" ? update(polar) : update ?? { ...polar, cancel_at_period_end: cancel };
      },
    },
    "../supabase/admin": {
      getSupabaseAdminClient: () => ({
        rpc: async (name, args) => {
          if (name === "billing_subscription_ordering_ready") return { data: ready, error: null };
          assert.equal(name, "get_current_subscription_for_user");
          assert.deepEqual(args, { p_user_id: "user-1" });
          return { data: subscription, error: null };
        },
      }),
    },
  });
  const route = loadModule(cancel ? "app/api/billing/cancel-subscription/route.ts" : "app/api/billing/resume-subscription/route.ts", {
    "../../../../lib/billing/subscription-action": action,
  });
  return {
    post: (body = { plan: "premium", periodEnd }) => route.POST(new Request("https://example.test/api/billing/cancel-subscription", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    })),
    periodEnd,
  };
}

test("cancellation schedules period-end cancellation only after verifying the live subscription", async () => {
  const calls = [];
  const { post } = cancellationRoute({ onRequest: (...args) => calls.push(args) });
  const response = await post();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: "scheduled" });
  assert.equal(calls.length, 2);
  assert.equal(calls[0][0], "/v1/subscriptions/sub-1");
  assert.equal(calls[1][1].method, "PATCH");
  assert.deepEqual(JSON.parse(calls[1][1].body), { cancel_at_period_end: true });
});

test("cancellation rejects stale details, pending changes, and invalid origin without modifying Polar", async () => {
  for (const options of [
    { live: { pending_update: { product_id: "other" } } },
    { live: { pending_update: undefined } },
    { live: { current_period_end: "2027-02-28T01:14:13Z" } },
    { stored: { product_key: "start" } },
    { origin: false },
    { authenticated: false },
  ]) {
    let writes = 0;
    const { post } = cancellationRoute({ ...options, onRequest: (_, request) => { if (request) writes++; } });
    const response = await post();
    assert.ok([401, 403, 409].includes(response.status));
    assert.equal(writes, 0);
  }
});

test("cancellation handles an already scheduled cancellation without another update", async () => {
  let writes = 0;
  const { post } = cancellationRoute({
    live: { cancel_at_period_end: true },
    onRequest: (_, request) => { if (request) writes++; },
  });
  assert.equal((await post()).status, 200);
  assert.equal(writes, 0);
});

test("cancellation reports an uncertain outcome when Polar's update fails or is inconsistent", async () => {
  for (const update of [
    new Error("network timeout"),
    (current) => ({ ...current, cancel_at_period_end: false }),
    (current) => ({ ...current, cancel_at_period_end: true, pending_update: { product_id: "other" } }),
  ]) {
    const { post } = cancellationRoute({ update });
    const response = await post();
    assert.equal(response.status, 502);
    assert.equal((await response.json()).verificationRequired, true);
  }
});

test("resumption verifies the existing subscription and only clears a pending cancellation", async () => {
  const calls = [];
  const { post } = cancellationRoute({ cancel: false, onRequest: (...args) => calls.push(args) });
  const response = await post();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: "resumed" });
  assert.deepEqual(JSON.parse(calls[1][1].body), { cancel_at_period_end: false });

  let writes = 0;
  const already = cancellationRoute({ cancel: false, live: { cancel_at_period_end: false }, onRequest: (_, options) => { if (options) writes++; } });
  assert.equal((await already.post()).status, 200);
  assert.equal(writes, 0);
});

test("resumption refuses ended subscriptions and pending updates without changing Polar", async () => {
  for (const options of [
    { live: { status: "canceled" } },
    { live: { pending_update: { product_id: "other" } } },
    { live: { pending_update: undefined } },
    { stored: { status: "canceled" } },
    { origin: false },
    { authenticated: false },
    { ready: false },
  ]) {
    let writes = 0;
    const { post } = cancellationRoute({ ...options, cancel: false, onRequest: (_, request) => { if (request) writes++; } });
    const response = await post();
    assert.ok([401, 403, 409, 503].includes(response.status));
    assert.equal(writes, 0);
  }
  const expired = new Date(Date.now() - 1000).toISOString();
  let requests = 0;
  const { post } = cancellationRoute({
    cancel: false, stored: { current_period_end: expired }, onRequest: () => { requests++; },
  });
  assert.equal((await post({ plan: "premium", periodEnd: expired })).status, 409);
  assert.equal(requests, 0);
});

test("resumption reports uncertain Polar updates rather than claiming success", async () => {
  const { post } = cancellationRoute({ cancel: false, update: new Error("timeout") });
  const response = await post();
  assert.equal(response.status, 502);
  assert.equal((await response.json()).verificationRequired, true);
});

function billingInteraction(summary) {
  const states = [summary, "", "", null, false];
  const inFlight = { current: false };
  let stateIndex = 0;
  const BillingPage = loadModule("app/billing/page.tsx", {
    react: {
      ...React,
      useState: () => {
        const index = stateIndex++;
        return [states[index], (value) => { states[index] = value; }];
      },
      useCallback: (callback) => callback,
      useEffect: () => {},
      useRef: () => inFlight,
    },
    "../components/app-shell": { AppShell: ({ children }) => children },
    "../components/ui-icon": { Icon: () => null },
    "../../lib/billing/catalog": loadModule("lib/billing/catalog.ts", {}),
    "../../lib/billing/use-live-plans": { useLivePlans: () => ({ plans: loadModule("lib/billing/catalog.ts", {}).subscriptionPlans, error: "" }) },
  }).default;
  function find(element, predicate) {
    if (!element || typeof element !== "object") return null;
    if (predicate(element)) return element;
    for (const child of React.Children.toArray(element.props?.children)) {
      const found = find(child, predicate);
      if (found) return found;
    }
    return null;
  }
  return {
    states,
    button: () => {
      stateIndex = 0;
      return find(BillingPage(), (element) => element.props?.className === "button-secondary cancel-subscription-button");
    },
  };
}

test("billing confirms cancellation and waits for webhook-backed summary before reporting success", async (t) => {
  const oldWindow = globalThis.window;
  const oldFetch = globalThis.fetch;
  t.after(() => { globalThis.window = oldWindow; globalThis.fetch = oldFetch; });
  const summary = {
    balance: 150, high_remaining: 5, plan: "premium", subscription_status: "active",
    current_period_end: "2027-01-28T01:14:13Z", cancel_at_period_end: false, pending_plan: null,
  };
  let confirmation = "";
  let reads = 0;
  globalThis.window = {
    confirm: (message) => { confirmation = message; return true; },
    setTimeout: (callback) => { callback(); return 1; },
  };
  globalThis.fetch = async (url, options) => {
    if (url === "/api/billing/cancel-subscription") {
      assert.deepEqual(JSON.parse(options.body), { plan: "premium", periodEnd: summary.current_period_end });
      return { ok: true, json: async () => ({ status: "scheduled" }) };
    }
    if (url === "/api/billing/sync-subscription") return { ok: true };
    reads++;
    return { ok: true, json: async () => ({ ...summary, cancel_at_period_end: reads === 2 }) };
  };
  const page = billingInteraction(summary);
  page.button().props.onClick();
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(confirmation, /구독 크레딧은 종료 시 만료/);
  assert.match(confirmation, /충전 크레딧은 유지/);
  assert.equal(reads, 2);
  assert.match(page.states[2], /구독 취소가 예약되었습니다/);
});

test("billing blocks pending plan changes and reports webhook delays without claiming success", async (t) => {
  const oldWindow = globalThis.window;
  const oldFetch = globalThis.fetch;
  t.after(() => { globalThis.window = oldWindow; globalThis.fetch = oldFetch; });
  const summary = {
    balance: 150, high_remaining: 5, plan: "premium", subscription_status: "active",
    current_period_end: "2027-01-28T01:14:13Z", cancel_at_period_end: false, pending_plan: null,
  };
  let calls = 0;
  globalThis.window = { confirm: () => true, setTimeout: (callback) => { callback(); return 1; } };
  globalThis.fetch = async (url) => {
    calls++;
    return { ok: true, json: async () => url === "/api/billing/cancel-subscription" ? { status: "scheduled" } : summary };
  };
  const pending = billingInteraction({ ...summary, pending_plan: "standard" });
  pending.button().props.onClick();
  assert.match(pending.states[2], /플랜 변경을 먼저 취소/);
  assert.equal(calls, 0);
  const delayed = billingInteraction(summary);
  delayed.button().props.onClick();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls, 11);
  assert.match(delayed.states[2], /앱에 아직 반영되지 않았습니다/);
  assert.equal(delayed.states[4], true);
  assert.equal(delayed.button().props.disabled, true);
});

test("billing confirms the next payment and waits for resumed state before reporting success", async (t) => {
  const oldWindow = globalThis.window;
  const oldFetch = globalThis.fetch;
  t.after(() => { globalThis.window = oldWindow; globalThis.fetch = oldFetch; });
  const summary = {
    balance: 150, high_remaining: 5, plan: "premium", subscription_status: "active",
    current_period_end: "2027-01-28T01:14:13Z", cancel_at_period_end: true, pending_plan: null,
  };
  let confirmation = "";
  let reads = 0;
  globalThis.window = {
    confirm: (message) => { confirmation = message; return true; },
    setTimeout: (callback) => { callback(); return 1; },
  };
  globalThis.fetch = async (url, options) => {
    if (url === "/api/billing/resume-subscription") {
      assert.deepEqual(JSON.parse(options.body), { plan: "premium", periodEnd: summary.current_period_end });
      return { ok: true, json: async () => ({ status: "resumed" }) };
    }
    reads++;
    return { ok: true, json: async () => ({ ...summary, cancel_at_period_end: reads < 2 }) };
  };
  const page = billingInteraction(summary);
  page.button().props.onClick();
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(confirmation, /자동 결제가 예정/);
  assert.equal(reads, 2);
  assert.match(page.states[2], /취소 예약이 철회/);
});

test("billing prevents a second resumption while the first request is in flight", async (t) => {
  const oldWindow = globalThis.window;
  const oldFetch = globalThis.fetch;
  t.after(() => { globalThis.window = oldWindow; globalThis.fetch = oldFetch; });
  const summary = {
    balance: 150, high_remaining: 5, plan: "premium", subscription_status: "active",
    current_period_end: "2027-01-28T01:14:13Z", cancel_at_period_end: true, pending_plan: null,
  };
  let requests = 0;
  let finish;
  globalThis.window = { confirm: () => true };
  globalThis.fetch = async (url) => {
    if (url === "/api/billing/resume-subscription") {
      requests++;
      return await new Promise((resolve) => { finish = resolve; });
    }
    return { ok: true, json: async () => ({ ...summary, cancel_at_period_end: false }) };
  };
  const page = billingInteraction(summary);
  const button = page.button();
  button.props.onClick();
  button.props.onClick();
  assert.equal(requests, 1);
  finish({ ok: true, json: async () => ({ status: "resumed" }) });
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(page.states[2], /취소 예약이 철회/);
});

test("billing does not submit when confirmation is declined and locks on an uncertain server error", async (t) => {
  const oldWindow = globalThis.window;
  const oldFetch = globalThis.fetch;
  t.after(() => { globalThis.window = oldWindow; globalThis.fetch = oldFetch; });
  const summary = {
    balance: 150, high_remaining: 5, plan: "premium", subscription_status: "active",
    current_period_end: "2027-01-28T01:14:13Z", cancel_at_period_end: false, pending_plan: null,
  };
  let calls = 0;
  globalThis.window = { confirm: () => false };
  globalThis.fetch = async () => {
    calls++;
    return { ok: false, status: 502, json: async () => ({}) };
  };
  const page = billingInteraction(summary);
  page.button().props.onClick();
  assert.equal(calls, 0);
  globalThis.window.confirm = () => true;
  page.button().props.onClick();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls, 1);
  assert.equal(page.states[4], true);
  assert.match(page.states[2], /구독결제관리에서 확인/);
});

test("billing marks the current plan and highlights a scheduled plan change", () => {
  const summary = {
    balance: 150, high_remaining: 5, plan: "premium", subscription_status: "active",
    current_period_end: "2027-01-28T01:14:13Z", cancel_at_period_end: false, pending_plan: "standard",
  };
  const markup = renderBilling(summary);
  const date = new Date(summary.current_period_end).toLocaleDateString("ko-KR");
  assert.ok(markup.includes(`class="status-badge">Standard 예약 · ${date} 변경</span>`));
  assert.ok(renderBilling({ ...summary, plan: "standard", pending_plan: "premium" })
    .includes(`class="status-badge">Premium 예약 · ${date} 변경</span>`));
  assert.doesNotMatch(renderBilling({ ...summary, cancel_at_period_end: true }), /Standard 예약/);
  assert.equal((markup.match(/class="plan-current-marker"/g) ?? []).length, 1);
  assert.match(markup, /class="plan-card is-featured is-current"><span class="plan-current-marker" aria-hidden="true">\*\*<\/span>/);
  assert.match(markup, /class="button-secondary plan-button is-pending" disabled=""[^>]*>변경 예약됨/);
  assert.match(markup, /월간 플랜<span class="current-plan-label"> \[Premium\]<\/span>/);
  const noSubscription = renderBilling(null);
  assert.doesNotMatch(noSubscription, /class="plan-current-marker"/);
  assert.doesNotMatch(noSubscription, /class="current-plan-label"/);
});

test("billing refreshes its summary when restored from the browser back-forward cache", async (t) => {
  const originalWindow = globalThis.window;
  const originalFetch = globalThis.fetch;
  t.after(() => {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
    globalThis.fetch = originalFetch;
  });
  let handler;
  let calls = 0;
  globalThis.window = {
    setTimeout: () => 1,
    clearTimeout: () => {},
    addEventListener: (name, callback) => { if (name === "pageshow") handler = callback; },
    removeEventListener: () => {},
  };
  globalThis.fetch = async () => {
    calls++;
    return { ok: true, json: async () => ({ balance: 150 }) };
  };
  let effect;
  renderBilling(null, (callback) => { effect = callback; });
  const cleanup = effect();
  handler({ persisted: false });
  assert.equal(calls, 0);
  handler({ persisted: true });
  assert.equal(calls, 1);
  await Promise.resolve();
  cleanup();
});

function renderLandingAccount({ summary = null, error = "", open = true, user, onEffect = () => {} }) {
  let stateIndex = 0;
  const component = loadModule("app/components/landing-auth-account.tsx", {
    react: {
      ...React,
      useState: () => [([open, false, summary, error])[stateIndex++], () => {}],
      useRef: () => ({ current: null }),
      useEffect: onEffect,
    },
    "next/link": ({ children, ...props }) => React.createElement("a", props, children),
    "../../lib/billing/catalog": loadModule("lib/billing/catalog.ts", {}),
    "./auth-provider": { useAuth: () => ({ user, isLoading: false, signOut: () => {} }) },
  }).LandingAuthAccount;
  return renderToStaticMarkup(React.createElement(component));
}

test("landing navigation labels and links the requested sections and gallery", () => {
  const { LandingPage } = loadModule("app/landing-page.tsx", {
    "next/image": () => null,
    "next/link": ({ children, ...props }) => React.createElement("a", props, children),
    "./components/auth-account": { AuthError: () => null },
    "./components/auth-provider": { useAuth: () => ({ user: null, isLoading: false }) },
    "./components/landing-auth-account": { LandingAuthAccount: () => null },
    "./components/ui-icon": loadModule("app/components/ui-icon.tsx", {}),
    "../lib/billing/catalog": loadModule("lib/billing/catalog.ts", {}),
    "../lib/billing/use-live-plans": { useLivePlans: () => ({ plans: loadModule("lib/billing/catalog.ts", {}).subscriptionPlans, error: "" }) },
  });
  const markup = renderToStaticMarkup(React.createElement(LandingPage));
  const nav = markup.match(/<nav class="landing-nav"[^>]*>.*?<\/nav>/)?.[0];
  assert.ok(nav);
  for (const [href, label] of [["#landing-cta", "Studio"], ["#face-lock", "Feature"], ["#pricing", "Price"], ["/gallery", "My Gallery"]]) {
    assert.ok(nav.includes(`href="${href}"`));
    assert.match(nav, new RegExp(`<svg aria-hidden="true"[^>]*>.*?</svg>${label}</a>`));
  }
});

test("landing profile shows the active plan, remaining balance and billing link", () => {
  const user = { id: "user-1", user_metadata: { name: "Creator" }, email: "creator@example.test" };
  const markup = renderLandingAccount({ user, summary: { plan: "premium", balance: 150 } });
  assert.match(markup, /현재 구독 플랜<\/span><strong>Premium/);
  assert.match(markup, /잔여 크레딧<\/span><strong>150/);
  assert.match(markup, /href="\/billing">Upgrade/);
  assert.match(markup, />로그아웃<\/button>/);

  const noPlan = renderLandingAccount({ user, summary: { plan: null, balance: 50 } });
  assert.match(noPlan, /현재 구독 중인 플랜이 없습니다/);
  assert.doesNotMatch(noPlan, /Upgrade/);
  const error = renderLandingAccount({ user, error: "구독 정보를 불러오지 못했습니다." });
  assert.match(error, /role="alert">구독 정보를 불러오지 못했습니다/);
  assert.doesNotMatch(error, /잔여 크레딧/);
  assert.equal(renderLandingAccount({ user: null }), "");
});

test("landing profile loads fresh subscription information on opening", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const effects = [];
  const stateUpdates = [];
  let stateIndex = 0;
  let request;
  globalThis.fetch = async (url, options) => {
    request = { url, options };
    return { ok: true, json: async () => ({ plan: "standard", balance: 42 }) };
  };
  const component = loadModule("app/components/landing-auth-account.tsx", {
    react: {
      ...React,
      useState: () => {
        const index = stateIndex++;
        return [([true, false, null, ""])[index], (value) => stateUpdates.push({ index, value })];
      },
      useRef: () => ({ current: null }),
      useEffect: (effect) => effects.push(effect),
    },
    "next/link": ({ children }) => children,
    "../../lib/billing/catalog": loadModule("lib/billing/catalog.ts", {}),
    "./auth-provider": {
      useAuth: () => ({ user: { id: "user-1", user_metadata: { name: "Creator" } }, isLoading: false }),
    },
  }).LandingAuthAccount;
  renderToStaticMarkup(React.createElement(component));
  const cleanup = effects[1]();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(request.url, "/api/billing/credits");
  assert.equal(request.options.cache, "no-store");
  assert.deepEqual(stateUpdates, [{ index: 2, value: { plan: "standard", balance: 42 } }]);
  cleanup();
  assert.equal(request.options.signal.aborted, true);
});

test("landing profile opens on mouse hover while retaining click and touch controls", (t) => {
  const originalDocument = globalThis.document;
  t.after(() => {
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
  });
  globalThis.document = { activeElement: null };
  const states = [false, false];
  let stateIndex = 0;
  const component = loadModule("app/components/landing-auth-account.tsx", {
    react: {
      ...React,
      useState: () => {
        const index = stateIndex++;
        return [states[index], (value) => { states[index] = typeof value === "function" ? value(states[index]) : value; }];
      },
      useRef: () => ({ current: null }),
      useEffect: () => {},
    },
    "next/link": ({ children }) => children,
    "../../lib/billing/catalog": loadModule("lib/billing/catalog.ts", {}),
    "./auth-provider": {
      useAuth: () => ({ user: { id: "user-1", user_metadata: { name: "Creator" } }, isLoading: false }),
    },
  }).LandingAuthAccount;
  function render() {
    stateIndex = 0;
    return component();
  }
  const leave = { pointerType: "mouse", currentTarget: { contains: () => false } };
  let tree = render();
  assert.equal(tree.props.children[0].props["aria-expanded"], false);
  tree.props.onPointerEnter({ pointerType: "touch" });
  assert.equal(render().props.children[0].props["aria-expanded"], false);
  tree.props.onPointerEnter({ pointerType: "mouse" });
  tree = render();
  assert.equal(tree.props.children[0].props["aria-expanded"], true);
  tree.props.onPointerLeave(leave);
  tree = render();
  assert.equal(tree.props.children[0].props["aria-expanded"], false);
  tree.props.children[0].props.onClick();
  tree = render();
  assert.equal(tree.props.children[0].props["aria-expanded"], true);
  tree.props.children[0].props.onClick();
  assert.equal(render().props.children[0].props["aria-expanded"], false);
});

function signedWebhookRequest(event, options = {}) {
  const id = "evt_test_123";
  const timestamp = new Date();
  const body = JSON.stringify(event);
  const signature = new Webhook(webhookSecret).sign(id, timestamp, body);
  return new Request("https://example.test/api/webhooks/polar", {
    method: "POST",
    headers: {
      "webhook-id": id,
      "webhook-timestamp": String(Math.floor(timestamp.getTime() / 1000)),
      "webhook-signature": options.invalidSignature ? "v1,invalid" : signature,
    },
    body,
  });
}

test("verified Polar orders reach both credit processing and billing history", async () => {
  const calls = [];
  const route = loadModule("app/api/webhooks/polar/route.ts", {
    "../../../../lib/billing/catalog": {
      isBillingProductKey: (key) => ["start", "standard", "premium", "topup"].includes(key),
    },
    "../../../../lib/polar": {
      getPolarEnvironment: () => "sandbox",
      getPolarProductKey: (id) => id === "product_topup" ? "topup" : null,
      getPolarWebhookSecret: () => webhookSecret,
    },
    "../../../../lib/supabase/admin": {
      getSupabaseAdminClient: () => ({
        rpc: async (...args) => {
          calls.push(args);
          return { data: "processed", error: null };
        },
      }),
    },
  });
  const event = { type: "order.paid", data: { id: "order_123", product_id: "product_topup" } };
  const response = await route.POST(signedWebhookRequest(event));
  assert.equal(response.status, 200);
  assert.deepEqual(calls, [[
    "process_polar_webhook",
    {
      p_webhook_id: "evt_test_123",
      p_event_type: "order.paid",
      p_event_data: event.data,
      p_product_key: "topup",
      p_pending_product_key: null,
    },
  ], [
    "sync_polar_billing_snapshot",
    { p_environment: "sandbox", p_kind: "order", p_data: event.data },
  ]]);
});

test("billing history failures request a retry without repeating credit grants", async () => {
  let processed = false;
  let snapshots = 0;
  const route = loadModule("app/api/webhooks/polar/route.ts", {
    "../../../../lib/billing/catalog": { isBillingProductKey: () => false },
    "../../../../lib/polar": {
      getPolarEnvironment: () => "sandbox",
      getPolarProductKey: () => "topup",
      getPolarWebhookSecret: () => webhookSecret,
    },
    "../../../../lib/supabase/admin": {
      getSupabaseAdminClient: () => ({
        rpc: async (name) => {
          if (name === "process_polar_webhook") {
            const result = processed ? "duplicate" : "granted";
            processed = true;
            return { data: result, error: null };
          }
          snapshots++;
          return snapshots === 1
            ? { data: null, error: { message: "temporarily unavailable" } }
            : { data: "synced", error: null };
        },
      }),
    },
  });
  const event = { type: "order.paid", data: { id: "order_123" } };
  assert.equal((await route.POST(signedWebhookRequest(event))).status, 500);
  assert.equal((await route.POST(signedWebhookRequest(event))).status, 200);
  assert.equal(snapshots, 2);
});

test("refund events synchronize Polar refunds without treating them as approved requests", async () => {
  const calls = [];
  const route = loadModule("app/api/webhooks/polar/route.ts", {
    "../../../../lib/billing/catalog": { isBillingProductKey: () => false },
    "../../../../lib/polar": {
      getPolarEnvironment: () => "sandbox",
      getPolarProductKey: () => null,
      getPolarWebhookSecret: () => webhookSecret,
    },
    "../../../../lib/supabase/admin": {
      getSupabaseAdminClient: () => ({
        rpc: async (...args) => { calls.push(args); return { data: "synced", error: null }; },
      }),
    },
  });
  const event = { type: "refund.updated", data: { id: "refund_123", status: "succeeded" } };
  assert.equal((await route.POST(signedWebhookRequest(event))).status, 200);
  assert.deepEqual(calls[1], [
    "sync_polar_billing_snapshot",
    { p_environment: "sandbox", p_kind: "refund", p_data: event.data },
  ]);
});

test("a refund is recorded even if the existing credit handler requires a retry", async () => {
  const calls = [];
  const route = loadModule("app/api/webhooks/polar/route.ts", {
    "../../../../lib/billing/catalog": { isBillingProductKey: () => false },
    "../../../../lib/polar": {
      getPolarEnvironment: () => "sandbox",
      getPolarProductKey: () => null,
      getPolarWebhookSecret: () => webhookSecret,
    },
    "../../../../lib/supabase/admin": {
      getSupabaseAdminClient: () => ({
        rpc: async (name) => {
          calls.push(name);
          return name === "process_polar_webhook"
            ? { data: null, error: { message: "no matching credit grant" } }
            : { data: "synced", error: null };
        },
      }),
    },
  });
  const response = await route.POST(signedWebhookRequest({ type: "order.refunded", data: { id: "order_1" } }));
  assert.equal(response.status, 500);
  assert.deepEqual(calls, ["process_polar_webhook", "sync_polar_billing_snapshot"]);
});

test("scheduled cancellation webhook retains its subscription state and period", async () => {
  let processed;
  const data = {
    id: "sub-1", product_id: "premium-id", status: "active", pending_update: null,
    cancel_at_period_end: true, current_period_start: "2026-12-28T01:00:00Z",
    current_period_end: "2027-01-28T01:14:13Z", modified_at: "2026-12-28T01:00:00Z",
  };
  const route = loadModule("app/api/webhooks/polar/route.ts", {
    "../../../../lib/billing/catalog": { isBillingProductKey: () => false },
    "../../../../lib/polar": {
      getPolarEnvironment: () => "sandbox",
      getPolarProductKey: (id) => id === "premium-id" ? "premium" : null,
      getPolarWebhookSecret: () => webhookSecret,
      polarRequest: async () => data,
    },
    "../../../../lib/supabase/admin": {
      getSupabaseAdminClient: () => ({
        rpc: async (name, args) => { processed = { name, args }; return { data: "subscription_updated", error: null }; },
      }),
    },
  });
  const response = await route.POST(signedWebhookRequest({ type: "subscription.updated", data }));
  assert.equal(response.status, 200);
  assert.equal(processed.name, "process_polar_webhook");
  assert.deepEqual(processed.args.p_event_data, data);
  assert.equal(processed.args.p_product_key, "premium");
  assert.equal(processed.args.p_pending_product_key, null);
});

test("subscription webhooks reconcile the latest Polar state and fail closed on lookup errors", async () => {
  const live = {
    id: "sub-1", product_id: "premium-id", status: "active", pending_update: null,
    cancel_at_period_end: false, current_period_start: "2026-12-28T01:00:00Z",
    current_period_end: "2027-01-28T01:14:13Z", modified_at: "2026-12-28T02:00:00Z",
  };
  let processed;
  let fail = false;
  const route = loadModule("app/api/webhooks/polar/route.ts", {
    "../../../../lib/billing/catalog": { isBillingProductKey: () => false },
    "../../../../lib/polar": {
      getPolarProductKey: (id) => id === "premium-id" ? "premium" : null,
      getPolarWebhookSecret: () => webhookSecret,
      polarRequest: async () => { if (fail) throw new Error("unavailable"); return live; },
    },
    "../../../../lib/supabase/admin": {
      getSupabaseAdminClient: () => ({
        rpc: async (_, args) => { processed = args; return { data: "subscription_updated", error: null }; },
      }),
    },
  });
  const stale = { ...live, cancel_at_period_end: true, modified_at: "2026-12-28T01:00:00Z" };
  const response = await route.POST(signedWebhookRequest({ type: "subscription.updated", data: stale }));
  assert.equal(response.status, 200);
  assert.deepEqual(processed.p_event_data, live);
  processed = undefined;
  fail = true;
  const failed = await route.POST(signedWebhookRequest({ type: "subscription.updated", data: stale }));
  assert.equal(failed.status, 503);
  assert.equal(processed, undefined);
});

test("paid subscription events retain the paid period while carrying the current Polar state", async () => {
  const live = {
    id: "sub-1", product_id: "premium-id", status: "active", pending_update: null,
    cancel_at_period_end: false, current_period_start: "2027-01-28T01:14:13Z",
    current_period_end: "2027-02-28T01:14:13Z", modified_at: "2027-01-28T01:14:13Z",
  };
  let processed;
  const route = loadModule("app/api/webhooks/polar/route.ts", {
    "../../../../lib/billing/catalog": { isBillingProductKey: () => false },
    "../../../../lib/polar": {
      getPolarEnvironment: () => "sandbox",
      getPolarProductKey: (id) => id === "premium-id" ? "premium" : null,
      getPolarWebhookSecret: () => webhookSecret,
      polarRequest: async () => live,
    },
    "../../../../lib/supabase/admin": {
      getSupabaseAdminClient: () => ({
        rpc: async (name, args) => {
          if (name === "process_polar_webhook") processed = args;
          return { data: "granted", error: null };
        },
      }),
    },
  });
  const order = {
    id: "order-1", product_id: "premium-id", subscription_id: "sub-1",
    subscription: { id: "sub-1", current_period_end: "2027-01-28T01:14:13Z" },
  };
  const response = await route.POST(signedWebhookRequest({ type: "order.paid", data: order }));
  assert.equal(response.status, 200);
  assert.deepEqual(processed.p_event_data.subscription, order.subscription);
  assert.deepEqual(processed.p_event_data.app_current_subscription, live);
  assert.equal(processed.p_event_data.app_current_product_key, "premium");
});

test("invalid Polar webhook signatures never reach the billing database", async () => {
  let rpcCalls = 0;
  const route = loadModule("app/api/webhooks/polar/route.ts", {
    "../../../../lib/billing/catalog": {
      isBillingProductKey: (key) => ["start", "standard", "premium", "topup"].includes(key),
    },
    "../../../../lib/polar": {
      getPolarProductKey: () => null,
      getPolarWebhookSecret: () => webhookSecret,
    },
    "../../../../lib/supabase/admin": {
      getSupabaseAdminClient: () => ({
        rpc: async () => { rpcCalls += 1; return { data: null, error: null }; },
      }),
    },
  });
  const response = await route.POST(signedWebhookRequest(
    { type: "order.paid", data: { id: "order_123" } },
    { invalidSignature: true },
  ));
  assert.equal(response.status, 400);
  assert.equal(rpcCalls, 0);
});

test("Upstash increments both RPM and RPD windows even when RPM is exceeded", async () => {
  const calls = [];
  class FakeRateLimit {
    static slidingWindow(limit, duration) { return { kind: "sliding", limit, duration }; }
    static fixedWindow(limit, duration) { return { kind: "fixed", limit, duration }; }
    constructor(options) { this.prefix = options.prefix; }
    async limit(identifier) {
      calls.push([this.prefix, identifier]);
      return {
        success: this.prefix.endsWith(":rpd"),
        reset: Date.now() + 1_000,
      };
    }
  }
  const rateLimit = loadModule("lib/upstash/rate-limit.ts", {
    "server-only": {},
    "@upstash/ratelimit": { Ratelimit: FakeRateLimit },
    "@upstash/redis": { Redis: class {} },
  });
  const previousUrl = process.env.UPSTASH_REDIS_REST_URL;
  const previousToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  process.env.UPSTASH_REDIS_REST_URL = "https://redis.example.test";
  process.env.UPSTASH_REDIS_REST_TOKEN = "test-token";
  try {
    const result = await rateLimit.checkGenerationRateLimit("user-123");
    assert.deepEqual(calls, [
      ["personacanvas:generation:rpm", "user-123"],
      ["personacanvas:generation:rpd", "user-123"],
    ]);
    assert.equal(result.allowed, false);
    assert.equal(result.minuteAllowed, false);
    assert.equal(result.dayAllowed, true);
  } finally {
    if (previousUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
    else process.env.UPSTASH_REDIS_REST_URL = previousUrl;
    if (previousToken === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
    else process.env.UPSTASH_REDIS_REST_TOKEN = previousToken;
  }
});
