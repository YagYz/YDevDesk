// Çalıştırma: node --test src/lib/recovery.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { missingPanels, type RecoverySnapshot } from "./recovery.ts";

const snap = (ids: string[]): RecoverySnapshot => ({
  savedAt: 1,
  cleanExit: false,
  panels: ids.map((id) => ({ id, component: "terminal", title: id })),
});

test("düzen eksiksiz geri yüklendiyse eksik panel yok", () => {
  assert.deepEqual(missingPanels(snap(["term-main", "explorer"]), ["explorer", "term-main", "notes"]), []);
});

test("yalnızca düzende olmayan paneller döner", () => {
  const out = missingPanels(snap(["term-main", "term-x", "notes"]), ["term-main"]);
  assert.deepEqual(out.map((p) => p.id), ["term-x", "notes"]);
});
