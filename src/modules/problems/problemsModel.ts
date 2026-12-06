import type { TKey } from "../../i18n/index.ts";
import type { LogEntry, LspDiagnostic } from "../../lib/lsp/types.ts";

/** Dosya yoluna göre sıralı gruplar; her grubun içi satır, sonra sütuna göre sıralı. */
export function groupByFile(list: LspDiagnostic[]): { file: string; items: LspDiagnostic[] }[] {
  const map = new Map<string, LspDiagnostic[]>();
  for (const d of list) {
    const arr = map.get(d.file);
    if (arr) arr.push(d);
    else map.set(d.file, [d]);
  }
  return [...map.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([file, items]) => ({ file, items: [...items].sort((a, b) => a.line - b.line || a.column - b.column) }));
}

export function severityLabelKey(s: 1 | 2 | 3 | 4): TKey {
  switch (s) {
    case 1:
      return "problems.severity.error";
    case 2:
      return "problems.severity.warning";
    case 3:
      return "problems.severity.info";
    default:
      return "problems.severity.hint";
  }
}

export function filterLog(list: LogEntry[], key: string | null): LogEntry[] {
  return key === null ? list : list.filter((e) => e.key === key);
}

const slashed = (p: string) => p.replace(/\\/g, "/");

/** `file` kök klasörün altındaysa göreli yol (`/` ayraçlı), değilse `null`. */
export function relativeTo(file: string, root: string): string | null {
  const f = slashed(file);
  const r = slashed(root).replace(/\/+$/, "");
  if (!r || !f.startsWith(r + "/")) return null;
  const rel = f.slice(r.length + 1);
  return rel || null;
}

/** Sunucu anahtarı `<eklenti>/<sunucu>@<kök>` biçimindedir; kökü döner (yoksa `null`). */
export function rootFromKey(key: string): string | null {
  const i = key.indexOf("@");
  return i === -1 ? null : key.slice(i + 1);
}
