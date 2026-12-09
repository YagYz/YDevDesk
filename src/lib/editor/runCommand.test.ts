// Çalıştırma: node --test src/lib/editor/runCommand.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildRunCommand, canRun, shellQuote } from "./runCommand.ts";

test("posix komutlar", () => {
  assert.equal(buildRunCommand("/home/u/p", "a.py"), "cd '/home/u/p' && python3 'a.py'");
  assert.equal(buildRunCommand("/p", "src/x.go"), "cd '/p' && go run 'src/x.go'");
  assert.equal(buildRunCommand("/p", "m.c"), "cd '/p' && gcc 'm.c' -o /tmp/ydd-run && /tmp/ydd-run");
});

test("windows", () => {
  assert.equal(buildRunCommand("C:\\p", "a.py", true), 'cd "C:\\p"; python "a.py"');
});

test("windows: PowerShell 5.1 && bilmez, zincir ; + $? ile kurulur", () => {
  const c = buildRunCommand("C:\\p", "m.c", true)!;
  assert.ok(!c.includes("&&"));
  assert.equal(c, 'cd "C:\\p"; gcc "m.c" -o ydd-run.exe; if ($?) { .\\ydd-run.exe }');
  for (const f of ["a.cpp", "a.rs", "a.kt", "a.py", "a.go"]) assert.ok(!buildRunCommand("C:\\p", f, true)!.includes("&&"), f);
});

test("tırnak kaçışı ve bilinmeyen uzantı", () => {
  assert.equal(shellQuote("it's", false), `'it'\\''s'`);
  assert.equal(buildRunCommand("/p", "a.txt"), null);
  assert.equal(canRun("X.PY"), true);
  assert.equal(canRun("Makefile"), false);
});
