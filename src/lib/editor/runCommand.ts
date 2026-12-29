/**
 * Editördeki dosyayı terminalde çalıştıracak kabuk komutunu üretir (uzantıya ve kabuğa göre).
 *
 * Kabuk türleri ve neden ayrı:
 *  - posix: bash/zsh; `&&` ve tek tırnak.
 *  - powershell: Windows PowerShell 5.1 / pwsh. `&&` YOK ("not a valid statement separator"), zincir `; if ($?) { }`.
 *    Tek tırnak kullanılır (çift tırnakta `$` ve `` ` `` yorumlanır). `npx`/`npm` .ps1 olduğundan
 *    ExecutionPolicy'ye takılır, `.cmd` kabuğu kullanılır.
 *  - cmd: `cd /d`, çift tırnak ve `&&`.
 */

export type ShellKind = "posix" | "powershell" | "cmd";

export function shellKindFromName(name: string, windows: boolean): ShellKind {
  const n = name.toLowerCase().replace(/\.exe$/, "");
  if (n === "pwsh" || n === "powershell") return "powershell";
  if (n === "cmd") return "cmd";
  return windows ? "powershell" : "posix";
}

const q = (s: string, k: ShellKind): string => {
  if (k === "cmd") return `"${s.replace(/"/g, "")}"`;
  if (k === "powershell") return `'${s.replace(/'/g, "''")}'`;
  return `'${s.replace(/'/g, `'\\''`)}'`;
};

/** Komutları sırayla, öncekiler başarılıysa çalıştırır. */
function seq(k: ShellKind, ...cmds: string[]): string {
  if (k === "powershell") {
    return cmds.reduceRight((acc, c) => (acc ? `${c}; if ($?) { ${acc} }` : c), "");
  }
  return cmds.join(" && ");
}

type Runner = (f: string, k: ShellKind) => string;
const win = (k: ShellKind) => k !== "posix";
const outExe = (k: ShellKind) => (win(k) ? "ydd-run.exe" : "/tmp/ydd-run");
const runExe = (k: ShellKind) => (k === "powershell" ? ".\\ydd-run.exe" : win(k) ? "ydd-run.exe" : "/tmp/ydd-run");

const RUNNERS: Record<string, Runner> = {
  py: (f, k) =>
    k === "powershell"
      ? // `py` başlatıcısı varsa onu kullan (Microsoft Store `python` kısayolu yerine), yoksa `python`
        `if (Get-Command py -ErrorAction SilentlyContinue) { py ${f} } else { python ${f} }`
      : k === "cmd"
        ? `python ${f}`
        : `python3 ${f}`,
  js: (f) => `node ${f}`,
  mjs: (f) => `node ${f}`,
  cjs: (f) => `node ${f}`,
  ts: (f, k) => (win(k) ? `npx.cmd tsx ${f}` : `npx tsx ${f}`),
  sh: (f) => `bash ${f}`,
  bash: (f) => `bash ${f}`,
  zsh: (f) => `zsh ${f}`,
  ps1: (f, k) => (win(k) ? `powershell -NoProfile -ExecutionPolicy Bypass -File ${f}` : `pwsh -File ${f}`),
  bat: (f, k) => (k === "powershell" ? `& ${f}` : f),
  cmd: (f, k) => (k === "powershell" ? `& ${f}` : f),
  rb: (f) => `ruby ${f}`,
  php: (f) => `php ${f}`,
  pl: (f) => `perl ${f}`,
  lua: (f) => `lua ${f}`,
  go: (f) => `go run ${f}`,
  java: (f) => `java ${f}`,
  kt: (f, k) => seq(k, `kotlinc ${f} -include-runtime -d ydd-run.jar`, "java -jar ydd-run.jar"),
  swift: (f) => `swift ${f}`,
  dart: (f) => `dart run ${f}`,
  r: (f) => `Rscript ${f}`,
  c: (f, k) => seq(k, `gcc ${f} -o ${outExe(k)}`, runExe(k)),
  cpp: (f, k) => seq(k, `g++ ${f} -o ${outExe(k)}`, runExe(k)),
  rs: (f, k) => seq(k, `rustc ${f} -o ${outExe(k)}`, runExe(k)),
};

function extOf(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name;
  const i = base.lastIndexOf(".");
  return i < 0 ? "" : base.slice(i + 1).toLowerCase();
}

/** Çalıştır tuşu bu dosyalarda komut yerine önizleme açar. */
export function isMarkdown(fileName: string): boolean {
  return ["md", "markdown", "mdown", "mkd"].includes(extOf(fileName));
}

export function canRun(fileName: string): boolean {
  return !!RUNNERS[extOf(fileName)];
}

/** Dosya için çalıştırma komutu; desteklenmeyen uzantıda null. `root` = çalışma klasörü, `rel` = dosya (root'a göreli). */
export function buildRunCommand(root: string, rel: string, shell: ShellKind = "posix"): string | null {
  const runner = RUNNERS[extOf(rel)];
  if (!runner) return null;
  const file = rel.replace(/\//g, shell === "posix" ? "/" : "\\");
  const cd =
    shell === "powershell" ? `Set-Location -LiteralPath ${q(root, shell)}` : shell === "cmd" ? `cd /d ${q(root, shell)}` : `cd ${q(root, shell)}`;
  return seq(shell, cd, runner(q(file, shell), shell));
}
