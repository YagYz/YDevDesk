// Çalıştırma: node --test src/lib/releaseNotes.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { compareVersions, notesSince, RELEASE_NOTES } from "./releaseNotes.ts";

test("notlar en yeniden eskiye sıralı ve sürümler benzersiz", () => {
  for (let i = 1; i < RELEASE_NOTES.length; i++) {
    assert.equal(compareVersions(RELEASE_NOTES[i - 1].version, RELEASE_NOTES[i].version), 1);
  }
  assert.equal(new Set(RELEASE_NOTES.map((n) => n.version)).size, RELEASE_NOTES.length);
});

test("her notun en az bir maddesi var", () => {
  for (const n of RELEASE_NOTES) assert.ok(n.items.length > 0, n.version);
});

test("notesSince henüz çıkmamış sürümü göstermez", () => {
  const shown = notesSince("1.5.0", "1.5.1");
  assert.deepEqual(shown.map((n) => n.version), ["1.5.1"]);
});
