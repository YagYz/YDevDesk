// Çalıştırma: node --test src/lib/editor/runCommand.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildRunCommand, canRun, isMarkdown, shellKindFromName } from "./runCommand.ts";

test("posix", () => {
  assert.equal(buildRunCommand("/home/u/p", "a.py"), "cd '/home/u/p' && python3 'a.py'");
  assert.equal(buildRunCommand("/p", "src/x.go"), "cd '/p' && go run 'src/x.go'");
  assert.equal(buildRunCommand("/p", "m.c"), "cd '/p' && gcc 'm.c' -o /tmp/ydd-run && /tmp/ydd-run");
  assert.equal(buildRunCommand("/p", "a.ts"), "cd '/p' && npx tsx 'a.ts'");
});

test("powershell: && yok, tek tırnak, .cmd shim, $? zinciri", () => {
  assert.equal(
    buildRunCommand("C:\\Users\\Ali Veli\\p", "m.c", "powershell"),
    "Set-Location -LiteralPath 'C:\\Users\\Ali Veli\\p'; if ($?) { gcc 'm.c' -o ydd-run.exe; if ($?) { .\\ydd-run.exe } }",
  );
  assert.equal(buildRunCommand("C:\\p", "a.ts", "powershell"), "Set-Location -LiteralPath 'C:\\p'; if ($?) { npx.cmd tsx 'a.ts' }");
  assert.match(buildRunCommand("C:\\p", "a.py", "powershell")!, /Get-Command py/);
  assert.equal(buildRunCommand("C:\\p", "sub/a.js", "powershell"), "Set-Location -LiteralPath 'C:\\p'; if ($?) { node 'sub\\a.js' }");
  // tek tırnak kaçışı, $ ve ` güvenli
  assert.equal(buildRunCommand("C:\\o'k$", "a.js", "powershell"), "Set-Location -LiteralPath 'C:\\o''k$'; if ($?) { node 'a.js' }");
});

test("cmd: cd /d, çift tırnak, &&", () => {
  assert.equal(buildRunCommand("D:\\p q", "m.cpp", "cmd"), 'cd /d "D:\\p q" && g++ "m.cpp" -o ydd-run.exe && ydd-run.exe');
  assert.equal(buildRunCommand("D:\\p", "a.py", "cmd"), 'cd /d "D:\\p" && python "a.py"');
});

test("hiçbir Windows komutunda && (powershell) yok", () => {
  for (const f of ["a.c", "a.cpp", "a.rs", "a.kt", "a.py", "a.go", "a.js", "a.ts", "a.java", "a.ps1", "a.bat", "a.rb", "a.php"]) {
    assert.ok(!buildRunCommand("C:\\p", f, "powershell")!.includes("&&"), f);
  }
});

test("powershell: .bat çağrı operatörüyle", () => {
  assert.equal(buildRunCommand("C:\\p", "b.bat", "powershell"), "Set-Location -LiteralPath 'C:\\p'; if ($?) { & 'b.bat' }");
});

test("kabuk türü ve desteklenen uzantı", () => {
  assert.equal(shellKindFromName("pwsh", true), "powershell");
  assert.equal(shellKindFromName("PowerShell.exe", true), "powershell");
  assert.equal(shellKindFromName("cmd", true), "cmd");
  assert.equal(shellKindFromName("zsh", false), "posix");
  assert.equal(canRun("X.PY"), true);
  assert.equal(buildRunCommand("/p", "a.txt"), null);
});

test("Markdown dosyaları komutla değil önizlemeyle açılır", () => {
  assert.equal(isMarkdown("docs/README.MD"), true);
  assert.equal(isMarkdown("a.markdown"), true);
  assert.equal(isMarkdown("md"), false);
  assert.equal(isMarkdown("a.py"), false);
  assert.equal(buildRunCommand("/p", "README.md"), null);
});
