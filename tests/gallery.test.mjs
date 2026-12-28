import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function galleryWithRows(rows, calls, failure = null) {
  const filename = path.join(root, "lib", "gallery.ts");
  const code = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const mod = new Module(filename);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const originalRequire = mod.require.bind(mod);
  mod.require = (name) => name === "./supabase/client" ? {
    getSupabaseBrowserClient: () => ({
      from(table) {
        const request = { table, orders: [] };
        calls.push(request);
        const query = {
          select(value, options) { request.select = value; request.count = options?.count; return this; },
          eq(key, value) { request.userId = value; return this; },
          order(key) { request.orders.push(key); return this; },
          limit(value) { request.limit = value; return this; },
          or(value) { request.cursor = value; return this; },
          then(resolve) {
            const match = request.cursor?.match(/^created_at\.lt\."([^"]+)",and\(created_at\.eq\."[^"]+",id\.lt\.([^)]+)\)$/);
            const matching = rows.filter((row) => row.user_id === request.userId)
              .filter((row) => !match || row.created_at < match[1] || (row.created_at === match[1] && row.id < match[2]))
              .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
            const result = matching
              .slice(0, request.limit)
              .map(({ id, prompt, mode, created_at }) => ({ id, prompt, mode, created_at }));
            return Promise.resolve({ data: result, error: failure, count: matching.length }).then(resolve);
          },
        };
        return query;
      },
    }),
  } : originalRequire(name);
  mod._compile(code, filename);
  return mod.exports;
}

const initial = () => ({ cursor: null, realDone: false, sampleOffset: 0 });
const rows = Array.from({ length: 25 }, (_, index) => ({
  id: String(index + 1).padStart(3, "0"),
  user_id: "owner",
  prompt: `prompt ${index}`,
  mode: "create",
  created_at: "2026-01-01T00:00:00+00:00",
}));

test("keyset pages handle equal timestamps, owner isolation, and development samples", async () => {
  const calls = [];
  const { loadGalleryPage } = galleryWithRows([...rows, { ...rows[0], id: "999", user_id: "other" }], calls);
  let page = await loadGalleryPage("owner", initial(), true, 20);
  assert.equal(page.images.length, 20);
  assert.equal(page.hasMore, true);
  assert.deepEqual(calls[0].orders, ["created_at", "id"]);
  assert.equal(calls[0].limit, 20);
  assert.equal(calls[0].count, "exact");
  const all = [...page.images];
  page = await loadGalleryPage("owner", page.position, true, 10);
  assert.equal(page.images.length, 10);
  assert.equal(page.images.filter((image) => !image.sample).length, 5);
  all.push(...page.images);
  while (page.hasMore) {
    page = await loadGalleryPage("owner", page.position, true, 10);
    assert.ok(page.images.length <= 10);
    all.push(...page.images);
  }
  assert.equal(all.filter((image) => !image.sample).length, 25);
  assert.equal(new Set(all.filter((image) => !image.sample).map((image) => image.id)).size, 25);
  assert.equal(all.filter((image) => image.sample).length, 60);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].limit, 10);
});

test("full pages show More only when another real image exists", async () => {
  const calls = [];
  const { loadGalleryPage } = galleryWithRows(rows.slice(0, 20), calls);
  const exactFirst = await loadGalleryPage("owner", initial(), false, 20);
  assert.equal(exactFirst.images.length, 20);
  assert.equal(exactFirst.hasMore, false);

  const allRows = [...rows, ...rows.slice(0, 5).map((row, i) => ({ ...row, id: `1${i}0` }))];
  const gallery = galleryWithRows(allRows, []);
  const first = await gallery.loadGalleryPage("owner", initial(), false, 20);
  assert.equal(first.hasMore, true);
  const last = await gallery.loadGalleryPage("owner", first.position, false, 10);
  assert.equal(last.images.length, 10);
  assert.equal(last.hasMore, false);
});

test("production and anonymous galleries never load development samples", async () => {
  const calls = [];
  const { loadGalleryPage } = galleryWithRows(rows.slice(0, 3), calls);
  const production = await loadGalleryPage("owner", initial(), false, 20);
  assert.equal(production.images.length, 3);
  assert.equal(production.hasMore, false);
  const anonymous = await loadGalleryPage(null, initial(), false, 20);
  assert.deepEqual(anonymous.images, []);
  assert.equal(anonymous.hasMore, false);
  assert.equal(calls.length, 1);
});

test("database errors are propagated for retry", async () => {
  const failure = new Error("database unavailable");
  const { loadGalleryPage } = galleryWithRows([], [], failure);
  await assert.rejects(loadGalleryPage("owner", initial(), true, 20), failure);
});
