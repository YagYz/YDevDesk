/** LSP ↔ Monaco dönüşümleri (saf; Monaco'ya bağımlı değildir, node'da test edilir). */

// Monaco sütunu 1 tabanlı UTF-16 birimidir; LSP karakteri 0 tabanlı UTF-16 birimidir (positionEncoding "utf-16").
export function toLspPosition(line1: number, col1: number): { line: number; character: number } {
  return { line: line1 - 1, character: col1 - 1 };
}

export function fromLspPosition(p: { line: number; character: number }): { line1: number; col1: number } {
  return { line1: p.line + 1, col1: p.character + 1 };
}

const KINDS = [
  "Text", "Method", "Function", "Constructor", "Field", "Variable", "Class", "Interface", "Module", "Property",
  "Unit", "Value", "Enum", "Keyword", "Snippet", "Color", "File", "Reference", "Folder", "EnumMember",
  "Constant", "Struct", "Event", "Operator", "TypeParameter",
];

/** LSP `CompletionItemKind` (1–25) → Monaco `CompletionItemKind` adı. */
export function completionKindFromLsp(kind: number | undefined): string {
  return (kind !== undefined && KINDS[kind - 1]) || "Text";
}

/** `MarkupContent | MarkedString | MarkedString[]` → Monaco markdown metni. */
export function markupToString(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v.map(markupToString).filter(Boolean).join("\n\n");
  const o = v as { kind?: string; language?: string; value?: string };
  if (typeof o.value !== "string") return "";
  if (o.language) return `\`\`\`${o.language}\n${o.value}\n\`\`\``;
  return o.value;
}

export function severityToMarker(sev: number | undefined): "error" | "warning" | "info" | "hint" {
  return sev === 2 ? "warning" : sev === 3 ? "info" : sev === 4 ? "hint" : "error";
}

/** `file:///a%20b/c` → `/a b/c`; Windows `file:///C:/x/y` → `C:\x\y` (sürücü harfi `c%3A` olabilir). */
export function uriToPath(uri: string): string {
  let p = uri.replace(/^file:\/\//i, "");
  try {
    p = decodeURIComponent(p);
  } catch {
    /* geçersiz kodlama: olduğu gibi bırak */
  }
  if (/^\/[A-Za-z]:/.test(p)) return p.slice(1).replace(/\//g, "\\");
  return p;
}

/** `/a b/ç.c` → `file:///a%20b/%C3%A7.c`; Windows `C:\x\y` → `file:///C:/x/y`. */
export function pathToUri(path: string): string {
  const norm = path.replace(/\\/g, "/");
  const drive = /^[A-Za-z]:/.exec(norm);
  const rest = drive ? norm.slice(2) : norm;
  const encoded = rest.split("/").map(encodeURIComponent).join("/");
  return drive ? `file:///${drive[0]}${encoded}` : `file://${encoded.startsWith("/") ? "" : "/"}${encoded}`;
}
