// Çalıştırma: node --test src/lib/lsp/manifest.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { isValidCommand, parseLanguageServers } from "./manifest.ts";

const ok = { id: "clangd", languages: ["c", "cpp"], command: "clangd", args: ["--background-index"] };

test("geçerli komutlar", () => {
  assert.equal(isValidCommand("clangd"), true);
  assert.equal(isValidCommand("/usr/bin/clangd"), true);
  assert.equal(isValidCommand("pyright-langserver"), true);
  assert.equal(isValidCommand("C:\\tools\\clangd.exe"), true);
});

test("kabuk metakarakterleri, boşluk ve .. reddedilir", () => {
  for (const bad of ["", "a;b", "a b", "$(x)", "`x`", "a|b", "a&b", "a>b", "a<b", 'a"b', "a'b", "a\nb", "../x", "/a/../b"]) {
    assert.equal(isValidCommand(bad), false, JSON.stringify(bad));
  }
});

test("hatalı sunucu atlanır, geçerli korunur ve hata listelenir", () => {
  const r = parseLanguageServers([ok, { ...ok, id: "evil", command: "a;b" }]);
  assert.deepEqual(r.servers.map((s) => s.id), ["clangd"]);
  assert.equal(r.errors.length, 1);
});

test("languages boş olamaz", () => {
  const r = parseLanguageServers({ ...ok, languages: [] });
  assert.equal(r.servers.length, 0);
  assert.equal(r.errors.length, 1);
});

test("tek nesne ve dizi aynı sonucu verir; varsayılanlar doldurulur", () => {
  const a = parseLanguageServers(ok).servers[0];
  const b = parseLanguageServers([ok]).servers[0];
  assert.deepEqual(a, b);
  assert.deepEqual(a.rootMarkers, [".git"]);
  assert.deepEqual(a.requires, []);
});

test("requires ve install doğrulanır", () => {
  const r = parseLanguageServers({
    ...ok,
    requires: [{ name: "Node.js", binary: "node", install: { macos: "brew install node" } }, { name: "Kötü", binary: "a;b" }],
    install: { linux: "sudo apt install clangd" },
  });
  assert.equal(r.servers[0].requires.length, 1);
  assert.equal(r.servers[0].requires[0].binary, "node");
  assert.equal(r.servers[0].install?.linux, "sudo apt install clangd");
  assert.equal(r.errors.length, 1);
});

test("id güvenli olmalı; throw etmez", () => {
  assert.equal(parseLanguageServers({ ...ok, id: "../x" }).servers.length, 0);
  assert.doesNotThrow(() => parseLanguageServers(null));
  assert.doesNotThrow(() => parseLanguageServers("x"));
  assert.deepEqual(parseLanguageServers(undefined), { servers: [], errors: [] });
});
