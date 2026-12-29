// Çalıştırma: node --test src/lib/terminalZoom.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { createWheelStepper, effectiveFont, MAX_FONT, MIN_FONT, stepZoom } from "./terminalZoom.ts";

test("adım farkı değiştirir, sınırda birikmez", () => {
  assert.equal(stepZoom(13, 0, 1), 1);
  assert.equal(stepZoom(13, 2, -1), 1);
  assert.equal(13 + stepZoom(13, 500, 1), MAX_FONT);
  assert.equal(13 + stepZoom(13, -500, -1), MIN_FONT);
});

test("tema yazı boyutu değişince fark korunur, sonuç sınırda kalır", () => {
  assert.equal(effectiveFont(16, 3), 19);
  assert.equal(effectiveFont(28, 40), MAX_FONT);
});

test("fare tekerleği çentiği bir adım, küçük deltalar birikince adım", () => {
  const w = createWheelStepper();
  assert.equal(w(-100, 0), 1);
  assert.equal(w(100, 0), -1);
  assert.equal(w(-3, 1), 1);
  const p = createWheelStepper();
  assert.deepEqual([p(-10, 0), p(-10, 0), p(-10, 0)], [0, 0, 1]);
  assert.deepEqual([p(-20, 0), p(20, 0)], [0, 0]);
});
