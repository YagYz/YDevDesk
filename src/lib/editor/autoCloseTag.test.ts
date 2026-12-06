// Çalıştırma: node --test src/lib/editor/autoCloseTag.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { closingTagFor } from "./autoCloseTag.ts";

test("basit etiket kapanır", () => {
  assert.equal(closingTagFor("<div>"), "</div>");
  assert.equal(closingTagFor("  <section>"), "</section>");
});

test("öznitelikli etiket kapanır", () => {
  assert.equal(closingTagFor('<div class="a b" id=x>'), "</div>");
  assert.equal(closingTagFor('<a href="x>y">'), "</a>");
});

test("void etiketler kapanmaz", () => {
  assert.equal(closingTagFor("<br>"), null);
  assert.equal(closingTagFor('<img src="a.png">'), null);
  assert.equal(closingTagFor("<INPUT type=text>"), null);
});

test("kendini kapatan, kapanış ve yorum etiketleri kapanmaz", () => {
  assert.equal(closingTagFor("<div/>"), null);
  assert.equal(closingTagFor('<Foo bar="1" />'), null);
  assert.equal(closingTagFor("</div>"), null);
  assert.equal(closingTagFor("<!-- x -->"), null);
  assert.equal(closingTagFor("a > b"), null);
});

test("bileşen adları büyük/küçük harfi korur", () => {
  assert.equal(closingTagFor("<MyComp>"), "</MyComp>");
});
