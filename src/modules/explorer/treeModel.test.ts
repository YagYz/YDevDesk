import test from "node:test";
import assert from "node:assert/strict";
import { joinRel, parentRel, pushRecent, remapPath, sortEntries, validateName } from "./treeModel.ts";

test("validateName", () => {
  assert.equal(validateName("a/b"), "invalid");
  assert.equal(validateName("a\\b"), "invalid");
  assert.equal(validateName(""), "empty");
  assert.equal(validateName("   "), "empty");
  assert.equal(validateName(".."), "invalid");
  assert.equal(validateName("."), "invalid");
  assert.equal(validateName("a.ts"), "ok");
});

test("joinRel / parentRel", () => {
  assert.equal(joinRel("", "a"), "a");
  assert.equal(joinRel("src", "a.ts"), "src/a.ts");
  assert.equal(parentRel("src/a.ts"), "src");
  assert.equal(parentRel("a"), "");
  assert.equal(parentRel(""), "");
});

test("sortEntries: klasör önce, harf duyarsız", () => {
  const out = sortEntries([
    { name: "b.ts", is_dir: false, size: 1 },
    { name: "Zeta", is_dir: true, size: 0 },
    { name: "A.ts", is_dir: false, size: 1 },
    { name: "alpha", is_dir: true, size: 0 },
  ]);
  assert.deepEqual(out.map((e) => e.name), ["alpha", "Zeta", "A.ts", "b.ts"]);
});

test("pushRecent: tekilleştirir ve keser", () => {
  assert.deepEqual(pushRecent(["a", "b"], "b"), ["b", "a"]);
  const many = Array.from({ length: 10 }, (_, i) => `p${i}`);
  const out = pushRecent(many, "new");
  assert.equal(out.length, 10);
  assert.equal(out[0], "new");
  assert.equal(out.includes("p9"), false);
});

test("remapPath", () => {
  assert.equal(remapPath("src/a/b.ts", "src/a", "src/c"), "src/c/b.ts");
  assert.equal(remapPath("src/a", "src/a", "src/c"), "src/c");
  assert.equal(remapPath("x", "src", "y"), null);
  assert.equal(remapPath("src/ab", "src/a", "src/z"), null);
  assert.equal(remapPath("src/a/b/c.ts", "src/a", "src/z"), "src/z/b/c.ts");
});

test("sameEntries: aynı liste true, fark false", async () => {
  const { sameEntries } = await import("./treeModel.ts");
  const a = [{ name: "a", is_dir: false, size: 1 }, { name: "b", is_dir: true, size: 0 }];
  assert.equal(sameEntries(a, [...a]), true);
  assert.equal(sameEntries(undefined, a), false);
  assert.equal(sameEntries(a, a.slice(0, 1)), false);
  assert.equal(sameEntries(a, [{ ...a[0], size: 2 }, a[1]]), false);
});
