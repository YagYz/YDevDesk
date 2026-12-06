// Çalıştırma: node --test src/lib/lsp/startup.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";

// registry.ts Tauri/Monaco'ya dokunur; saf davranışı ayrı bir kopya olmadan test etmek için yalnızca ayrıştırma kuralını doğrularız.
import { startupFailure } from "./registry.ts";

const inst = (stderr: string[]) => ({ def: { id: "ra", languages: ["rust"], command: "rust-analyzer", args: [], rootMarkers: [], requires: [] }, stderr });

test("rustup vekili: 'Unknown binary' → missing", () => {
  const r = startupFailure(inst(["error: Unknown binary 'rust-analyzer' in official toolchain 'stable'."]), new Error("Dil sunucusu kapandı"));
  assert.equal(r.state, "missing");
  assert.match(r.message, /rust-analyzer/);
});

test("diğer başlatma hataları → error ve stderr iletilir", () => {
  const r = startupFailure(inst(["panic: bad config"]), new Error("Dil sunucusu kapandı"));
  assert.equal(r.state, "error");
  assert.match(r.message, /bad config/);
});

test("stderr yoksa hata mesajı kullanılır", () => {
  assert.equal(startupFailure(inst([]), new Error("zaman aşımı")).message, "zaman aşımı");
});
