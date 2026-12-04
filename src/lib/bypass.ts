/** Ajan CLI'larının onaysız (tam yetkili) çalışma bayrakları. */
export const BYPASS_FLAGS = {
  claude: "--dangerously-skip-permissions",
  agy: "--dangerously-skip-permissions",
  codex: "--dangerously-bypass-approvals-and-sandbox",
} as const;

/** Başlangıç komutu bilinen bir ajanla başlıyorsa bypass bayraklı hâlini, değilse null döndürür. */
export function bypassCommand(initCmd?: string): string | null {
  const cmd = typeof initCmd === "string" ? initCmd.trim() : "";
  const bin = cmd.split(/\s+/)[0];
  if (!Object.prototype.hasOwnProperty.call(BYPASS_FLAGS, bin)) return null;
  const flag = BYPASS_FLAGS[bin as keyof typeof BYPASS_FLAGS];
  // Yalnızca ilk komutun argümanları: zincirdeki sonraki komutlar sayılmaz.
  const args = cmd.split(/&&|\|\||;|\|/)[0].trim().split(/\s+/);
  if (args.includes(flag) || (bin === "codex" && args.includes("--yolo"))) return cmd;
  if (bin === "codex" && args.includes("--full-auto")) return null;
  return `${bin} ${flag}${cmd.slice(bin.length)}`;
}
