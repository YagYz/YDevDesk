// Çalıştırma: node --test src/lib/lsp/convert.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  completionKindFromLsp,
  fromLspPosition,
  markupToString,
  pathToUri,
  severityToMarker,
  toLspPosition,
  uriToPath,
} from "./convert.ts";

test("pathToUri ve uriToPath boşluk ve Türkçe karakterlerde gidiş-dönüş", () => {
  const uri = pathToUri("/a b/ç.c");
  assert.equal(uri, "file:///a%20b/%C3%A7.c");
  assert.equal(uriToPath(uri), "/a b/ç.c");
});

test("Windows sürücü harfi", () => {
  assert.equal(pathToUri("C:\\x\\y.c"), "file:///C:/x/y.c");
  assert.equal(uriToPath("file:///C:/x/y.c"), "C:\\x\\y.c");
  assert.equal(uriToPath("file:///c%3A/x/y.c"), "c:\\x\\y.c");
});

test("konum dönüşümü UTF-16 birimidir (emoji iki birim)", () => {
  // "a😀b": b, Monaco sütunu 4 (1 + a + 2 birim), LSP karakteri 3
  assert.deepEqual(toLspPosition(2, 4), { line: 1, character: 3 });
  assert.deepEqual(fromLspPosition({ line: 1, character: 3 }), { line1: 2, col1: 4 });
  assert.equal("a😀b".length, 4);
});

test("sekmeli satırda sütun karakter sayısıdır (sekme genişliği değil)", () => {
  assert.deepEqual(toLspPosition(1, 3), { line: 0, character: 2 });
});

test("tamamlama türleri", () => {
  assert.equal(completionKindFromLsp(3), "Function");
  assert.equal(completionKindFromLsp(7), "Class");
  assert.equal(completionKindFromLsp(15), "Snippet");
  assert.equal(completionKindFromLsp(undefined), "Text");
  assert.equal(completionKindFromLsp(999), "Text");
});

test("markup dönüşümü", () => {
  assert.equal(markupToString({ kind: "markdown", value: "x" }), "x");
  assert.equal(markupToString("düz"), "düz");
  assert.equal(markupToString([{ language: "c", value: "int a;" }, "açıklama"]), "```c\nint a;\n```\n\naçıklama");
  assert.equal(markupToString(null), "");
});

test("önem düzeyi", () => {
  assert.equal(severityToMarker(1), "error");
  assert.equal(severityToMarker(2), "warning");
  assert.equal(severityToMarker(3), "info");
  assert.equal(severityToMarker(4), "hint");
  assert.equal(severityToMarker(undefined), "error");
});
