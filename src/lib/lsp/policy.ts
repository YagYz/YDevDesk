import type { ServerDef } from "./types.ts";

export type ServerCandidate = { extId: string; enabled: boolean; def: ServerDef };

const WINDOW_MS = 60_000;
const MAX_CRASHES = 3;

/** `history`: çökme zamanları (ms). Son 60 sn içinde 3 çökme → durdur; yoksa yeniden başlat. */
export function crashPolicy(history: number[], now: number): "restart" | "stop" {
  const recent = history.filter((t) => now - t <= WINDOW_MS);
  return recent.length >= MAX_CRASHES ? "stop" : "restart";
}

/** Etkin eklentiler arasından dili karşılayan ilk sunucu tanımı. */
export function pickServerForFile(list: ServerCandidate[], language: string): ServerCandidate | null {
  return list.find((c) => c.enabled && c.def.languages.includes(language)) ?? null;
}

/**
 * Dosyadan açılan klasöre doğru yukarı çıkarak `markers`'tan birini içeren ilk klasörü bulur.
 * Yollar açılan klasöre göredir; `""` açılan klasörün kendisidir. Bulunamazsa `""`.
 */
export async function findRootRel(relFile: string, markers: string[], exists: (relPath: string) => Promise<boolean>): Promise<string> {
  const parts = relFile.split("/").slice(0, -1);
  for (let n = parts.length; n >= 0; n--) {
    const dir = parts.slice(0, n).join("/");
    for (const m of markers) {
      if (await exists(dir ? `${dir}/${m}` : m)) return dir;
    }
  }
  return "";
}
