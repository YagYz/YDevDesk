import * as monaco from "monaco-editor";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import JsonWorker from "monaco-editor/language/json/json.worker?worker";
import CssWorker from "monaco-editor/language/css/css.worker?worker";
import HtmlWorker from "monaco-editor/language/html/html.worker?worker";
import TsWorker from "monaco-editor/language/typescript/ts.worker?worker";
import darkPlus from "@shikijs/themes/dark-plus";
import lightPlus from "@shikijs/themes/light-plus";
import { emmetCSS, emmetHTML } from "emmet-monaco-es";
import { getEditorThemeChoice, isKnownTheme, subscribeEditorTheme } from "./themeChoice.ts";

export { monaco };

/** Token renkleri sabit paletten gelir; yalnızca editör "kromu" tema CSS değişkenlerinden türetilir. */
type PaletteEntry = { scope: string[]; fg: string; italic?: boolean };

/** Monarch (Shiki'siz diller) için yedek palet: VS Code Dark+ / Light+ ile uyumlu. */
const DARK: PaletteEntry[] = [
  { scope: ["comment"], fg: "6a9955" },
  { scope: ["string", "string.regexp"], fg: "ce9178" },
  { scope: ["regexp"], fg: "d16969" },
  { scope: ["constant.numeric", "number"], fg: "b5cea8" },
  { scope: ["keyword", "storage"], fg: "569cd6" },
  { scope: ["keyword.control"], fg: "c586c0" },
  { scope: ["entity.name.function", "support.function", "function"], fg: "dcdcaa" },
  { scope: ["entity.name.type", "entity.name.class", "support.type", "type", "type.identifier"], fg: "4ec9b0" },
  { scope: ["variable", "identifier"], fg: "9cdcfe" },
  { scope: ["constant", "constant.language", "predefined"], fg: "569cd6" },
  { scope: ["tag", "entity.name.tag"], fg: "569cd6" },
  { scope: ["attribute.name", "entity.other.attribute-name"], fg: "9cdcfe" },
  { scope: ["attribute.value"], fg: "ce9178" },
  { scope: ["delimiter", "punctuation"], fg: "d4d4d4" },
];

const LIGHT: PaletteEntry[] = [
  { scope: ["comment"], fg: "008000" },
  { scope: ["string", "string.regexp"], fg: "a31515" },
  { scope: ["regexp"], fg: "811f3f" },
  { scope: ["constant.numeric", "number"], fg: "098658" },
  { scope: ["keyword", "storage"], fg: "0000ff" },
  { scope: ["keyword.control"], fg: "af00db" },
  { scope: ["entity.name.function", "support.function", "function"], fg: "795e26" },
  { scope: ["entity.name.type", "entity.name.class", "support.type", "type", "type.identifier"], fg: "267f99" },
  { scope: ["variable", "identifier"], fg: "001080" },
  { scope: ["constant", "constant.language", "predefined"], fg: "0000ff" },
  { scope: ["tag", "entity.name.tag"], fg: "800000" },
  { scope: ["attribute.name", "entity.other.attribute-name"], fg: "e50000" },
  { scope: ["attribute.value"], fg: "0451a5" },
  { scope: ["delimiter", "punctuation"], fg: "000000" },
];

export const THEME_DARK = "ydevdesk-dark";
export const THEME_LIGHT = "ydevdesk-light";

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
  return { bg, fg, accent, border, raised, dim, muted, light: luminance(bg) > 0.5 };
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
      colors: { ...(base.colors ?? {}), "editor.background": c.bg, "editor.foreground": c.fg },
      tokenColors: base.tokenColors,
    };
  };
  return [mk(THEME_DARK, "dark", darkPlus as never), mk(THEME_LIGHT, "light", lightPlus as never)];
}

function defineBuiltin(name: string, light: boolean, pal: PaletteEntry[]) {
  const c = chrome();
  monaco.editor.defineTheme(name, {
    base: light ? "vs" : "vs-dark",
    inherit: true,
    rules: pal.flatMap((p) =>
      p.scope.map((token) => ({ token, foreground: p.fg, ...(p.italic ? { fontStyle: "italic" } : {}) })),
    ),
    colors: {
      "editor.background": c.bg,
      "editor.foreground": c.fg,
      "editorLineNumber.foreground": c.dim,
      "editorLineNumber.activeForeground": c.muted,
      "editorCursor.foreground": c.accent,
      "editor.lineHighlightBackground": c.raised,
      "editor.selectionBackground": `${c.accent}40`,
      "editor.inactiveSelectionBackground": `${c.accent}22`,
      "editorWidget.background": c.raised,
      "editorWidget.border": c.border,
      "editorSuggestWidget.background": c.raised,
      "editorSuggestWidget.border": c.border,
      "editorSuggestWidget.selectedBackground": `${c.accent}33`,
      "editorGutter.background": c.bg,
      "editorIndentGuide.background1": c.border,
      "scrollbarSlider.background": `${c.border}99`,
      "minimap.background": c.bg,
    },
  });
}

/** Seçili editör temasını (eklenti teması ya da uygulama temasından türeyen varsayılan) uygular. */
export function applyEditorTheme() {
  const c = chrome();
  defineBuiltin(THEME_DARK, false, DARK);
  defineBuiltin(THEME_LIGHT, true, LIGHT);
  const choice = getEditorThemeChoice();
  const name = choice && isKnownTheme(choice) ? choice : c.light ? THEME_LIGHT : THEME_DARK;
  monaco.editor.setTheme(name);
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
