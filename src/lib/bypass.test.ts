// Çalıştırma: node --test src/lib/bypass.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { bypassCommand } from "./bypass.ts";

test("bilinen ajanlara bypass bayrağı eklenir", () => {
  assert.equal(bypassCommand("claude"), "claude --dangerously-skip-permissions");
  assert.equal(bypassCommand("agy"), "agy --dangerously-skip-permissions");
  assert.equal(bypassCommand("codex"), "codex --dangerously-bypass-approvals-and-sandbox");
});

test("bayrak ajan adının hemen arkasına girer", () => {
  assert.equal(bypassCommand("  claude --model x "), "claude --dangerously-skip-permissions --model x");
  assert.equal(bypassCommand("claude && echo ok"), "claude --dangerously-skip-permissions && echo ok");
});

test("var olan bayrak tekrar eklenmez", () => {
  assert.equal(bypassCommand("claude --dangerously-skip-permissions"), "claude --dangerously-skip-permissions");
});

test("tanınmayan komutta null döner", () => {
  for (const v of [undefined, "", "htop", "claudex", "cd x && claude", "toString"]) assert.equal(bypassCommand(v), null);
});
