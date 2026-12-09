/** Editördeki dosyayı terminalde çalıştıracak kabuk komutunu üretir (uzantıya göre). */

type Runner = (f: string, ctx: { win: boolean }) => string;

/**
 * Derle-sonra-çalıştır zinciri. Windows PowerShell 5.1 `&&` bilmez ("not a valid statement separator"),
 * bu yüzden Windows'ta `;` + `$?` kontrolü kullanılır (PowerShell 5.1 ve pwsh'ta çalışır).
 */
function compileRun(compile: string, run: string, win: boolean): string {
  return win ? `${compile}; if ($?) { ${run} }` : `${compile} && ${run}`;
}
const exe = (win: boolean) => (win ? ".\\ydd-run.exe" : "/tmp/ydd-run");
const out = (win: boolean) => (win ? "ydd-run.exe" : "/tmp/ydd-run");

const RUNNERS: Record<string, Runner> = {
  py: (f, { win }) => `${win ? "python" : "python3"} ${f}`,
  js: (f) => `node ${f}`,
  mjs: (f) => `node ${f}`,
  cjs: (f) => `node ${f}`,
  ts: (f) => `npx tsx ${f}`,
  sh: (f) => `bash ${f}`,
  bash: (f) => `bash ${f}`,
  zsh: (f) => `zsh ${f}`,
  ps1: (f, { win }) => (win ? `powershell -ExecutionPolicy Bypass -File ${f}` : `pwsh -File ${f}`),
  rb: (f) => `ruby ${f}`,
  php: (f) => `php ${f}`,
  pl: (f) => `perl ${f}`,
  lua: (f) => `lua ${f}`,
  go: (f) => `go run ${f}`,
  java: (f) => `java ${f}`,
  kt: (f, { win }) => compileRun(`kotlinc ${f} -include-runtime -d ydd-run.jar`, "java -jar ydd-run.jar", win),
  swift: (f) => `swift ${f}`,
  dart: (f) => `dart run ${f}`,
  r: (f) => `Rscript ${f}`,
  c: (f, { win }) => compileRun(`gcc ${f} -o ${out(win)}`, exe(win), win),
  cpp: (f, { win }) => compileRun(`g++ ${f} -o ${out(win)}`, exe(win), win),
  rs: (f, { win }) => compileRun(`rustc ${f} -o ${out(win)}`, exe(win), win),
};

export function canRun(fileName: string): boolean {
  return !!RUNNERS[extOf(fileName)];
}

function extOf(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name;
  const i = base.lastIndexOf(".");
  return i < 0 ? "" : base.slice(i + 1).toLowerCase();
}

/** Kabuğa güvenli tek argüman: POSIX'te tek tırnak, Windows'ta çift tırnak. */
export function shellQuote(s: string, win: boolean): string {
  if (win) return `"${s.replace(/"/g, '""')}"`;
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/** Dosya için çalıştırma komutu; desteklenmeyen uzantıda null. `root` = çalışma klasörü, `rel` = dosya (root'a göreli). */
export function buildRunCommand(root: string, rel: string, win = false): string | null {
  const runner = RUNNERS[extOf(rel)];
  if (!runner) return null;
  const cmd = runner(shellQuote(rel, win), { win });
  return `cd ${shellQuote(root, win)}${win ? "; " : " && "}${cmd}`;
}
