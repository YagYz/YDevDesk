// Çalıştırma: node --test src/lib/editor/editorTokens.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { getEditorTokenKey, overrideTokenColors, sanitizeTokens, setEditorTokenOverrides, subscribeEditorTokens } from "./editorTokens.ts";

test("sanitize: yalnızca geçerli renkler", () => {
  assert.deepEqual(sanitizeTokens({ string: "#ff0000", comment: "red", x: 5, "bad;key": "#fff" }), { string: "#ff0000" });
  assert.deepEqual(sanitizeTokens(null), {});
});

test("dostça anahtar kapsamlara açılır, ham kapsam aynen kalır", () => {
  const r = overrideTokenColors({ string: "#f00", "entity.name.tag.css": "#0f0" });
  assert.ok(r[0].scope.includes("string"));
  assert.deepEqual(r[1].scope, ["entity.name.tag.css"]);
});

test("değişince abonelere haber, aynıysa vermez", () => {
  let n = 0;
  const off = subscribeEditorTokens(() => n++);
  setEditorTokenOverrides({ string: "#ff0000" });
  setEditorTokenOverrides({ string: "#FF0000" });
  assert.equal(n, 1);
  assert.notEqual(getEditorTokenKey(), "");
  setEditorTokenOverrides(null);
  assert.equal(n, 2);
  assert.equal(getEditorTokenKey(), "");
  off();
});
