import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import path from "node:path";
import test from "node:test";
import ts from "typescript";

function loadModule(relativePath, mocks) {
  const filename = path.resolve(relativePath);
  const code = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText;
  const mod = new Module(filename);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const original = mod.require.bind(mod);
  mod.require = (name) => Object.hasOwn(mocks, name) ? mocks[name] : original(name);
  mod._compile(code, filename);
  return mod.exports;
}

test("admin access verifies the session and database role on every call", async () => {
  let claims = { sub: "user-1" };
  let role = "admin";
  let roleQueries = 0;
  const auth = loadModule("lib/admin/auth.ts", {
    "server-only": {},
    "../supabase/auth-errors": { isUnauthenticated: () => false },
    "../supabase/server": {
      getSupabaseServerClient: async () => ({
        auth: { getClaims: async () => ({ data: { claims }, error: null }) },
        from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => {
          roleQueries++;
          return { data: { role }, error: null };
        } }) }) }),
      }),
    },
  });
  assert.equal((await auth.getAdminAccess()).status, 200);
  role = "user";
  assert.equal((await auth.getAdminAccess()).status, 403);
  role = null;
  assert.equal((await auth.getAdminAccess()).status, 403);
  claims = {};
  assert.equal((await auth.getAdminAccess()).status, 401);
  assert.equal(roleQueries, 3);
});

test("admin OAuth callback returns to admin while ordinary OAuth returns to the dashboard", async () => {
  const originalUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const originalKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.test";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "test-key";
  try {
    const response = (location) => ({
      location, headers: new Headers(),
      cookies: { getAll: () => [], set: () => {}, delete: () => {} },
    });
    const proxy = loadModule("proxy.ts", {
      "@supabase/ssr": { createServerClient: () => ({
        auth: {
          getClaims: async () => ({ data: null, error: null }),
          exchangeCodeForSession: async () => ({ error: null }),
        },
      }) },
      "next/server": { NextResponse: { next: () => response(null), redirect: (url) => response(url.pathname) } },
      "./lib/supabase/auth-errors": { isUnauthenticated: () => false },
    }).proxy;
    for (const [admin, expected] of [[true, "/admin"], [false, "/dashboard"]]) {
      const url = new URL("https://example.test/dashboard?code=example");
      const result = await proxy({
        url: url.href, nextUrl: url,
        cookies: { getAll: () => [], get: () => admin ? { value: "1" } : undefined },
      });
      assert.equal(result.location, expected);
    }
  } finally {
    if (originalUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    else process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = originalKey;
  }
});

function planFixture({ status = 200, origin = true, insertError = null, patchError = false, mismatch = false } = {}) {
  const calls = [];
  let productCalls = 0;
  const admin = {
    from: (table) => ({
      insert: (value) => {
        calls.push(["insert", table, value]);
        return { select: () => ({ single: async () => ({ data: insertError ? null : { id: "op-1" }, error: insertError }) }) };
      },
      update: (value) => {
        calls.push(["update", table, value]);
        return { eq: () => ({ is: () => ({ select: () => ({ single: async () => ({ data: { id: "op-1" }, error: null }) }) }) }) };
      },
    }),
  };
  const api = loadModule("app/api/admin/plans/route.ts", {
    "../../../../lib/admin/auth": {
      getAdminAccess: async () => status === 200 ? { status, userId: "admin-1" } : { status },
      adminError: (code) => Response.json({ error: "denied" }, { status: code }),
    },
    "../../../../lib/billing/catalog": { isPlanKey: (key) => ["start", "standard", "premium"].includes(key) },
    "../../../../lib/billing/live-plans": {
      getPlanProduct: async () => {
        productCalls++;
        return { id: "product-1", priceId: "price-1", price: productCalls === 1 || mismatch ? 3900 : 4900, otherPriceIds: ["usd-price"] };
      },
    },
    "../../../../lib/billing/request": { sameOriginRequest: () => origin },
    "../../../../lib/polar": {
      getPolarEnvironment: () => "sandbox",
      polarRequest: async (url, options) => {
        calls.push(["polar", url, JSON.parse(options.body)]);
        if (patchError) throw new Error("timeout");
        return {};
      },
    },
    "../../../../lib/supabase/admin": { getSupabaseAdminClient: () => admin },
  });
  const post = (body) => api.POST(new Request("https://example.test/api/admin/plans", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }));
  return { post, calls };
}

