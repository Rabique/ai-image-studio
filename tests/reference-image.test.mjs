import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const filename = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "lib", "reference-image.ts");
const source = fs.readFileSync(filename, "utf8");
const code = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const mod = new Module(filename);
mod.filename = filename;
mod.paths = Module._nodeModulePaths(path.dirname(filename));
const originalRequire = mod.require.bind(mod);
mod.require = (name) => name === "./image-generation" ? { maxReferenceBytes: 900_000 } : originalRequire(name);
mod._compile(code, filename);
const { prepareReferenceImage } = mod.exports;

function imageFile(size, type = "image/png") {
  return new File([new Uint8Array(size)], "portrait.png", { type });
}

test("small reference images remain unchanged and invalid uploads are rejected", async () => {
  const original = imageFile(900_000);
  assert.equal(await prepareReferenceImage(original), original);
  await assert.rejects(prepareReferenceImage(imageFile(0)), /10MB/);
  await assert.rejects(prepareReferenceImage(imageFile(10_000_001)), /10MB/);
  await assert.rejects(prepareReferenceImage(imageFile(1, "image/gif")), /PNG, JPEG 또는 WebP/);
});

test("large images are compressed with preserved proportions and the object URL is released", async (t) => {
  const oldImage = globalThis.Image;
  const oldDocument = globalThis.document;
  const revoked = [];
  const calls = [];
  t.after(() => {
    globalThis.Image = oldImage;
    globalThis.document = oldDocument;
  });
  t.mock.method(URL, "createObjectURL", () => "blob:test");
  t.mock.method(URL, "revokeObjectURL", (url) => revoked.push(url));
  globalThis.Image = class {
    naturalWidth = 4000;
    naturalHeight = 2000;
    async decode() {}
  };
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({ drawImage: (...args) => calls.push(args.slice(1)) }),
    toBlob: (callback, type, quality) => {
      assert.equal(type, "image/webp");
      callback(new Blob([new Uint8Array(quality === 0.95 ? 950_000 : 800_000)], { type }));
    },
  };
  globalThis.document = { createElement: () => canvas };

  const result = await prepareReferenceImage(imageFile(1_000_000));
  assert.equal(result.type, "image/webp");
  assert.equal(result.size, 800_000);
  assert.equal(result.name, "portrait.webp");
  assert.deepEqual(calls, [[0, 0, 4000, 2000]]);
  assert.deepEqual(revoked, ["blob:test"]);
});

test("image decoding failures are reported and the object URL is released", async (t) => {
  const oldImage = globalThis.Image;
  const revoked = [];
  t.after(() => { globalThis.Image = oldImage; });
  t.mock.method(URL, "createObjectURL", () => "blob:test");
  t.mock.method(URL, "revokeObjectURL", (url) => revoked.push(url));
  globalThis.Image = class {
    async decode() { throw new Error("decode failed"); }
  };
  await assert.rejects(prepareReferenceImage(imageFile(900_001)), /이미지를 열 수 없습니다/);
  assert.deepEqual(revoked, ["blob:test"]);
});
