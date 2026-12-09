import { useState } from "react";
import { FolderOpen, ImagePlus, RotateCcw, Save, X } from "lucide-react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { useSettings } from "../context/SettingsContext";
import { api } from "../lib/tauri";
import { applyTheme, effectiveTerminalPalette, invalidateThemeImage, MIN_OPACITY, resolveEffective } from "../lib/themes";
import type { AppSettings, ThemeManifest, ThemeOverrides } from "../types";

const TERMINAL_FIELDS: { key: string; label: string }[] = [
  { key: "background", label: "Arkaplan" },
  { key: "foreground", label: "Yazı" },
  { key: "cursor", label: "İmleç" },
  { key: "selectionBackground", label: "Seçim" },
  { key: "black", label: "Siyah" },
  { key: "red", label: "Kırmızı" },
  { key: "green", label: "Yeşil" },
  { key: "yellow", label: "Sarı" },
  { key: "blue", label: "Mavi" },
  { key: "magenta", label: "Eflatun" },
  { key: "cyan", label: "Camgöbeği" },
  { key: "white", label: "Beyaz" },
  { key: "brightBlack", label: "Parlak siyah" },
  { key: "brightRed", label: "Parlak kırmızı" },
  { key: "brightGreen", label: "Parlak yeşil" },
  { key: "brightYellow", label: "Parlak sarı" },
  { key: "brightBlue", label: "Parlak mavi" },
  { key: "brightMagenta", label: "Parlak eflatun" },
  { key: "brightCyan", label: "Parlak camgöbeği" },
  { key: "brightWhite", label: "Parlak beyaz" },
];

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/ı/g, "i")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** `<input type=color>` yalnızca #rrggbb kabul eder; diğer biçimler (rgba vb.) için gri varsayılan. */
function toColorInput(v: string): string {
  const t = v.trim();
  if (/^#[0-9a-f]{6}$/i.test(t)) return t;
  const m = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(t);
  return m ? `#${m[1]}${m[1]}${m[2]}${m[2]}${m[3]}${m[3]}` : "#000000";
}

function Slider({
  label,
  value,
  min,
  max,
  step,
  format,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  onChange: (v: number) => void;
}) {
  return (
    <label className="flex items-center gap-2 text-[11px]">
      <span className="w-24 shrink-0 text-[var(--txt-muted)]">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="flex-1 accent-[var(--accent)]"
      />
      <span className="w-10 text-right font-mono text-[var(--txt-dim)]">{format(value)}</span>
    </label>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-raised)] p-2.5 space-y-2">
      <div className="text-[11px] font-semibold text-[var(--txt-main)]">{title}</div>
      {children}
    </div>
  );
}

