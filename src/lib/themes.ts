import { api } from "./tauri";
import { setEditorTokenOverrides, setEditorTransparent } from "./editor/editorTokens";
import { DEFAULT_TERMINAL_COLORS, terminalManager } from "./terminalManager";
import type { ThemeBackground, ThemeManifest, ThemeOverrides } from "../types";

export const DEFAULT_THEME_ID = "deep-navy";
/** `themes/_user/` — kullanıcının override olarak seçtiği görselin klasörü. */
export const USER_IMAGE_DIR = "_user";

/** Opaklıkla türetilen değişkenlerin ham renk karşılıkları (`--bg` → `--bg-base`). */
const BASE_KEYS = new Set(["--bg", "--surface", "--surface-raised"]);

export const MIN_OPACITY = 0.2;
/** Görselli temada opaklık belirtilmemişse yüzeyler hafif şeffaf kalır; yoksa görsel opak panellerin arkasında görünmez. */
export const IMAGE_DEFAULT_OPACITY = 0.82;

/** Önceki temanın yazdığı satır içi değişkenler; yeni temada olmayanlar temizlenir (renk karışmasın). */
let appliedVars = new Set<string>();

export type EffectiveTheme = {
  background: { image: string | null; imageDir: string; fit: NonNullable<ThemeBackground["fit"]>; blur: number; dim: number };
  surfaceOpacity: number;
  terminalOpacity: number;
  terminalColors: Record<string, string>;
  fontSize: number;
  cursorStyle: "block" | "underline" | "bar";
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const num = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);

/** Tema + kullanıcı override'larını tek bir etkin yapılandırmaya indirger (alan alan, override kazanır). */
export function resolveEffective(theme: ThemeManifest, ov: ThemeOverrides | undefined): EffectiveTheme {
  const tb = theme.background ?? {};
  const ob = ov?.background ?? {};
  // image: undefined → temanın görseli, null → görsel yok, string → kullanıcı görseli
  let image: string | null = tb.image ?? null;
  let imageDir = theme.dir || theme.id;
  if (ob.image === null) image = null;
  else if (typeof ob.image === "string" && ob.image) {
    image = ob.image;
    imageDir = USER_IMAGE_DIR;
  }
  const topt = { ...(theme.terminal_options ?? {}), ...(ov?.terminal_options ?? {}) };
  return {
    background: {
      image,
      imageDir,
      fit: (ob.fit ?? tb.fit ?? "cover") as EffectiveTheme["background"]["fit"],
      blur: clamp(num(ob.blur ?? tb.blur, 0), 0, 40),
      dim: clamp(num(ob.dim ?? tb.dim, 0), 0, 0.9),
    },
    surfaceOpacity: clamp(num(ov?.opacity?.surface ?? theme.opacity?.surface, image ? IMAGE_DEFAULT_OPACITY : 1), MIN_OPACITY, 1),
    terminalOpacity: clamp(num(ov?.opacity?.terminal ?? theme.opacity?.terminal, image ? IMAGE_DEFAULT_OPACITY : 1), MIN_OPACITY, 1),
    terminalColors: { ...(theme.terminal ?? {}), ...(ov?.terminal ?? {}) },
    fontSize: clamp(num(topt.font_size, 13), 8, 28),
    cursorStyle: topt.cursor_style === "underline" || topt.cursor_style === "bar" ? topt.cursor_style : "block",
  };
}

/** `#rgb`/`#rrggbb` rengin açık (yüksek luminans) olup olmadığı; çözülemezse koyu sayılır. */
function isLightColor(color: string): boolean {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})/i.exec(color.trim());
  if (!m) return false;
  let h = m[1];
  if (h.length === 3) h = h.replace(/./g, "$&$&");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.6;
}

const imageCache = new Map<string, Promise<string>>();
let imageGen = 0;

function loadImage(dir: string, file: string, bust: boolean): Promise<string> {
  const key = `${dir}/${file}`;
  if (bust) imageCache.delete(key);
  let p = imageCache.get(key);
  if (!p) {
    p = api.readThemeImage(dir, file);
    p.catch(() => imageCache.delete(key));
    imageCache.set(key, p);
  }
  return p;
}

/** Dosya değiştiğinde (aynı ad, yeni içerik) önbelleği düşürmek için. */
export function invalidateThemeImage(): void {
  imageCache.clear();
}

function ensureLayer(): { layer: HTMLDivElement; dim: HTMLDivElement } {
  let layer = document.getElementById("ydesk-bg-layer") as HTMLDivElement | null;
  if (!layer) {
    layer = document.createElement("div");
    layer.id = "ydesk-bg-layer";
    // Ayrı GPU katmanı: blur bir kez hesaplanır, panel boyutlanırken her karede yeniden filtrelenmez.
    layer.style.cssText =
      "position:fixed;z-index:-1;pointer-events:none;background-position:center;background-repeat:no-repeat;will-change:transform;transform:translateZ(0);";
    const dim = document.createElement("div");
    dim.id = "ydesk-bg-dim";
    dim.style.cssText = "position:fixed;inset:0;z-index:-1;pointer-events:none;background:#000;";
    document.body.prepend(dim);
    document.body.prepend(layer);
  }
  return { layer, dim: document.getElementById("ydesk-bg-dim") as HTMLDivElement };
}

/** Görsel varken body/dockview ara zeminleri saydamlaşır (App.css `html.ydesk-has-bg`); yoksa katmanın üstünü kapatıyorlardı. */
const HAS_BG_CLASS = "ydesk-has-bg";