test("plan mutations reject non-admin and cross-origin requests before touching Polar or the database", async () => {
  for (const options of [{ status: 401 }, { status: 403 }, { status: 503 }, { origin: false }]) {
    const fixture = planFixture(options);
    const response = await fixture.post({ action: "price", key: "start", price: 4900, priceId: "price-1" });
    assert.ok([401, 403, 503].includes(response.status));
    assert.deepEqual(fixture.calls, []);
  }
});

test("price change preserves other currencies and confirms the Polar result", async () => {
  const fixture = planFixture();
  const response = await fixture.post({ action: "price", key: "start", price: 4900, priceId: "price-1" });
  assert.equal(response.status, 200);
  assert.deepEqual(fixture.calls.map((call) => call[0]), ["insert", "polar", "update"]);
  assert.deepEqual(fixture.calls[1][2], { prices: [
    { id: "usd-price" }, { amount_type: "fixed", price_amount: 4900, price_currency: "krw" },
  ] });
  assert.equal(fixture.calls[2][2].outcome, "confirmed");
});

test("uncertain or concurrent price changes remain blocked instead of reporting success", async () => {
  for (const options of [{ patchError: true }, { mismatch: true }, { insertError: { code: "23505" } }]) {
    const fixture = planFixture(options);
    const response = await fixture.post({ action: "price", key: "start", price: 4900, priceId: "price-1" });
    assert.ok([409, 503].includes(response.status));
    assert.equal(fixture.calls.some((call) => call[0] === "update"), false);
  }
});

test("credit updates reject invalid values without changing settings", async () => {
  const fixture = planFixture();
  for (const credits of [0, -1, 1.5, 1_000_001, "100"]) {
    assert.equal((await fixture.post({ action: "credits", key: "start", credits })).status, 400);
  }
  assert.deepEqual(fixture.calls, []);
});

test("refund review requires admin, same origin and only updates review metadata", async () => {
  const writes = [];
  let allowed = false;
  const api = loadModule("app/api/admin/refunds/[id]/route.ts", {
    "../../../../../lib/admin/auth": {
      getAdminAccess: async () => allowed ? { status: 200, userId: "admin-1" } : { status: 403 },
      adminError: (status) => Response.json({ error: "denied" }, { status }),
    },
    "../../../../../lib/billing/request": { sameOriginRequest: () => true },
    "../../../../../lib/supabase/admin": {
      getSupabaseAdminClient: () => ({
        from: () => ({ update: (value) => {
          writes.push(value);
          return { eq: () => ({ in: (_, statuses) => {
            assert.deepEqual(statuses, ["pending", "reviewing"]);
            return { select: () => ({ maybeSingle: async () => ({ data: { id: "request" }, error: null }) }) };
          } }) };
        } }),
      }),
    },
  });
  const params = Promise.resolve({ id: "00000000-0000-4000-8000-000000000001" });
  const request = () => new Request("https://example.test/api/admin/refunds/1", {
    method: "PATCH", body: JSON.stringify({ status: "approved", note: "수동 확인" }),
  });
  assert.equal((await api.PATCH(request(), { params })).status, 403);
  assert.deepEqual(writes, []);
  allowed = true;
  assert.equal((await api.PATCH(request(), { params })).status, 200);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].status, "approved");
  assert.equal(writes[0].resolved_by, "admin-1");
  assert.equal(writes[0].resolution_note, "수동 확인");
  assert.deepEqual(Object.keys(writes[0]).sort(), ["resolution_note", "resolved_at", "resolved_by", "status", "updated_at"]);
});
