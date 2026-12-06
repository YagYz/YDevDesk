import type { FsEntry } from "../../types.ts";

/** Dosya/klasör adı doğrulaması (Rust `is_valid_name` ile aynı kurallar). */
export function validateName(name: string): "ok" | "empty" | "invalid" {
  const n = name.trim();
  if (!n) return "empty";
  if (n === "." || n === ".." || /[/\\\0]/.test(n)) return "invalid";
  return "ok";
}

/** Kök için `""`, ayraç her zaman `/`. */
export function joinRel(dir: string, name: string): string {
  return dir ? `${dir}/${name}` : name;
}

export function parentRel(rel: string): string {
  const i = rel.lastIndexOf("/");
  return i < 0 ? "" : rel.slice(0, i);
}

/** Klasörler önce, sonra ada göre (büyük/küçük harf duyarsız). */
export function sortEntries(entries: FsEntry[]): FsEntry[] {
  return [...entries].sort((a, b) => {
    if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });
}

/** Son klasörler: başa ekler, tekilleştirir, `max` ile keser. */
export function pushRecent(list: string[], p: string, max = 10): string[] {
  return [p, ...list.filter((x) => x !== p)].slice(0, max);
}

/**
 * `rel`, `from`'un kendisi veya altındaysa `to` altındaki yeni yolu döner; değilse null.
 * Açık sekmelerin yeniden adlandırmada izlenmesi için.
 */
export function remapPath(rel: string, from: string, to: string): string | null {
  if (rel === from) return to;
  if (rel.startsWith(`${from}/`)) return to + rel.slice(from.length);
  return null;
}

/** İki dizin listesi aynı mı (ad, tür, boyut)? Sessiz yenilemede gereksiz yeniden çizimi önler. */
export function sameEntries(a: FsEntry[] | undefined, b: FsEntry[]): boolean {
  if (!a || a.length !== b.length) return false;
  return a.every((e, i) => e.name === b[i].name && e.is_dir === b[i].is_dir && e.size === b[i].size);
}
