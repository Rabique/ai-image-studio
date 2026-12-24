import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const dirname = path.dirname(fileURLToPath(import.meta.url));
const userId = "11111111-1111-4111-8111-111111111111";
const imageId = "22222222-2222-4222-8222-222222222222";
const imagePath = `${userId}/${imageId}.png`;

function loadRoute(relativePath, mocks) {
  const filename = path.resolve(dirname, "..", relativePath);
  const source = fs.readFileSync(filename, "utf8");
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText;
  const mod = new Module(filename);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const originalRequire = mod.require.bind(mod);
  mod.require = (name) => Object.hasOwn(mocks, name) ? mocks[name] : originalRequire(name);
  mod._compile(code, filename);
  return mod.exports;
}

function useGenerationEnvironment(t, nodeEnv = "development") {
  const previousNodeEnv = process.env.NODE_ENV;
  const previousToken = process.env.REPLICATE_API_TOKEN;
  process.env.NODE_ENV = nodeEnv;
  process.env.REPLICATE_API_TOKEN = "test-token";
  t.after(() => {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
    if (previousToken === undefined) delete process.env.REPLICATE_API_TOKEN;
    else process.env.REPLICATE_API_TOKEN = previousToken;
  });
}

function generationFixture(
  t,
  recordResult = { data: true, error: null },
  creditResult = { status: "reserved", id: "33333333-3333-4333-8333-333333333333" },
  requestUrl = "http://localhost:3000/api/generate",
  predictionFailure = false,
  rateLimitResult = { allowed: true, minuteAllowed: true, dayAllowed: true, retryAfterSeconds: 0 },
) {
  const uploads = [];
  const deletions = [];
  const reservations = [];
  const recordedImages = [];
  const releases = [];
  const predictionInputs = [];
  let replicateCalls = 0;
  const supabase = {
    auth: { getClaims: async () => ({ data: { claims: { sub: userId } }, error: null }) },
  };
  const route = loadRoute("app/api/generate/route.ts", {
    "node:crypto": { randomUUID: () => imageId },
    "../../../lib/image-generation": { imageQualities: ["low", "medium", "high"], maxReferenceBytes: 900_000 },
    "../../../lib/upstash/rate-limit": { checkGenerationRateLimit: async () => rateLimitResult },
    "../../../lib/supabase/admin": {
      getSupabaseAdminClient: () => ({
        rpc: async (name, args) => {
          if (name === "reserve_generation_credits") {
            reservations.push([name, args]);
            return { data: creditResult, error: null };
          }
          if (name === "record_generated_image_with_credits") {
            recordedImages.push([name, args]);
            return recordResult;
          }
          releases.push([name, args]);
          return { data: true, error: null };
        },
      }),
    },
    "../../../lib/r2": {
      validateR2Configuration: () => {},
      uploadR2Object: async (...args) => { uploads.push(args); },
      deleteR2Object: async (key) => { deletions.push(key); },
    },
    "../../../lib/supabase/auth-errors": { isUnauthenticated: () => false },
    "../../../lib/supabase/server": { getSupabaseServerClient: async () => supabase },
  });
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url.toString() === "https://api.replicate.com/v1/models/ideogram-ai/ideogram-4-6/predictions") {
      replicateCalls += 1;
      predictionInputs.push(JSON.parse(options.body).input);
      if (predictionFailure) return Response.json({ detail: "failed" }, { status: 500 });
      return Response.json({ id: "prediction123", status: "succeeded", output: ["https://replicate.delivery/test.png"] });
    }
    assert.equal(url.toString(), "https://replicate.delivery/test.png");
    return new Response(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), { headers: { "Content-Type": "image/png" } });
  });
  t.mock.method(console, "error", () => {});
  const form = new FormData();
  form.set("prompt", "test");
  form.set("mode", "create");
  form.set("ratio", "1:1");
  form.set("quality", "low");
  const request = {
    url: requestUrl,
    headers: new Headers({ origin: new URL(requestUrl).origin, "content-length": "100" }),
    formData: async () => form,
  };
  return { route, request, uploads, deletions, reservations, recordedImages, releases, predictionInputs, replicateCalls: () => replicateCalls };
}

