// Çalıştırma: node --test src/modules/extensions/libraryModel.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { compareVersions, conflictingPythonLike, conflictsFor, libraryState, readServers } from "./libraryModel.ts";
import type { LibraryEntry } from "../../lib/lsp/types.ts";
import type { ExtensionInfo } from "../../types.ts";

const entry = (over: Partial<LibraryEntry> = {}): LibraryEntry => ({
  id: "ydev-python", name: "Python", description: "", author: "a", version: "1.0.0",
  url: "x.json", sha256: "0", languages: ["python"], requires: ["Node.js"], ...over,
});
const ext = (id: string, version: string, languageServer?: unknown): ExtensionInfo => ({
  id, name: id, version, description: "", author: "", contributes: languageServer === undefined ? {} : { languageServer },
});
const py = ext("ydev-python", "1.0.0", [{ id: "pyright", languages: ["python"], command: "pyright-langserver" }]);
const pyFast = ext("ydev-python-fast", "1.0.0", { id: "ty", languages: ["python"], command: "ty" });
const cpp = ext("ydev-cpp", "1.0.0", [{ id: "clangd", languages: ["c", "cpp"], command: "clangd" }]);
const themeOnly = ext("theme-x", "1.0.0");

test("compareVersions sayısal karşılaştırır", () => {
  assert.equal(compareVersions("1.10.0", "1.2.0"), 1);
  assert.equal(compareVersions("1.2.0", "1.10.0"), -1);
  assert.equal(compareVersions("1.2", "1.2.0"), 0);
  assert.equal(compareVersions("v2.0.0", "1.9.9"), 1);
});

test("libraryState dört durumu ayırır", () => {
  assert.equal(libraryState(entry(), [], "1.6.0"), "install");
  assert.equal(libraryState(entry({ version: "1.1.0" }), [py], "1.6.0"), "update");
  assert.equal(libraryState(entry(), [py], "1.6.0"), "installed");
  assert.equal(libraryState(entry({ min_app_version: "2.0.0" }), [], "1.6.0"), "needs-newer-app");
  assert.equal(libraryState(entry({ min_app_version: "2.0.0", version: "1.1.0" }), [py], "1.6.0"), "needs-newer-app");
  assert.equal(libraryState(entry({ min_app_version: "2.0.0" }), [py], "1.6.0"), "installed");
});

test("conflictingPythonLike aynı dili paylaşan etkin sunucu eklentilerini döner", () => {
  const all = [py, pyFast, cpp, themeOnly];
  const fastEntry = entry({ id: "ydev-python-fast", languages: ["python"], requires: [] });
  assert.deepEqual(conflictingPythonLike(["ydev-python", "ydev-cpp"], fastEntry, all), ["ydev-python"]);
  assert.deepEqual(conflictingPythonLike(["ydev-python-fast"], entry(), all), ["ydev-python-fast"]);
  assert.deepEqual(conflictingPythonLike(["ydev-python", "ydev-python-fast"], entry({ id: "ydev-cpp", languages: ["c", "cpp"] }), all), []);
  assert.deepEqual(conflictingPythonLike(["ydev-python"], entry(), all), []);
  assert.deepEqual(conflictingPythonLike(["theme-x"], entry(), all), []);
});

test("conflictsFor kurulu eklentinin kendi dillerinden çakışmayı bulur", () => {
  assert.deepEqual(conflictsFor(["ydev-python"], "ydev-python-fast", ["python"], [py, pyFast]), ["ydev-python"]);
});

test("readServers tek nesne ve diziyi okur, bozuk girdiyi atlar", () => {
  assert.equal(readServers(py).length, 1);
  assert.equal(readServers(pyFast)[0].id, "ty");
  assert.deepEqual(readServers(themeOnly), []);
  assert.deepEqual(readServers(ext("z", "1", [null, 3, { id: "a" }, { id: "b", languages: ["c"] }])).map((s) => s.id), ["b"]);
});
