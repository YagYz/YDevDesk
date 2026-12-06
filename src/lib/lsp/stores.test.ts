// Çalıştırma: node --test src/lib/lsp/stores.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { installCommandFor, serverKey, trustKey } from "./types.ts";
import {
  addPendingTrust,
  appendLog,
  clearDiagnostics,
  clearLog,
  diagnosticCounts,
  getDiagnostics,
  getLspLog,
  getPendingTrust,
  removePendingTrust,
  setDiagnostics,
} from "./stores.ts";

const diag = (severity: 1 | 2 | 3 | 4, line = 1) => ({ line, column: 1, endLine: line, endColumn: 2, severity, message: "m" });

test("günlük halka tamponu 2000 girdide en eskiyi atar", () => {
  clearLog();
  for (let i = 0; i < 2001; i++) appendLog({ key: "k", level: "info", text: String(i) });
  const log = getLspLog();
  assert.equal(log.length, 2000);
  assert.equal(log[0].text, "1");
  assert.equal(log[1999].text, "2000");
});

test("setDiagnostics aynı key+file için değiştirir, boş listede siler", () => {
  clearDiagnostics("k");
  setDiagnostics("k", "/p/a.c", [diag(1), diag(2)]);
  setDiagnostics("k", "/p/b.c", [diag(1)]);
  assert.equal(getDiagnostics().length, 3);
  setDiagnostics("k", "/p/a.c", [diag(2)]);
  assert.equal(getDiagnostics().length, 2);
  setDiagnostics("k", "/p/a.c", []);
  assert.equal(getDiagnostics().length, 1);
  clearDiagnostics("k");
  assert.equal(getDiagnostics().length, 0);
});

test("diagnosticCounts yalnızca hata ve uyarıyı sayar", () => {
  clearDiagnostics("k");
  setDiagnostics("k", "/p/a.c", [diag(1), diag(1, 2), diag(2, 3), diag(3, 4), diag(4, 5)]);
  assert.deepEqual(diagnosticCounts(getDiagnostics()), { errors: 2, warnings: 1 });
  clearDiagnostics("k");
});

test("addPendingTrust aynı id'yi iki kez eklemez", () => {
  const p = { id: "a|s|c|", extId: "a", extName: "A", author: "x", serverId: "s", command: "c", args: [], root: "/p" };
  addPendingTrust(p);
  addPendingTrust(p);
  assert.equal(getPendingTrust().length, 1);
  removePendingTrust("a|s|c|");
  assert.equal(getPendingTrust().length, 0);
});

test("anahtar yardımcıları", () => {
  assert.equal(trustKey("a", "s", "cmd", ["x", "y"]), "a|s|cmd|x y");
  assert.equal(serverKey("a", "s", "/p"), "a/s@/p");
  assert.equal(installCommandFor({ macos: "m" }, "linux"), null);
  assert.equal(installCommandFor({ macos: "m" }, "macos"), "m");
  assert.equal(installCommandFor(undefined, "macos"), null);
});