test("generation atomically records image metadata and settles reserved credits", async (t) => {
  useGenerationEnvironment(t);
  const { route, request, uploads, recordedImages, releases } = generationFixture(t);
  const response = await route.POST(request);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { id: imageId });
  assert.equal(uploads[0][0], imagePath);
  assert.equal(uploads[0][2], "image/png");
  assert.equal(recordedImages[0][0], "record_generated_image_with_credits");
  assert.equal(recordedImages[0][1].p_image.storage_provider, "r2");
  assert.equal(recordedImages[0][1].p_image.storage_path, imagePath);
  assert.equal(recordedImages[0][1].p_image.prediction_id, "prediction123");
  assert.equal(recordedImages[0][1].p_image.resolution, "1024x1024");
  assert.equal(recordedImages[0][1].p_image.size_bytes, 8);
  assert.deepEqual(releases, []);
});

test("generation sends and records the 9:16 portrait size", async (t) => {
  useGenerationEnvironment(t);
  const { route, request, predictionInputs, recordedImages } = generationFixture(t);
  const form = await request.formData();
  form.set("ratio", "9:16");
  const response = await route.POST(request);
  assert.equal(response.status, 200);
  assert.equal(predictionInputs[0].size, "1440x2560");
  assert.equal(recordedImages[0][1].p_image.aspect_ratio, "9:16");
  assert.equal(recordedImages[0][1].p_image.resolution, "1440x2560");
});

test("generation accepts reference images up to 900KB and rejects larger inputs", async (t) => {
  useGenerationEnvironment(t);
  const { route, request, predictionInputs, replicateCalls } = generationFixture(t);
  const form = await request.formData();
  const bytes = new Uint8Array(900_001);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
  form.set("mode", "edit");
  form.set("image", new File([bytes.subarray(0, 900_000)], "reference.png", { type: "image/png" }));
  request.headers.set("content-length", "900500");
  assert.equal((await route.POST(request)).status, 200);
  assert.match(predictionInputs[0].images[0], /^data:image\/png;base64,/);

  form.set("image", new File([bytes], "reference.png", { type: "image/png" }));
  assert.equal((await route.POST(request)).status, 400);
  assert.equal(replicateCalls(), 1);
  request.headers.set("content-length", "930001");
  assert.equal((await route.POST(request)).status, 413);
});

test("production generation reserves credits and accepts the deployed origin", async (t) => {
  useGenerationEnvironment(t, "production");
  const { route, request, reservations, recordedImages } = generationFixture(
    t,
    undefined,
    { status: "reserved", id: "33333333-3333-4333-8333-333333333333" },
    "https://www.ai-personacanvas.art/api/generate",
  );
  const response = await route.POST(request);
  assert.equal(response.status, 200);
  assert.deepEqual(reservations, [["reserve_generation_credits", { p_user_id: userId, p_quality: "low" }]]);
  assert.equal(recordedImages[0][1].p_reservation_id, "33333333-3333-4333-8333-333333333333");
});

test("generation stops before Replicate when credits are insufficient", async (t) => {
  useGenerationEnvironment(t, "production");
  const { route, request, replicateCalls } = generationFixture(
    t,
    undefined,
    { status: "insufficient_credits", balance: 0, required: 1 },
    "https://www.ai-personacanvas.art/api/generate",
  );
  const response = await route.POST(request);
  assert.equal(response.status, 402);
  assert.equal(replicateCalls(), 0);
});

test("high quality is rejected when its separate allowance is exhausted", async (t) => {
  useGenerationEnvironment(t, "production");
  const { route, request, replicateCalls } = generationFixture(
    t,
    undefined,
    { status: "high_limit", high_remaining: 0 },
    "https://www.ai-personacanvas.art/api/generate",
  );
  const form = await request.formData();
  form.set("quality", "high");
  request.formData = async () => form;
  const response = await route.POST(request);
  assert.equal(response.status, 403);
  assert.equal(replicateCalls(), 0);
});

test("a failed Replicate request releases reserved credits", async (t) => {
  useGenerationEnvironment(t, "production");
  const { route, request, releases } = generationFixture(
    t,
    undefined,
    { status: "reserved", id: "33333333-3333-4333-8333-333333333333" },
    "https://www.ai-personacanvas.art/api/generate",
    true,
  );
  const response = await route.POST(request);
  assert.equal(response.status, 502);
  assert.deepEqual(releases, [["release_generation_credit_reservation", { p_reservation_id: "33333333-3333-4333-8333-333333333333" }]]);
});

test("Upstash request limits count valid requests and stop generation", async (t) => {
  useGenerationEnvironment(t, "production");
  const { route, request, replicateCalls } = generationFixture(
    t,
    undefined,
    undefined,
    "https://www.ai-personacanvas.art/api/generate",
    false,
    { allowed: false, minuteAllowed: false, dayAllowed: true, retryAfterSeconds: 12 },
  );
  const response = await route.POST(request);
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("retry-after"), "12");
  assert.equal(replicateCalls(), 0);
});

