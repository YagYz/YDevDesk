// Çalıştırma: node --test src/lib/dockPlacement.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { pickRightModuleGroup } from "./dockPlacement.ts";

const g = (id: string, left: number, top: number, right: number, bottom: number) => ({ id, left, top, right, bottom });

test("terminalin sağındaki en geniş modül grubu seçilir", () => {
  const picked = pickRightModuleGroup([g("a", 1000, 0, 1300, 250), g("b", 1000, 250, 1300, 800), g("sol", 0, 0, 250, 800)], 1000);
  assert.equal(picked, "b");
});

test("terminalin solundaki gruplar seçilmez", () => {
  assert.equal(pickRightModuleGroup([g("sol", 0, 0, 250, 800)], 1000), null);
});

test("alan eşitse en üstteki seçilir", () => {
  assert.equal(pickRightModuleGroup([g("alt", 1000, 400, 1300, 800), g("ust", 1000, 0, 1300, 400)], 1000), "ust");
});

test("boyutsuz (gizli) gruplar yok sayılır, aday yoksa null", () => {
  assert.equal(pickRightModuleGroup([g("x", 1000, 0, 1000, 0)], 1000), null);
  assert.equal(pickRightModuleGroup([], 1000), null);
});
