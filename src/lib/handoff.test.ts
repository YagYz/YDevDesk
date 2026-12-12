// Çalıştırma: node --test src/lib/handoff.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { focusAllowed, handoffOpenToTerminalOpts, pendingTitle, stripPendingBadge } from "./handoff.ts";

test("devir olayı terminal seçeneklerine çevrilir", () => {
  const o = handoffOpenToTerminalOpts({ sessionId: "term-handoff-ab-1", agent: "claude", cwd: "/mnt/Depo/Projeler/YDevDesk", initCmd: "claude" });
  assert.deepEqual(o, { id: "term-handoff-ab-1", title: "Claude Code · YDevDesk", initCmd: "claude", cwd: "/mnt/Depo/Projeler/YDevDesk", kind: "agent", noFocus: true });
});

test("ajan adları ve Windows yolu", () => {
  assert.equal(handoffOpenToTerminalOpts({ sessionId: "s", agent: "agy", cwd: "C:\\p\\repo\\", initCmd: "agy" }).title, "Antigravity (AGY) · repo");
  assert.equal(handoffOpenToTerminalOpts({ sessionId: "s", agent: "codex", cwd: "/a/b", initCmd: "codex" }).title, "OpenAI Codex · b");
});

test("bekleyen devir rozeti", () => {
  assert.equal(pendingTitle("Claude Code · x", 2), "Claude Code · x · ⏳ 2 devir bekliyor");
  assert.equal(pendingTitle("Claude Code · x", 0), "Claude Code · x");
});

test("rozet üst üste binmez", () => {
  const badged = "Claude Code · x · ⏳ 1 devir bekliyor";
  assert.equal(stripPendingBadge(badged), "Claude Code · x");
  assert.equal(stripPendingBadge("Claude Code · x"), "Claude Code · x");
  assert.equal(pendingTitle(badged, 2), "Claude Code · x · ⏳ 2 devir bekliyor");
});

test("rozetli geri yüklenmiş başlıkta sayı 0 temiz başlık döner", () => {
  assert.equal(pendingTitle("Claude Code · x · ⏳ 3 devir bekliyor", 0), "Claude Code · x");
});

test("devir sekmesi açılışta odak çalmaz, pencereden sonra serbest", () => {
  assert.equal(focusAllowed(undefined, 5000), true);
  assert.equal(focusAllowed(1000, 1500), false);
  assert.equal(focusAllowed(1000, 3500), true);
});
