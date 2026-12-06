// Çalıştırma: node --test src/modules/problems/problemsModel.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { filterLog, groupByFile, relativeTo, rootFromKey, severityLabelKey } from "./problemsModel.ts";
import type { LogEntry, LspDiagnostic } from "../../lib/lsp/types.ts";

const d = (file: string, line: number, severity: 1 | 2 | 3 | 4 = 1): LspDiagnostic => ({
  key: "k", file, line, column: 1, endLine: line, endColumn: 2, severity, message: "m",
});

test("groupByFile dosya yoluna göre gruplar ve sıralar, içeride satıra göre", () => {
  const out = groupByFile([d("/p/b.c", 9), d("/p/a.c", 5), d("/p/b.c", 2), d("/p/a.c", 1)]);
  assert.deepEqual(out.map((g) => g.file), ["/p/a.c", "/p/b.c"]);
  assert.deepEqual(out[0].items.map((i) => i.line), [1, 5]);
  assert.deepEqual(out[1].items.map((i) => i.line), [2, 9]);
});

test("groupByFile boş listede boş döner", () => {
  assert.deepEqual(groupByFile([]), []);
});

test("relativeTo kök içindeki dosyayı göreli yapar, dışındakine null", () => {
  assert.equal(relativeTo("/p/a/b.c", "/p"), "a/b.c");
  assert.equal(relativeTo("/p/a/b.c", "/p/"), "a/b.c");
  assert.equal(relativeTo("/q/a.c", "/p"), null);
  assert.equal(relativeTo("/pp/a.c", "/p"), null);
  assert.equal(relativeTo("/p", "/p"), null);
  assert.equal(relativeTo("C:\\w\\src\\a.c", "C:\\w"), "src/a.c");
});

test("filterLog anahtarsız hepsini, anahtarlı yalnızca o sunucununkini döner", () => {
  const l: LogEntry[] = [
    { ts: 1, key: "a", level: "info", text: "x" },
    { ts: 2, key: "b", level: "warn", text: "y" },
  ];
  assert.equal(filterLog(l, null).length, 2);
  assert.deepEqual(filterLog(l, "b").map((e) => e.text), ["y"]);
});

test("severityLabelKey her önem için ayrı anahtar verir", () => {
  const keys = new Set(([1, 2, 3, 4] as const).map(severityLabelKey));
  assert.equal(keys.size, 4);
});

test("rootFromKey anahtardaki kökü çıkarır", () => {
  assert.equal(rootFromKey("ydev-cpp/clangd@/home/a b/p"), "/home/a b/p");
  assert.equal(rootFromKey("yok"), null);
});
