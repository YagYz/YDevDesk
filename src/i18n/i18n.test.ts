// Çalıştırma: node --test src/i18n/i18n.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { detectLang, dicts, translate, translateIn } from "./index.ts";

test("seçili dile göre çeviri döner", () => {
  assert.equal(translate("tr", "menu.file"), "Dosya");
    assert.equal(translate("en", "menu.file"), "File");
});

test("değişkenler yer tutucuların yerine geçer", () => {
  const out = translate("tr", "editor.saved", { name: "a.ts" });
  assert.ok(out.includes("a.ts"));
  assert.ok(!out.includes("{name}"));
});

test("eksik değişken yer tutucu olarak kalır", () => {
  assert.ok(translate("tr", "editor.saved").includes("{name}"));
});

test("eksik anahtar anahtarın kendisini döner", () => {
  assert.equal(translate("en", "olmayan.anahtar"), "olmayan.anahtar");
});

test("seçili dilde olmayan anahtar tr değerine düşer", () => {
  const fake = { tr: { a: "bir" }, en: {} };
  assert.equal(translateIn(fake, "en", "a"), "bir");
});

test("detectLang sistem dilinden seçer", () => {
  assert.equal(detectLang("tr-TR"), "tr");
  assert.equal(detectLang("tr"), "tr");
  assert.equal(detectLang("en-US"), "en");
  assert.equal(detectLang("de"), "en");
  assert.equal(detectLang(undefined), "en");
});

test("tr ve en aynı anahtar kümesine sahip", () => {
  assert.deepEqual(Object.keys(dicts.tr).sort(), Object.keys(dicts.en).sort());
});
