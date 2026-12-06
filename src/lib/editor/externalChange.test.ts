import test from "node:test";
import assert from "node:assert/strict";
import { decideExternalChange } from "./externalChange.ts";

test("diskte yoksa deleted", () => {
  assert.equal(decideExternalChange({ dirty: false, knownMtime: 1, diskMtime: null }), "deleted");
  assert.equal(decideExternalChange({ dirty: true, knownMtime: 1, diskMtime: null }), "deleted");
});

test("aynı mtime: none (kirli olsa da)", () => {
  assert.equal(decideExternalChange({ dirty: false, knownMtime: 5, diskMtime: 5 }), "none");
  assert.equal(decideExternalChange({ dirty: true, knownMtime: 5, diskMtime: 5 }), "none");
});

test("farklı mtime: temizse reload, kirliyse conflict", () => {
  assert.equal(decideExternalChange({ dirty: false, knownMtime: 5, diskMtime: 9 }), "reload");
  assert.equal(decideExternalChange({ dirty: true, knownMtime: 5, diskMtime: 9 }), "conflict");
});