/** Seçili temanın üstüne binen kullanıcı ayarları (arkaplan, saydamlık, terminal). Değişiklikler canlı önizlenir. */
export function ThemeEditor({
  draft,
  theme,
  onChange,
}: {
  draft: AppSettings;
  theme: ThemeManifest;
  onChange: (next: AppSettings) => void;
}) {
  const [imagePath, setImagePath] = useState("");
  const [err, setErr] = useState("");
  const [saveName, setSaveName] = useState("");
  const { refreshThemes } = useSettings();
  const ov: ThemeOverrides = draft.theme_overrides ?? {};
  const eff = resolveEffective(theme, ov);
  const palette = effectiveTerminalPalette(theme, ov);

  const commit = (next: ThemeOverrides, bustImage = false) => {
    onChange({ ...draft, theme_overrides: next });
    applyTheme(theme, next, { bustImage });
  };

  const importImage = async (path = imagePath) => {
    setErr("");
    try {
      const name = await api.importThemeImage(path);
      invalidateThemeImage();
      setImagePath("");
      commit({ ...ov, background: { ...ov.background, image: name } }, true);
    } catch (e) {
      setErr(String(e));
    }
  };

  // Sistem dosya seçicisinden görsel seç ve doğrudan uygula.
  const browseImage = async () => {
    setErr("");
    try {
      const picked = await openDialog({
        multiple: false,
        directory: false,
        filters: [{ name: "Görsel", extensions: ["png", "jpg", "jpeg", "webp", "gif"] }],
      });
      if (typeof picked === "string" && picked) await importImage(picked);
    } catch (e) {
      setErr(String(e));
    }
  };

  const removeImage = async () => {
    setErr("");
    try {
      await api.clearUserThemeImage();
      invalidateThemeImage();
    } catch {
      /* sessiz */
    }
    commit({ ...ov, background: { ...ov.background, image: null } }, true);
  };

  // Etkin görünümü, dışarıdan eklenen temalarla aynı biçimde (themes/<id>/theme.json + görsel) kaydeder.
  const saveAsTheme = async () => {
    setErr("");
    const id = slugify(saveName);
    if (!id) {
      setErr("Tema adı gerekli.");
      return;
    }
    try {
      const saved = await api.saveCustomTheme(
        {
          id,
          name: saveName.trim(),
          description: `${theme.name} üzerinden özelleştirildi.`,
          author: "",
          builtin: false,
          vars: theme.vars,
          editor: theme.editor,
          terminal: { ...(theme.terminal ?? {}), ...(ov.terminal ?? {}) },
          background: { image: eff.background.image, fit: eff.background.fit, blur: eff.background.blur, dim: eff.background.dim },
          opacity: { surface: eff.surfaceOpacity, terminal: eff.terminalOpacity },
          terminal_options: { font_size: eff.fontSize, cursor_style: eff.cursorStyle },
        },
        eff.background.image ? eff.background.imageDir : null,
      );
      await refreshThemes();
      setSaveName("");
      onChange({ ...draft, theme_id: saved.id, theme_overrides: {} });
      invalidateThemeImage();
      applyTheme(saved, {}, { bustImage: true });
    } catch (e) {
      setErr(String(e));
    }
  };

  const hasOverrides = Object.keys(ov).length > 0;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-[11px] text-[var(--txt-dim)]">
          <b className="text-[var(--txt-muted)]">{theme.name}</b> teması üzerine kişisel ayarlar
        </span>
        <button
          type="button"
          disabled={!hasOverrides}
          onClick={() => commit({}, true)}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] border border-[var(--border)] bg-[var(--surface-raised)] hover:border-[var(--accent)]/50 disabled:opacity-40 cursor-pointer"
        >
          <RotateCcw className="w-3 h-3" /> Temaya sıfırla
        </button>
      </div>

      <Section title="Arkaplan görseli">
        <div className="flex items-center gap-1.5">
          <input
            value={imagePath}
            onChange={(e) => setImagePath(e.target.value)}
            placeholder="Görsel dosya yolu (png / jpg / webp / gif, ≤ 10 MB)"
            className="flex-1 min-w-0 px-2 py-1 rounded-md text-[11px] font-mono bg-[var(--surface)] border border-[var(--border)] outline-none focus:border-[var(--accent)]/60"
          />
          <button
            type="button"
            onClick={() => void browseImage()}
            title="Klasörden görsel seç"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] border border-[var(--border)] hover:border-[var(--accent)]/50 cursor-pointer"
          >
            <FolderOpen className="w-3 h-3" /> Gözat
          </button>
          <button
            type="button"
            disabled={!imagePath.trim()}
            onClick={() => void importImage(imagePath)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] border border-[var(--border)] hover:border-[var(--accent)]/50 disabled:opacity-40 cursor-pointer"
          >
            <ImagePlus className="w-3 h-3" /> Uygula
          </button>
          <button
            type="button"
            disabled={!eff.background.image}
            onClick={() => void removeImage()}
            title="Görseli kaldır"
            className="p-1.5 rounded-md border border-[var(--border)] hover:text-[var(--err)] disabled:opacity-40 cursor-pointer"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
        {err && <p className="text-[11px] text-[var(--err)]">{err}</p>}
        <label className="flex items-center gap-2 text-[11px]">
          <span className="w-24 shrink-0 text-[var(--txt-muted)]">Sığdırma</span>
          <select
            value={eff.background.fit}
            onChange={(e) =>
              commit({ ...ov, background: { ...ov.background, fit: e.target.value as NonNullable<typeof eff.background.fit> } })
            }
            className="px-2 py-1 rounded-md bg-[var(--surface)] border border-[var(--border)]"
          >
            <option value="cover">Kapla (cover)</option>
            <option value="contain">Sığdır (contain)</option>
            <option value="fill">Uzat</option>
            <option value="tile">Döşe</option>
          </select>
        </label>
        <Slider
          label="Blur"
          value={eff.background.blur}
          min={0}
          max={40}
          step={1}
          format={(v) => `${v}px`}
          onChange={(v) => commit({ ...ov, background: { ...ov.background, blur: v } })}
        />
        <Slider
          label="Karartma"
          value={eff.background.dim}
          min={0}
          max={0.9}
          step={0.05}
          format={(v) => `${Math.round(v * 100)}%`}
          onChange={(v) => commit({ ...ov, background: { ...ov.background, dim: v } })}
        />
      </Section>

      <Section title="Saydamlık">
        <Slider
          label="Paneller"
          value={eff.surfaceOpacity}
          min={MIN_OPACITY}
          max={1}
          step={0.05}
          format={(v) => `${Math.round(v * 100)}%`}
          onChange={(v) => commit({ ...ov, opacity: { ...ov.opacity, surface: v } })}
        />
        <Slider
          label="Terminal"
          value={eff.terminalOpacity}
          min={MIN_OPACITY}
          max={1}
          step={0.05}
          format={(v) => `${Math.round(v * 100)}%`}
          onChange={(v) => commit({ ...ov, opacity: { ...ov.opacity, terminal: v } })}
        />
        <p className="text-[10px] text-[var(--txt-dim)]">Saydamlık, arkada görsel varken anlamlıdır; görselsiz %100 dışı değerler arka rengi karıştırır.</p>
      </Section>

      <Section title="Terminal">
        <div className="grid grid-cols-2 gap-x-3 gap-y-1">
          {TERMINAL_FIELDS.map(({ key, label }) => (
            <label key={key} className="flex items-center gap-2 text-[11px]">
              <input
                type="color"
                value={toColorInput(palette[key] ?? "")}
                onChange={(e) => commit({ ...ov, terminal: { ...ov.terminal, [key]: e.target.value } })}
                className="w-5 h-5 p-0 border border-[var(--border)] rounded bg-transparent cursor-pointer"
              />
              <span className="truncate text-[var(--txt-muted)]">{label}</span>
            </label>
          ))}
        </div>
        <Slider
          label="Yazı boyutu"
          value={eff.fontSize}
          min={8}
          max={28}
          step={1}
          format={(v) => `${v}px`}
          onChange={(v) => commit({ ...ov, terminal_options: { ...ov.terminal_options, font_size: v } })}
        />
        <label className="flex items-center gap-2 text-[11px]">
          <span className="w-24 shrink-0 text-[var(--txt-muted)]">İmleç</span>
          <select
            value={eff.cursorStyle}
            onChange={(e) =>
              commit({ ...ov, terminal_options: { ...ov.terminal_options, cursor_style: e.target.value as typeof eff.cursorStyle } })
            }
            className="px-2 py-1 rounded-md bg-[var(--surface)] border border-[var(--border)]"
          >
            <option value="block">Blok</option>
            <option value="underline">Alt çizgi</option>
            <option value="bar">Çubuk</option>
          </select>
        </label>
      </Section>
      <Section title="Özel tema olarak kaydet">
        <div className="flex items-center gap-1.5">
          <input
            value={saveName}
            onChange={(e) => setSaveName(e.target.value)}
            placeholder="Tema adı"
            className="flex-1 min-w-0 px-2 py-1 rounded-md text-[11px] bg-[var(--surface)] border border-[var(--border)] outline-none focus:border-[var(--accent)]/60"
          />
          <button
            type="button"
            disabled={!saveName.trim()}
            onClick={() => void saveAsTheme()}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] border border-[var(--border)] hover:border-[var(--accent)]/50 disabled:opacity-40 cursor-pointer"
          >
            <Save className="w-3 h-3" /> Kaydet
          </button>
        </div>
        <p className="text-[10px] text-[var(--txt-dim)]">
          <code className="font-mono">~/.config/ydevdesk/themes/&lt;ad&gt;/</code> altına theme.json ve görselle birlikte yazılır. Klasörü başkasına verip aynı yere koyabilir, dışarıdan eklenen diğer temalar gibi kullanabilirsin.
        </p>
      </Section>
    </div>
  );
}
