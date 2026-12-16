/**
 * Temanın editör sözdizimi renk geçersiz kılmaları (`theme.json` → `editor.tokens`). Monaco'dan bağımsız hafif depo.
 * Varsayılan renkler VS Code Dark+/Light+'tır ve her temaya gömülüdür; tema yalnızca değiştirmek istediklerini yazar.
 */

/** Dostça anahtar → TextMate kapsamları. Listede olmayan anahtar doğrudan TextMate kapsamı sayılır (ileri düzey). */
export const TOKEN_SCOPES: Record<string, string[]> = {
  comment: ["comment"],
  string: ["string", "string.tag", "string.value", "meta.embedded.assembly"],
  number: ["constant.numeric"],
  keyword: ["keyword", "storage", "storage.type", "storage.modifier"],
  control: ["keyword.control"],
  operator: ["keyword.operator"],
  function: ["entity.name.function", "support.function"],
  type: ["entity.name.type", "entity.name.class", "support.type", "support.class"],
  variable: ["variable", "meta.definition.variable.name", "support.variable", "entity.name.variable"],
  constant: ["constant.language", "variable.other.constant"],
  property: ["support.type.property-name", "meta.object-literal.key"],
  tag: ["entity.name.tag"],
  attribute: ["entity.other.attribute-name"],
  regexp: ["string.regexp", "constant.regexp"],
  punctuation: ["punctuation"],
};

export type TokenColor = { scope: string[]; settings: { foreground: string } };

const COLOR_RE = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/** Geçersiz renkleri eler; anahtar sırasından bağımsız kararlı bir nesne döner. */
export function sanitizeTokens(input: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!input || typeof input !== "object") return out;
  for (const k of Object.keys(input as object).sort()) {
    const v = (input as Record<string, unknown>)[k];
    if (typeof v === "string" && COLOR_RE.test(v.trim()) && /^[A-Za-z0-9_.\- ]+$/.test(k)) out[k] = v.trim();
  }
  return out;
}

export function overrideTokenColors(tokens: Record<string, string>): TokenColor[] {
  return Object.entries(tokens).map(([k, color]) => ({ scope: TOKEN_SCOPES[k] ?? [k], settings: { foreground: color } }));
}

let current: Record<string, string> = {};
let currentKey = "";
const subs = new Set<() => void>();

function keyOf(t: Record<string, string>): string {
  const s = Object.entries(t).map(([k, v]) => `${k}=${v.toLowerCase()}`).join(";");
  if (!s) return "";
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/** Etkin temanın editör renk geçersiz kılmalarını ayarlar (boş/null = yalnızca varsayılan). Değişince abonelere haber verir. */
export function setEditorTokenOverrides(tokens: unknown): void {
  const next = sanitizeTokens(tokens);
  const key = keyOf(next);
  if (key === currentKey) return;
  current = next;
  currentKey = key;
  subs.forEach((f) => f());
}

/** Arkaplan görseli varken editör zemini saydam çizilir (ton dockview grubunun --surface zemininden gelir). */
let transparent = false;
export function setEditorTransparent(value: boolean): void {
  if (value === transparent) return;
  transparent = value;
  subs.forEach((f) => f());
}
export const getEditorTransparent = () => transparent;

export const getEditorTokenOverrides = () => current;
/** Geçersiz kılma kümesinin + saydamlığın kısa kimliği ("" = yok); tema adına eklenir. */
export const getEditorTokenKey = () => `${currentKey}${transparent ? "x" : ""}`;
export function subscribeEditorTokens(fn: () => void): () => void {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
}
