// Çalıştırma: node --test src/components/titlebarLayout.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { chooseLeftMode, estimateMenusWidth } from "./titlebarLayout.ts";

const base = { logo: 100, menus: 300, hamburger: 36, session: 110, sessionIcon: 32 };

test("geniş alanda tam menü", () => {
  assert.equal(chooseLeftMode({ ...base, available: 600 }), "full");
});

test("sınırda (eşit genişlik) tam menü", () => {
  assert.equal(chooseLeftMode({ ...base, available: 510 }), "full");
});

test("menüler sığmazsa hamburger", () => {
  assert.equal(chooseLeftMode({ ...base, available: 400 }), "hamburger");
  assert.equal(chooseLeftMode({ ...base, available: 246 }), "hamburger");
});

test("çok darsa simgeli oturum", () => {
  assert.equal(chooseLeftMode({ ...base, available: 245 }), "compactSession");
  assert.equal(chooseLeftMode({ ...base, available: 100 }), "compactSession");
});

test("menü genişlik tahmini etiket uzunluğuyla artar", () => {
  assert.ok(estimateMenusWidth(["Dosya", "Düzen"]) < estimateMenusWidth(["Dosya", "Düzen", "Görünüm"]));
  assert.equal(estimateMenusWidth([]), 0);
});
