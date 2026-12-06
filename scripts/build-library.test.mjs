import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { buildLibrary } from "./build-library.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const srcDir = join(here, "..", "extensions-library");

function build() {
  const outDir = mkdtempSync(join(tmpdir(), "ydd-lib-"));
  const index = buildLibrary({ srcDir, outDir });
  return { outDir, index };
}

test("dört eklentinin hepsi indekste", () => {
  const { index } = build();
  assert.equal(index.version, 1);
  assert.deepEqual(
    index.extensions.map((e) => e.id).sort(),
    ["ydev-cpp", "ydev-python", "ydev-python-fast", "ydev-rust"],
  );
});

test("sha256 paket baytlarıyla eşleşir ve url yalnızca dosya adıdır", () => {
  const { outDir, index } = build();
  for (const e of index.extensions) {
    assert.match(e.url, /^[A-Za-z0-9._-]+\.json$/);
    assert.equal(e.url, `${e.id}-${e.version}.json`);
    const bytes = readFileSync(join(outDir, e.url));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), e.sha256);
    const bundle = JSON.parse(bytes.toString("utf8"));
    assert.equal(bundle.manifest.id, e.id);
    assert.ok(bundle.files["snippets.json"], `${e.id} snippets.json`);
    assert.ok(!("extension.json" in bundle.files));
  }
});

test("index.json diskte indeksle aynıdır", () => {
  const { outDir, index } = build();
  assert.deepEqual(JSON.parse(readFileSync(join(outDir, "index.json"), "utf8")), index);
});

test("ydev-python Node.js gerektirir, ty gerektirmez", () => {
  const { index } = build();
  const by = Object.fromEntries(index.extensions.map((e) => [e.id, e]));
  assert.deepEqual(by["ydev-python"].requires, ["Node.js"]);
  assert.deepEqual(by["ydev-python-fast"].requires, []);
  assert.deepEqual(by["ydev-cpp"].languages, ["c", "cpp"]);
  assert.equal(by["ydev-cpp"].minAppVersion, "1.6.0");
});

test("çıktı deterministik", () => {
  const a = build();
  const b = build();
  assert.deepEqual(a.index, b.index);
});
