import * as monaco from "monaco-editor";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import JsonWorker from "monaco-editor/language/json/json.worker?worker";
import CssWorker from "monaco-editor/language/css/css.worker?worker";
import HtmlWorker from "monaco-editor/language/html/html.worker?worker";
import TsWorker from "monaco-editor/language/typescript/ts.worker?worker";
import darkPlus from "@shikijs/themes/dark-plus";
import lightPlus from "@shikijs/themes/light-plus";
import { emmetCSS, emmetHTML } from "emmet-monaco-es";
import { getEditorTokenKey, getEditorTokenOverrides, getEditorTransparent, overrideTokenColors } from "./editorTokens.ts";
import { getEditorThemeChoice, isKnownTheme, subscribeEditorTheme } from "./themeChoice.ts";

export { monaco };

/** TextMate `tokenColors` → Monaco kuralları. Shiki köprüsü token'ı renge göre bu kuralların kapsam adıyla eşler, bu yüzden aynı kural kümesi kullanılmalı. */
type TokenColor = { scope?: string | string[]; settings?: { foreground?: string; fontStyle?: string } };
const norm = (c?: string) => (c ? c.replace("#", "").toLowerCase() : undefined);
function monacoRules(tokenColors: TokenColor[]) {
  return tokenColors.flatMap((tc) => {
    const fg = norm(tc.settings?.foreground);
    const fontStyle = tc.settings?.fontStyle;
    if (!fg && !fontStyle) return [];
    const scopes = Array.isArray(tc.scope) ? tc.scope : tc.scope ? [tc.scope] : [];
    return scopes.map((token) => ({ token, ...(fg ? { foreground: fg } : {}), ...(fontStyle ? { fontStyle } : {}) }));
  });
}

export const THEME_DARK = "ydevdesk-dark";
export const THEME_LIGHT = "ydevdesk-light";

/** Temanın editör renk geçersiz kılması varsa adına kısa kimlik eklenir (Shiki aynı adlı temayı yeniden yüklemez). */
export function builtinThemeName(light: boolean): string {
  const base = light ? THEME_LIGHT : THEME_DARK;
  const key = getEditorTokenKey();
  // Monaco yalnızca [a-z0-9-] kabul eder ("~" → "Illegal theme name!"); anahtar base36 olduğundan "-t" ile eklenir.
  return key ? `${base}-t${key}` : base;
}

/** Dark+/Light+ üstüne temanın `editor.tokens` değerleri (sonradan gelen kural kazanır). */
function withOverrides(tokenColors: unknown[]): unknown[] {
  return [...tokenColors, ...overrideTokenColors(getEditorTokenOverrides())];
}

