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

function useGenerationEnvironment(t) {
  const previousNodeEnv = process.env.NODE_ENV;
  const previousToken = process.env.REPLICATE_API_TOKEN;
  process.env.NODE_ENV = "development";
  process.env.REPLICATE_API_TOKEN = "test-token";
  t.after(() => {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
    if (previousToken === undefined) delete process.env.REPLICATE_API_TOKEN;
    else process.env.REPLICATE_API_TOKEN = previousToken;
  });
}

function generationFixture(t, insertResult = { error: null, status: 201 }) {
  const uploads = [];
  const deletions = [];
  const rows = [];
  const supabase = {
    auth: { getClaims: async () => ({ data: { claims: { sub: userId } }, error: null }) },
    from: () => ({ insert: async (row) => { rows.push(row); return insertResult; } }),
  };
  const route = loadRoute("app/api/generate/route.ts", {
    "node:crypto": { randomUUID: () => imageId },
    "../../../lib/image-generation": { imageQualities: ["low", "medium", "high"] },
    "../../../lib/r2": {
      validateR2Configuration: () => {},
      uploadR2Object: async (...args) => { uploads.push(args); },
      deleteR2Object: async (key) => { deletions.push(key); },
    },
    "../../../lib/supabase/auth-errors": { isUnauthenticated: () => false },
    "../../../lib/supabase/server": { getSupabaseServerClient: async () => supabase },
  });
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url.toString() === "https://api.replicate.com/v1/models/ideogram-ai/ideogram-4-6/predictions") {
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
    url: "http://localhost:3000/api/generate",
    headers: new Headers({ origin: "http://localhost:3000", "content-length": "100" }),
    formData: async () => form,
  };
  return { route, request, uploads, deletions, rows };
}

test("generation uploads to R2 and records image metadata", async (t) => {
  useGenerationEnvironment(t);
  const { route, request, uploads, rows } = generationFixture(t);
  const response = await route.POST(request);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { id: imageId });
  assert.equal(uploads[0][0], imagePath);
  assert.equal(uploads[0][2], "image/png");
  assert.equal(rows[0].storage_provider, "r2");
  assert.equal(rows[0].storage_path, imagePath);
  assert.equal(rows[0].prediction_id, "prediction123");
  assert.equal(rows[0].resolution, "1024x1024");
  assert.equal(rows[0].size_bytes, 8);
});

test("generation deletes the object after a definite database rejection", async (t) => {
  useGenerationEnvironment(t);
  const { route, request, deletions } = generationFixture(t, { error: { message: "rejected" }, status: 400 });
  assert.equal((await route.POST(request)).status, 502);
  assert.deepEqual(deletions, [imagePath]);
});

test("generation retains the object when the database outcome is uncertain", async (t) => {
  useGenerationEnvironment(t);
  const { route, request, deletions } = generationFixture(t, { error: { message: "timeout" }, status: 408 });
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
