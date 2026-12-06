// Çalıştırma: node --test src/lib/lsp/policy.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { crashPolicy, findRootRel, pickServerForFile, type ServerCandidate } from "./policy.ts";
import type { ServerDef } from "./types.ts";

const def = (id: string, languages: string[]): ServerDef => ({
  id, languages, command: id, args: [], rootMarkers: [".git"], requires: [],
});
const cand = (extId: string, enabled: boolean, languages: string[]): ServerCandidate => ({ extId, enabled, def: def(extId, languages) });

test("crashPolicy: 1-2 çökmede yeniden başlat, 60 sn içinde 3. çökmede dur", () => {
  const t0 = 1_000_000;
  assert.equal(crashPolicy([t0], t0), "restart");
  assert.equal(crashPolicy([t0, t0 + 1000], t0 + 1000), "restart");
  assert.equal(crashPolicy([t0, t0 + 1000, t0 + 2000], t0 + 2000), "stop");
});

test("crashPolicy: 60 saniyeden eski çökmeler sayılmaz", () => {
  const t0 = 1_000_000;
  assert.equal(crashPolicy([t0, t0 + 1000, t0 + 61_000], t0 + 61_000), "restart");
  assert.equal(crashPolicy([t0, t0 + 30_000, t0 + 60_000], t0 + 60_000), "stop");
});

test("pickServerForFile: devre dışı eklentiyi atlar, dil eşleşeni seçer", () => {
  const list = [cand("py-a", false, ["python"]), cand("py-b", true, ["python"]), cand("cpp", true, ["c", "cpp"])];
  assert.equal(pickServerForFile(list, "python")?.extId, "py-b");
  assert.equal(pickServerForFile(list, "cpp")?.extId, "cpp");
  assert.equal(pickServerForFile(list, "rust"), null);
});

test("pickServerForFile: aynı dilde iki etkin eklenti varsa ilkini seçer", () => {
  const list = [cand("py-a", true, ["python"]), cand("py-b", true, ["python"])];
  assert.equal(pickServerForFile(list, "python")?.extId, "py-a");
});

test("findRootRel: marker'ı en yakın üst klasörde bulur", async () => {
  const files = new Set(["proj/Cargo.toml", "Cargo.toml"]);
  const exists = async (p: string) => files.has(p);
  assert.equal(await findRootRel("proj/src/deep/main.rs", ["Cargo.toml"], exists), "proj");
});

test("findRootRel: marker yoksa kök (boş yol)", async () => {
  assert.equal(await findRootRel("a/b/c.py", ["pyproject.toml"], async () => false), "");
});

test("findRootRel: kök klasörde marker varsa boş yol", async () => {
  assert.equal(await findRootRel("src/x.c", [".git"], async (p) => p === ".git"), "");
});