test("generation removes the object after a definite metadata rejection", async (t) => {
  useGenerationEnvironment(t);
  const { route, request, deletions } = generationFixture(t, { data: false, error: null });
  assert.equal((await route.POST(request)).status, 502);
  assert.deepEqual(deletions, [imagePath]);
});

test("generation retains the object when the atomic database outcome is uncertain", async (t) => {
  useGenerationEnvironment(t);
  const { route, request, deletions } = generationFixture(t, { data: null, error: { message: "timeout" } });
  assert.equal((await route.POST(request)).status, 502);
  assert.deepEqual(deletions, []);
});

function lookupFixture(t, row, authenticated = true) {
  const signed = [];
  const conditions = [];
  const query = {
    select: () => query,
    eq: (column, value) => { conditions.push([column, value]); return query; },
    maybeSingle: async () => ({ data: row, error: null }),
  };
  const supabase = {
    auth: { getClaims: async () => ({ data: authenticated ? { claims: { sub: userId } } : null, error: null }) },
    from: () => query,
    storage: { from: () => ({ download: async () => ({ data: new Blob(["old"], { type: "image/png" }), error: null }) }) },
  };
  const route = loadRoute("app/api/images/[id]/route.ts", {
    "../../../../lib/r2": { createR2ReadUrl: async (...args) => { signed.push(args); return "https://example.test/signed"; } },
    "../../../../lib/supabase/admin": {},
    "../../../../lib/supabase/auth-errors": { isUnauthenticated: () => false },
    "../../../../lib/supabase/server": { getSupabaseServerClient: async () => supabase },
  });
  t.mock.method(console, "error", () => {});
  return { route, signed, conditions };
}

test("owner receives a private R2 download redirect", async (t) => {
  const { route, signed, conditions } = lookupFixture(t, { storage_provider: "r2", storage_path: imagePath });
  const response = await route.GET(new Request("http://localhost/api/images/id?download=1"), { params: Promise.resolve({ id: imageId }) });
  assert.equal(response.status, 307);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(signed, [[imagePath, true]]);
  assert.deepEqual(conditions, [["id", imageId], ["user_id", userId]]);
});

test("R2 paths outside the owned image key are rejected", async (t) => {
  const { route, signed } = lookupFixture(t, { storage_provider: "r2", storage_path: `${userId}/../other.png` });
  const response = await route.GET(new Request("http://localhost/api/images/id"), { params: Promise.resolve({ id: imageId }) });
  assert.equal(response.status, 500);
  assert.deepEqual(signed, []);
});

test("unauthenticated users cannot receive an R2 URL", async (t) => {
  const { route, signed } = lookupFixture(t, { storage_provider: "r2", storage_path: imagePath }, false);
  const response = await route.GET(new Request("http://localhost/api/images/id"), { params: Promise.resolve({ id: imageId }) });
  assert.equal(response.status, 401);
  assert.deepEqual(signed, []);
});

test("an image unavailable to the user does not receive an R2 URL", async (t) => {
  const { route, signed } = lookupFixture(t, null);
  const response = await route.GET(new Request("http://localhost/api/images/id"), { params: Promise.resolve({ id: imageId }) });
  assert.equal(response.status, 404);
  assert.deepEqual(signed, []);
});

test("existing Supabase images remain available", async (t) => {
  const { route, signed } = lookupFixture(t, { storage_provider: "supabase", storage_path: imagePath });
  const response = await route.GET(new Request("http://localhost/api/images/id?download=1"), { params: Promise.resolve({ id: imageId }) });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-disposition"), "attachment");
  assert.equal(await response.text(), "old");
  assert.deepEqual(signed, []);
});