function removeLayer(): void {
  document.documentElement.classList.remove(HAS_BG_CLASS);
  setEditorTransparent(false);
  document.getElementById("ydesk-bg-layer")?.remove();
  document.getElementById("ydesk-bg-dim")?.remove();
}

function paintBackground(eff: EffectiveTheme["background"], url: string): void {
  const { layer, dim } = ensureLayer();
  // blur kenarlarında şeffaf sızıntıyı gizlemek için katmanı taşır
  const bleed = Math.ceil(eff.blur * 2);
  layer.style.inset = `${-bleed}px`;
  layer.style.backgroundImage = `url("${url}")`;
  layer.style.backgroundSize = eff.fit === "tile" ? "auto" : eff.fit === "fill" ? "100% 100%" : eff.fit;
  layer.style.backgroundRepeat = eff.fit === "tile" ? "repeat" : "no-repeat";
  layer.style.filter = eff.blur > 0 ? `blur(${eff.blur}px)` : "none";
  dim.style.opacity = String(eff.dim);
  document.documentElement.classList.add(HAS_BG_CLASS);
  setEditorTransparent(true);
}

/**
 * Terminal, dockview grubunun yarı saydam (--surface) zemini üstünde çizilir; iki katman çarpılınca görsel kayboluyordu.
 * xterm zemini, grupla birlikte toplam opaklık tam `terminal` değerine eşit olacak şekilde hesaplanır:
 * 1 - (1 - s)(1 - t) = T  →  t = 1 - (1 - T) / (1 - s). Terminal yüzeyden saydamsa grup zemini alt sınırdır (t = 0).
 */
export function terminalLayerOpacity(terminal: number, surface: number): number {
  if (surface >= 1) return terminal;
  return clamp(1 - (1 - terminal) / (1 - surface), 0, 1);
}

/**
 * Seçili temayı + kullanıcı override'larını belge köküne, arkaplan katmanına ve açık terminallere uygular.
 * Görsel yükleme asenkrondur; art arda çağrılarda yalnızca sonuncu geçerli olur.
 */
export function applyTheme(theme: ThemeManifest | undefined, overrides?: ThemeOverrides, opts?: { bustImage?: boolean }): void {
  if (!theme) return;
  const root = document.documentElement;
  const next = new Set<string>();
  for (const [key, val] of Object.entries(theme.vars)) {
    if (!key.startsWith("--")) continue;
    const prop = BASE_KEYS.has(key) ? `${key}-base` : key;
    root.style.setProperty(prop, val);
    next.add(prop);
  }
  // Önceki temadan kalan, yeni temada tanımlı olmayan değişkenleri düşür → :root varsayılanına dönsün
  for (const prop of appliedVars) if (!next.has(prop)) root.style.removeProperty(prop);
  appliedVars = next;
  root.style.colorScheme = isLightColor(theme.vars["--bg"] ?? getComputedStyle(root).getPropertyValue("--bg-base")) ? "light" : "dark";
  setEditorTokenOverrides(theme.editor?.tokens);
  const eff = resolveEffective(theme, overrides);
  root.style.setProperty("--surface-opacity", String(eff.surfaceOpacity));

  terminalManager.applyTheme({
    colors: eff.terminalColors,
    opacity: eff.background.image ? terminalLayerOpacity(eff.terminalOpacity, eff.surfaceOpacity) : eff.terminalOpacity,
    fontSize: eff.fontSize,
    cursorStyle: eff.cursorStyle,
  });

  const gen = ++imageGen;
  if (!eff.background.image) {
    removeLayer();
    return;
  }
  loadImage(eff.background.imageDir, eff.background.image, !!opts?.bustImage)
    .then((url) => {
      if (gen === imageGen) paintBackground(eff.background, url);
    })
    .catch((e) => {
      console.warn(`Tema görseli yüklenemedi (${eff.background.imageDir}/${eff.background.image}):`, e);
      if (gen === imageGen) removeLayer();
    });
}

/** Terminal editörü için: temanın etkin terminal paleti (eksik anahtarlar varsayılandan). */
export function effectiveTerminalPalette(theme: ThemeManifest, ov: ThemeOverrides | undefined): Record<string, string> {
  return { ...DEFAULT_TERMINAL_COLORS, ...(theme.terminal ?? {}), ...(ov?.terminal ?? {}) };
}

/** Aktif CSS tema değişkenlerini sandboxed plugin iframe'ine enjekte etmek için CSS bloğu üretir. */
export function buildThemeCssSnapshot(): string {
  const keys = [
    "--border",
    "--border-glow",
    "--accent",
    "--petrol",
    "--txt-main",
    "--txt-muted",
    "--txt-dim",
    "--ok",
    "--warn",
    "--err",
  ];
  const style = getComputedStyle(document.documentElement);
  // iframe'in arkasında görsel olmadığından opak (ham) renkler kullanılır
  const lines = [
    ["--bg", "--bg-base"],
    ["--surface", "--surface-base"],
    ["--surface-raised", "--surface-raised-base"],
    ...keys.map((k) => [k, k]),
  ]
    .map(([name, source]) => {
      const v = style.getPropertyValue(source).trim();
      return v ? `  ${name}: ${v};` : "";
    })
    .filter(Boolean);
  return `:root {\n${lines.join("\n")}\n}\nhtml, body { margin: 0; padding: 0; background: var(--surface); color: var(--txt-main); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }`;
}
