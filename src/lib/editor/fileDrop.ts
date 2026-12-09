/** Dışarıdan sürüklenen dosya/klasör yollarını `DataTransfer`'den çıkarır ve kök + göreli yola ayırır. */

/** `file:///home/a%20b/x.txt` → `/home/a b/x.txt`; Windows: `file:///C:/x` → `C:/x`. Dosya URI'si değilse null. */
export function fileUriToPath(uri: string): string | null {
  const m = /^file:\/\/([^/]*)(\/.*)$/i.exec(uri.trim());
  if (!m) return null;
  let p: string;
  try {
    p = decodeURIComponent(m[2]);
  } catch {
    return null;
  }
  if (/^\/[A-Za-z]:\//.test(p)) p = p.slice(1);
  return p;
}

/** `text/uri-list` (satır başına URI, `#` yorum) ya da düz metin içindeki dosya yolları. */
export function pathsFromUriList(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const l = line.trim();
    if (!l || l.startsWith("#")) continue;
    const p = fileUriToPath(l);
    if (p) out.push(p);
  }
  return out;
}

/** Yolu `{ root: üst klasör, rel: dosya adı }` olarak böler (ayraç `/` veya `\`). */
export function splitPath(path: string): { root: string; rel: string } | null {
  const trimmed = path.replace(/[\\/]+$/, "");
  const i = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  if (i < 0 || i === trimmed.length - 1) return null;
  const root = i === 0 ? "/" : trimmed.slice(0, i);
  return { root, rel: trimmed.slice(i + 1) };
}

export function hasExternalFiles(dt: DataTransfer | null): boolean {
  return !!dt && Array.from(dt.types ?? []).includes("Files");
}

export function droppedPaths(dt: DataTransfer): string[] {
  for (const type of ["text/uri-list", "text/plain"]) {
    const got = pathsFromUriList(dt.getData(type) || "");
    if (got.length) return got;
  }
  return [];
}