/** Herhangi bir CSS rengini (#rrggbb) biçimine çevirir; çözülemezse yedek döner. */
function toHex(css: string, fallback: string): string {
  const v = css.trim();
  if (!v) return fallback;
  try {
    const c = document.createElement("canvas");
    c.width = c.height = 1;
    const g = c.getContext("2d");
    if (!g) return fallback;
    g.fillStyle = "#000";
    g.fillStyle = v;
    g.clearRect(0, 0, 1, 1);
    g.fillRect(0, 0, 1, 1);
    const [r, gr, b] = g.getImageData(0, 0, 1, 1).data;
    return `#${[r, gr, b].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
  } catch {
    return fallback;
  }
}

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name);
}

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

function chrome() {
  const bg = toHex(cssVar("--surface-base") || cssVar("--surface"), "#0a111a");
  const fg = toHex(cssVar("--txt-main"), "#f0f6fc");
  const accent = toHex(cssVar("--accent"), "#00d2ff");
  const border = toHex(cssVar("--border-glow"), "#1f3a56");
  const raised = toHex(cssVar("--surface-raised-base") || cssVar("--surface-raised"), bg);
  const dim = toHex(cssVar("--txt-dim"), "#475569");
  const muted = toHex(cssVar("--txt-muted"), "#7d8b99");
  // Arkaplan görseli varken editör yüzeyleri saydam: aksi halde opak zemin görseli tamamen örter.
  const clear = getEditorTransparent();
  const canvas = clear ? "#00000000" : bg;
  const lineHighlight = clear ? `${raised}55` : raised;
  // Saydamken renk verilmeyen yüzeyler tokenizer'ın varsayılan (opak/siyah) zeminine düşüyordu (ör. overview ruler şeridi).
  const clearSurfaces: Record<string, string> = clear
    ? { "editorGutter.background": canvas, "minimap.background": canvas, "editorOverviewRuler.background": canvas }
    : {};
  return { bg, canvas, lineHighlight, clearSurfaces, fg, accent, border, raised, dim, muted, light: luminance(bg) > 0.5 };
}

/**
 * Shiki (TextMate) temaları: token renkleri VS Code'un Dark+ / Light+ temalarından birebir gelir;
 * yalnızca editör zemini/yazısı uygulama temasından türetilir.
 */
export function ydevdeskShikiThemes() {
  const mk = (name: string, type: "dark" | "light", base: { tokenColors: unknown[]; colors?: Record<string, string> }) => {
    const c = chrome();
    return {
      name,
      type,
      fg: type === "dark" ? "d4d4d4" : "000000",
      bg: c.bg.slice(1),
      colors: { ...(base.colors ?? {}), "editor.background": c.canvas, "editor.foreground": c.fg, ...c.clearSurfaces },
      tokenColors: base.tokenColors,
    };
  };
  const d = darkPlus as unknown as { tokenColors: unknown[]; colors?: Record<string, string> };
  const l = lightPlus as unknown as { tokenColors: unknown[]; colors?: Record<string, string> };
  return [
    mk(builtinThemeName(false), "dark", { ...d, tokenColors: withOverrides(d.tokenColors) }),
    mk(builtinThemeName(true), "light", { ...l, tokenColors: withOverrides(l.tokenColors) }),
  ];
}

function defineBuiltin(name: string, light: boolean, base: { tokenColors: TokenColor[] }) {
  const c = chrome();
  monaco.editor.defineTheme(name, {
    base: light ? "vs" : "vs-dark",
    inherit: true,
    rules: monacoRules(withOverrides(base.tokenColors) as TokenColor[]),
    colors: {
      "editor.background": c.canvas,
      "editor.foreground": c.fg,
      "editorLineNumber.foreground": c.dim,
      "editorLineNumber.activeForeground": c.muted,
      "editorCursor.foreground": c.accent,
      "editor.lineHighlightBackground": c.lineHighlight,
      "editor.selectionBackground": `${c.accent}40`,
      "editor.inactiveSelectionBackground": `${c.accent}22`,
      "editorWidget.background": c.raised,
      "editorWidget.border": c.border,
      "editorSuggestWidget.background": c.raised,
      "editorSuggestWidget.border": c.border,
      "editorSuggestWidget.selectedBackground": `${c.accent}33`,
      "editorGutter.background": c.canvas,
      "editorIndentGuide.background1": c.border,
      "scrollbarSlider.background": `${c.border}99`,
      "minimap.background": c.canvas,
      ...c.clearSurfaces,
    },
  });
}

/** Seçili editör temasını (eklenti teması ya da uygulama temasından türeyen varsayılan) uygular. */
export function applyEditorTheme() {
  const c = chrome();
  defineBuiltin(builtinThemeName(false), false, darkPlus as never);
  defineBuiltin(builtinThemeName(true), true, lightPlus as never);
  const choice = getEditorThemeChoice();
  const name = choice && isKnownTheme(choice) ? choice : builtinThemeName(c.light);
  try {
    monaco.editor.setTheme(name);
  } catch {
    // Shiki köprüsü henüz bu ada sahip tema yüklemediyse varsayılana düş; yükleme bitince yeniden uygulanır.
    monaco.editor.setTheme(c.light ? THEME_LIGHT : THEME_DARK);
  }
}

let ready = false;

export function setupMonaco(): void {
  if (ready) return;
  ready = true;
  (self as unknown as { MonacoEnvironment: monaco.Environment }).MonacoEnvironment = {
    getWorker(_id: string, label: string) {
      switch (label) {
        case "json":
          return new JsonWorker();
        case "css":
        case "scss":
        case "less":
          return new CssWorker();
        case "html":
        case "handlebars":
        case "razor":
          return new HtmlWorker();
        case "typescript":
        case "javascript":
          return new TsWorker();
        default:
          return new EditorWorker();
      }
    },
  };
  applyEditorTheme();

  // Emmet (div.class>ul>li*3 + Tab) VS Code'daki gibi HTML ve CSS'te çalışır
  try {
    emmetHTML(monaco);
    emmetCSS(monaco);
  } catch (e) {
    console.warn("Emmet kurulamadı:", e);
  }

  // Uygulama teması değişince (CSS değişkenleri :root style'ında yazılır) Monaco temasını yenile
  let timer: number | undefined;
  const schedule = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(applyEditorTheme, 120);
  };
  new MutationObserver(schedule).observe(document.documentElement, { attributes: true, attributeFilter: ["style", "class", "data-theme"] });
  subscribeEditorTheme(schedule);
}

/** Dosya adından Monaco dil kimliği (eklenti dilleri de `getLanguages()` içinde olduğundan aynı yoldan gelir). */
export function detectLanguage(rel: string): string {
  const base = (rel.split("/").pop() ?? rel).toLowerCase();
  const langs = monaco.languages.getLanguages();
  const byName = langs.find((l) => l.filenames?.some((f) => f.toLowerCase() === base));
  if (byName) return byName.id;
  let best: { id: string; len: number } | null = null;
  for (const l of langs) {
    for (const ext of l.extensions ?? []) {
      const e = ext.toLowerCase();
      if (base.endsWith(e) && (!best || e.length > best.len)) best = { id: l.id, len: e.length };
    }
  }
  return best?.id ?? "plaintext";
}
