// Çalıştırma: node --test src/i18n/i18n.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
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

test("her modülün adı ve açıklaması sözlükte var", () => {
  const dir = new URL("../modules/", import.meta.url);
  const ids = readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  assert.ok(ids.length > 0);
  for (const id of ids) for (const part of ["title", "desc"]) assert.ok(`module.${id}.${part}` in dicts.tr, `module.${id}.${part}`);
});

test("çevirilerin yer tutucuları iki dilde aynı", () => {
  const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  for (const key of Object.keys(dicts.tr)) assert.deepEqual(vars(dicts.en[key]), vars(dicts.tr[key]), key);
});
