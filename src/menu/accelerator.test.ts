// Çalıştırma: node --test src/menu/accelerator.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { formatAccel, matchesEvent, parseAccel, toTauriAccel } from "./accelerator.ts";

const ev = (o: Partial<{ key: string; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean }>) => ({
  key: "", ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...o,
});

test("CmdOrCtrl platforma göre ctrl veya meta olur", () => {
  assert.deepEqual(parseAccel("CmdOrCtrl+S", false), { ctrl: true, shift: false, alt: false, meta: false, key: "s" });
  assert.deepEqual(parseAccel("CmdOrCtrl+S", true), { ctrl: false, shift: false, alt: false, meta: true, key: "s" });
});

test("Shift+Delete ayrıştırılır", () => {
  assert.deepEqual(parseAccel("Shift+Delete", false), { ctrl: false, shift: true, alt: false, meta: false, key: "delete" });
});

test("olay eşleşmesi tam olmalı", () => {
  const a = parseAccel("CmdOrCtrl+S", false);
  assert.equal(matchesEvent(a, ev({ key: "s", ctrlKey: true })), true);
  assert.equal(matchesEvent(a, ev({ key: "S", ctrlKey: true })), true);
  assert.equal(matchesEvent(a, ev({ key: "s", ctrlKey: true, shiftKey: true })), false);
  assert.equal(matchesEvent(a, ev({ key: "s" })), false);
  assert.equal(matchesEvent(parseAccel("CmdOrCtrl+,", false), ev({ key: ",", ctrlKey: true })), true);
});

test("görüntü biçimi platforma göre", () => {
  assert.equal(formatAccel("CmdOrCtrl+Shift+S", false), "Ctrl+Shift+S");
  assert.equal(formatAccel("CmdOrCtrl+,", true), "⌘,");
  assert.equal(formatAccel("CmdOrCtrl+Shift+S", true), "⇧⌘S");
  assert.equal(formatAccel("Shift+Delete", false), "Shift+Delete");
});

test("Tauri biçimi aynen korunur", () => {
  assert.equal(toTauriAccel("CmdOrCtrl+Shift+S"), "CmdOrCtrl+Shift+S");
  assert.equal(toTauriAccel("Shift+Delete"), "Shift+Delete");
});
