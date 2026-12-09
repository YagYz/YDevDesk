// Çalıştırma: node --test src/lib/editor/prettierFormat.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { canFormat, formatWithPrettier } from "./prettierFormat.ts";

test("js, css, json biçimlenir", async () => {
  assert.equal(await formatWithPrettier("const a={b:1,c:[1,2]}", "javascript", { tabSize: 4, insertSpaces: true }), "const a = { b: 1, c: [1, 2] };\n");
  assert.equal(await formatWithPrettier("a{color:red}", "css", { tabSize: 2, insertSpaces: true }), "a {\n  color: red;\n}\n");
  assert.equal(await formatWithPrettier('{"a":1}', "json", { tabSize: 2, insertSpaces: true }), '{ "a": 1 }\n');
  assert.equal(await formatWithPrettier("x", "python", { tabSize: 4, insertSpaces: true }), null);
  assert.equal(canFormat("typescript"), true);
});

test("sekme ve söz dizimi hatası", async () => {
  assert.equal(await formatWithPrettier("function f(){return 1}", "typescript", { tabSize: 4, insertSpaces: false }), "function f() {\n\treturn 1;\n}\n");
  await assert.rejects(formatWithPrettier("const = ;", "javascript", { tabSize: 2, insertSpaces: true }));
});
