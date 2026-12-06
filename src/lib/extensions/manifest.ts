/**
 * Eklenti `contributes` ayrıştırıcısı. Eklentiler yalnızca veridir; `languageServer`, `commands`,
 * `menus`, `keybindings` alanları okunur ama yok sayılır. Hiçbir girdi throw etmez.
 */
export type LangContribution = {
  id: string;
  aliases?: string[];
  extensions?: string[];
  filenames?: string[];
  configuration?: string;
};
export type GrammarContribution = { language: string; scopeName: string; path: string };
export type SnippetContribution = { language: string; path: string };
export type ThemeContribution = { label: string; uiTheme: string; path: string };

export type Contributes = {
  languages: LangContribution[];
  grammars: GrammarContribution[];
  snippets: SnippetContribution[];
  themes: ThemeContribution[];
};

/** Eklenti klasörü içinde kalan göreli yol: mutlak, `..`, ters bölü ve sürücü harfi yok. */
export function isSafeRelPath(p: string): boolean {
  if (typeof p !== "string" || !p) return false;
  if (p.startsWith("/") || p.includes("\\") || /^[A-Za-z]:/.test(p) || p.includes("\0")) return false;
  return !p.split("/").some((seg) => seg === "..");
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function strArray(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  return v.filter((x): x is string => typeof x === "string" && x.length > 0);
}

function listOf(raw: Record<string, unknown>, field: string, errors: string[]): unknown[] {
  const v = raw[field];
  if (v === undefined) return [];
  if (!Array.isArray(v)) {
    errors.push(`${field}: dizi bekleniyordu`);
    return [];
  }
  return v;
}

export function parseContributes(raw: unknown): { value: Contributes; errors: string[] } {
  const errors: string[] = [];
  const value: Contributes = { languages: [], grammars: [], snippets: [], themes: [] };
  if (!isObj(raw)) return { value, errors };

  listOf(raw, "languages", errors).forEach((it, i) => {
    if (!isObj(it) || typeof it.id !== "string" || !it.id) {
      errors.push(`languages[${i}]: geçerli "id" gerekli`);
      return;
    }
    const lang: LangContribution = { id: it.id };
    const aliases = strArray(it.aliases);
    const extensions = strArray(it.extensions);
    const filenames = strArray(it.filenames);
    if (aliases) lang.aliases = aliases;
    if (extensions) lang.extensions = extensions;
    if (filenames) lang.filenames = filenames;
    if (typeof it.configuration === "string") {
      if (isSafeRelPath(it.configuration)) lang.configuration = it.configuration;
      else errors.push(`languages[${i}].configuration: güvenli olmayan yol`);
    }
    value.languages.push(lang);
  });

  listOf(raw, "grammars", errors).forEach((it, i) => {
    if (!isObj(it) || typeof it.language !== "string" || typeof it.scopeName !== "string" || typeof it.path !== "string") {
      errors.push(`grammars[${i}]: "language", "scopeName", "path" gerekli`);
      return;
    }
    if (!isSafeRelPath(it.path)) {
      errors.push(`grammars[${i}].path: güvenli olmayan yol`);
      return;
    }
    value.grammars.push({ language: it.language, scopeName: it.scopeName, path: it.path });
  });

  listOf(raw, "snippets", errors).forEach((it, i) => {
    if (!isObj(it) || typeof it.language !== "string" || typeof it.path !== "string") {
      errors.push(`snippets[${i}]: "language" ve "path" gerekli`);
      return;
    }
    if (!isSafeRelPath(it.path)) {
      errors.push(`snippets[${i}].path: güvenli olmayan yol`);
      return;
    }
    value.snippets.push({ language: it.language, path: it.path });
  });

  listOf(raw, "themes", errors).forEach((it, i) => {
    if (!isObj(it) || typeof it.label !== "string" || typeof it.path !== "string") {
      errors.push(`themes[${i}]: "label" ve "path" gerekli`);
      return;
    }
    if (!isSafeRelPath(it.path)) {
      errors.push(`themes[${i}].path: güvenli olmayan yol`);
      return;
    }
    value.themes.push({ label: it.label, uiTheme: typeof it.uiTheme === "string" ? it.uiTheme : "vs-dark", path: it.path });
  });

  return { value, errors };
}
