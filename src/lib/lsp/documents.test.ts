// Çalıştırma: node --test src/lib/lsp/documents.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildIncrementalChanges, DocVersions } from "./documents.ts";

const ch = (sl: number, sc: number, el: number, ec: number, text: string) => ({
  range: { startLineNumber: sl, startColumn: sc, endLineNumber: el, endColumn: ec },
  rangeLength: 0,
  text,
});

test("Monaco aralığı LSP aralığına (0 tabanlı) çevrilir", () => {
  const out = buildIncrementalChanges([ch(2, 3, 2, 5, "xy")]);
  assert.deepEqual(out, [{ range: { start: { line: 1, character: 2 }, end: { line: 1, character: 4 } }, text: "xy" }]);
});

test("birden çok değişiklik belge sonundan başına sıralanır", () => {
  const out = buildIncrementalChanges([ch(1, 1, 1, 1, "a"), ch(3, 1, 3, 1, "c"), ch(2, 1, 2, 1, "b")]);
  assert.deepEqual(out.map((c) => c.text), ["c", "b", "a"]);
});

test("CRLF içeren metin olduğu gibi taşınır, konumlar satır/sütundur", () => {
  const out = buildIncrementalChanges([ch(1, 5, 1, 5, "x\r\ny")]);
  assert.equal(out[0].text, "x\r\ny");
  assert.deepEqual(out[0].range.start, { line: 0, character: 4 });
});

test("DocVersions monoton artar ve kapanınca sıfırlanır", () => {
  const v = new DocVersions();
  assert.equal(v.open("u"), 1);
  assert.equal(v.bump("u"), 2);
  assert.equal(v.bump("u"), 3);
  v.close("u");
  assert.equal(v.open("u"), 1);
});
