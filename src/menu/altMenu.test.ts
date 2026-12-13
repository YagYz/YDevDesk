// Çalıştırma: node --test src/menu/altMenu.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { altMenuAllowed } from "./altMenu.ts";

const el = (insideTerminal: boolean) => ({
  closest: (sel: string) => (sel === ".xterm" && insideTerminal ? {} : null),
});

test("terminal odaktayken Alt menüyü açmaz (kelime atlama kabuğa gider)", () => {
  assert.equal(altMenuAllowed(el(true)), false);
});

test("terminal dışında Alt menüsü çalışır", () => {
  assert.equal(altMenuAllowed(el(false)), true);
});

test("hedef yoksa veya closest desteklenmiyorsa Alt menüsü çalışır", () => {
  assert.equal(altMenuAllowed(null), true);
  assert.equal(altMenuAllowed({}), true);
});