function deletionFixture(t, options = {}) {
  const events = [];
  const lookup = {
    select: () => lookup,
    eq: (column, value) => { events.push(["lookup", column, value]); return lookup; },
    maybeSingle: async () => ({ data: options.row === undefined ? { storage_provider: "r2", storage_path: imagePath } : options.row, error: null }),
  };
  const deletion = {
    delete: () => { events.push(["metadata-delete"]); return deletion; },
    eq: (column, value) => { events.push(["delete-filter", column, value]); return deletion; },
    select: () => deletion,
    maybeSingle: async () => ({ data: options.metadataError ? null : { id: imageId }, error: options.metadataError ?? null }),
  };
  const supabase = {
    auth: { getClaims: async () => ({ data: options.unauthenticated ? null : { claims: { sub: userId } }, error: null }) },
    from: () => lookup,
  };
  const admin = {
    from: () => deletion,
    storage: { from: (bucket) => ({
      remove: async (keys) => {
        events.push(["supabase-delete", bucket, keys]);
        return { error: options.storageError ?? null };
      },
    }) },
  };
  const route = loadRoute("app/api/images/[id]/route.ts", {
    "../../../../lib/r2": {
      deleteR2Object: async (key) => {
        events.push(["r2-delete", key]);
        if (options.storageError) throw options.storageError;
      },
    },
    "../../../../lib/supabase/admin": { getSupabaseAdminClient: () => {
      if (options.configError) throw options.configError;
      return admin;
    } },
    "../../../../lib/supabase/auth-errors": { isUnauthenticated: () => false },
    "../../../../lib/supabase/server": { getSupabaseServerClient: async () => supabase },
  });
  t.mock.method(console, "error", () => {});
  const request = new Request("https://example.test/api/images/" + imageId, {
    method: "DELETE",
    headers: { origin: options.origin ?? "https://example.test" },
  });
  return { route, events, request, context: { params: Promise.resolve({ id: imageId }) } };
}

test("owner can delete an R2 image and its metadata", async (t) => {
  const { route, request, context, events } = deletionFixture(t);
  assert.equal((await route.DELETE(request, context)).status, 204);
  assert.deepEqual(events, [
    ["lookup", "id", imageId], ["lookup", "user_id", userId],
    ["r2-delete", imagePath], ["metadata-delete"],
    ["delete-filter", "id", imageId], ["delete-filter", "user_id", userId],
    ["delete-filter", "storage_path", imagePath], ["delete-filter", "storage_provider", "r2"],
  ]);
});

test("image deletion rejects cross-origin and unauthenticated requests", async (t) => {
  const crossOrigin = deletionFixture(t, { origin: "https://other.example" });
  assert.equal((await crossOrigin.route.DELETE(crossOrigin.request, crossOrigin.context)).status, 403);
  assert.deepEqual(crossOrigin.events, []);
  const unauthenticated = deletionFixture(t, { unauthenticated: true });
  assert.equal((await unauthenticated.route.DELETE(unauthenticated.request, unauthenticated.context)).status, 401);
  assert.deepEqual(unauthenticated.events, []);
});

test("deletion cannot access another user's image or an invalid R2 path", async (t) => {
  const unavailable = deletionFixture(t, { row: null });
  assert.equal((await unavailable.route.DELETE(unavailable.request, unavailable.context)).status, 404);
  assert.equal(unavailable.events.some(([event]) => event.endsWith("-delete")), false);
  const invalidPath = deletionFixture(t, { row: { storage_provider: "r2", storage_path: `${userId}/../other.png` } });
  assert.equal((await invalidPath.route.DELETE(invalidPath.request, invalidPath.context)).status, 500);
  assert.equal(invalidPath.events.some(([event]) => event.endsWith("-delete")), false);
});

test("storage failure preserves metadata for retry", async (t) => {
  const { route, request, context, events } = deletionFixture(t, { storageError: new Error("storage unavailable") });
  assert.equal((await route.DELETE(request, context)).status, 503);
  assert.equal(events.some(([event]) => event === "metadata-delete"), false);
});

test("missing admin configuration does not delete the storage object", async (t) => {
  const { route, request, context, events } = deletionFixture(t, { configError: new Error("not configured") });
  assert.equal((await route.DELETE(request, context)).status, 503);
  assert.equal(events.some(([event]) => event.endsWith("-delete")), false);
});

test("metadata failure is reported after storage deletion", async (t) => {
  const { route, request, context, events } = deletionFixture(t, { metadataError: new Error("database unavailable") });
  const response = await route.DELETE(request, context);
  assert.equal(response.status, 503);
  assert.match(await response.text(), /다시 시도/);
  assert.ok(events.findIndex(([event]) => event === "r2-delete") < events.findIndex(([event]) => event === "metadata-delete"));
});

test("owner can delete a legacy Supabase Storage image", async (t) => {
  const { route, request, context, events } = deletionFixture(t, { row: { storage_provider: "supabase", storage_path: imagePath } });
  assert.equal((await route.DELETE(request, context)).status, 204);
  assert.ok(events.some((event) => JSON.stringify(event) === JSON.stringify(["supabase-delete", "generated-images", [imagePath]])));
  assert.ok(events.some(([event]) => event === "metadata-delete"));
});
