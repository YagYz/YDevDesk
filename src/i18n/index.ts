import trCommon from "./locales/tr/common.json" with { type: "json" };
import trMenu from "./locales/tr/menu.json" with { type: "json" };
import trEditor from "./locales/tr/editor.json" with { type: "json" };
import trExtensions from "./locales/tr/extensions.json" with { type: "json" };
import trLsp from "./locales/tr/lsp.json" with { type: "json" };
import trKeys from "./locales/tr/keys.json" with { type: "json" };
import trMain from "./locales/tr/main.json" with { type: "json" };
import enCommon from "./locales/en/common.json" with { type: "json" };
import enMenu from "./locales/en/menu.json" with { type: "json" };
import enEditor from "./locales/en/editor.json" with { type: "json" };
import enExtensions from "./locales/en/extensions.json" with { type: "json" };
import enLsp from "./locales/en/lsp.json" with { type: "json" };
import enKeys from "./locales/en/keys.json" with { type: "json" };
import enMain from "./locales/en/main.json" with { type: "json" };

export type Lang = "tr" | "en";
export type Dict = Record<string, string>;
type Vars = Record<string, string | number>;

/**
 * Sözlükler ad alanı dosyalarına bölünür (`locales/<dil>/<alan>.json`): farklı geliştirme dalları
 * aynı JSON dosyasında çakışmasın diye. Yeni alan eklemek için iki dilde de dosya aç ve buraya bağla.
 */
const tr = { ...trCommon, ...trMenu, ...trEditor, ...trExtensions, ...trLsp, ...trKeys, ...trMain };
const en = { ...enCommon, ...enMenu, ...enEditor, ...enExtensions, ...enLsp, ...enKeys, ...enMain };

export type TKey = keyof typeof tr;
export const dicts: Record<Lang, Dict> = { tr, en };

export function translateIn(d: Record<Lang, Dict>, lang: Lang, key: string, vars?: Vars): string {
  const raw = d[lang][key] ?? d.tr[key] ?? key;
  if (!vars) return raw;
  return raw.replace(/\{(\w+)\}/g, (m, name: string) => (name in vars ? String(vars[name]) : m));
}

export function translate(lang: Lang, key: string, vars?: Vars): string {
  return translateIn(dicts, lang, key, vars);
}

export function detectLang(navigatorLanguage: string | undefined): Lang {
  return navigatorLanguage?.toLowerCase().startsWith("tr") ? "tr" : "en";
}

let activeLang: Lang = detectLang(typeof navigator === "undefined" ? undefined : navigator.language);

/** SettingsProvider seçili dili buraya yazar; React dışındaki kod (terminal, hata metinleri, bildirim) `tActive` ile okur. */
export function setActiveLang(lang: Lang): void {
  activeLang = lang;
}

export function tActive(key: TKey, vars?: Vars): string {
  return translate(activeLang, key, vars);
}
