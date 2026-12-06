import { AlertTriangle, Layers, PanelTop, Palette, Play, Plug, RotateCcw, Settings, SquareTerminal, Undo2, Wrench, Zap } from "lucide-react";
import type { WorkspaceActions } from "../../context/WorkspaceContext";
import { createModuleSDK } from "../../sdk/moduleSdk";
import { MODULES } from "../../panels/registry";
import { hasConnection } from "../settings";
import { lspActions } from "../lsp/actions";
import { getServerStatuses } from "../lsp/stores";
import type { AppSettings, InstalledPlugin, ThemeManifest, UserCommand } from "../../types";
import type { PaletteItem } from "./search";

export type PaletteContext = {
  workspace: WorkspaceActions;
  settings: AppSettings;
  themes: ThemeManifest[];
  plugins: InstalledPlugin[];
  projectRoots: string[];
  userCommands: UserCommand[];
  saveSettings: (next: AppSettings) => Promise<void>;
};

const SETTINGS_TABS: [string, string][] = [
  ["general", "Genel"],
  ["connections", "Bağlantılar"],
  ["modules", "Modüller"],
  ["themes", "Temalar"],
  ["plugins", "Eklentiler"],
  ["commands", "Komutlar"],
  ["notifications", "Bildirimler"],
  ["agents", "Ajanlar"],
  ["knowledge", "Bilgi Ağı"],
  ["sync", "Senkronizasyon"],
  ["update", "Sürüm"],
];

/** Açık Dockview panelleri; `@` modunda ve genel aramada kullanılır. */
export function panelItems(ctx: PaletteContext): PaletteItem[] {
  return ctx.workspace.listPanels().map((p) => ({
    id: `panel:${p.id}`,
    title: p.title,
    subtitle: p.component === "terminal" ? "Terminal" : p.component,
    group: "Açık paneller",
    icon: p.component === "terminal" ? SquareTerminal : PanelTop,
    run: () => ctx.workspace.focusPanel(p.id),
  }));
}

/** Çekirdeğin kendi komutları: modül aç/kapat, terminal, çalışma alanı, ayarlar, tema, eklentiler. */
export function coreItems(ctx: PaletteContext): PaletteItem[] {
  const { workspace: ws, settings } = ctx;
  const items: PaletteItem[] = [];

  for (const m of MODULES) {
    if (!hasConnection(settings, m.requires)) continue;
    const open = ws.isModuleOpen(m.id);
    items.push({
      id: `module:${m.id}`,
      title: `${open ? "Kapat" : "Aç"}: ${m.title}`,
      subtitle: m.description,
      keywords: ["panel", "modül", m.id],
      group: "Paneller",
      icon: m.icon,
      run: () => ws.toggleModule(m.id),
    });
  }

  for (const p of settings.terminal_presets) {
    items.push({
      id: `preset:${p.id}`,
      title: `Yeni oturum: ${p.title}`,
      subtitle: p.description,
      keywords: ["terminal", "oturum", p.kind],
      group: "Terminal",
      icon: Play,
      run: () => ws.openTerminal({ title: p.title, initCmd: p.initCmd, kind: p.kind }),
    });
  }
  items.push({
    id: "terminal:new",
    title: "Yeni terminal",
    keywords: ["shell", "kabuk"],
    group: "Terminal",
    icon: SquareTerminal,
    run: () => ws.openTerminal(),
  });
  for (const a of settings.quick_actions) {
    if (!a.title.trim() || !a.cmd.trim()) continue;
    items.push({
      id: `quick:${a.id}`,
      title: a.title,
      subtitle: a.cmd,
      keywords: ["hızlı", "eylem"],
      group: "Hızlı eylemler",
      icon: Zap,
      run: () => ws.runInTerminal(a.cmd),
    });
  }

  for (const w of ws.workspaces) {
    items.push({
      id: `workspace:${w.id}`,
      title: `Çalışma alanı yükle: ${w.name}`,
      keywords: ["düzen", "layout"],
      group: "Çalışma alanı",
      icon: Layers,
      run: () => ws.loadSavedWorkspace(w.id),
    });
  }
  items.push(
    {
      id: "layout:restore-closed",
      title: "Son kapanan paneli geri aç",
      keywords: ["geri", "kapanan", "restore"],
      group: "Çalışma alanı",
      icon: Undo2,
      run: () => {
        ws.restoreClosedPanel();
      },
    },
    {
      id: "layout:reset",
      title: "Düzeni sıfırla",
      keywords: ["layout", "varsayılan"],
      group: "Çalışma alanı",
      icon: RotateCcw,
      run: () => ws.resetLayout(),
    },
    {
      id: "agents:setup",
      title: "Ajanlara bağlan (Bilgi Ağı kurulumu)",
      keywords: ["claude", "codex", "agy", "mcp"],
      group: "Ajanlar",
      icon: Wrench,
      run: () => ws.openAgentSetup(),
    },
  );

  items.push(
    {
      id: "lsp:restart",
      title: "Dil sunucusunu yeniden başlat",
      subtitle: "Çöken/hatalı sunucuları; yoksa tüm sunucuları",
      keywords: ["lsp", "language server", "dil sunucusu", "restart"],
      group: "Dil sunucusu",
      icon: RotateCcw,
      run: () => {
        const all = getServerStatuses();
        const broken = all.filter((s) => s.state === "crashed" || s.state === "error");
        for (const s of broken.length > 0 ? broken : all) lspActions.restart(s.key);
      },
    },
    {
      id: "lsp:problems",
      title: "Sorunlar panelini aç",
      keywords: ["problems", "tanılama", "hata", "uyarı", "lsp"],
      group: "Dil sunucusu",
      icon: AlertTriangle,
      run: () => {
        if (!ws.isModuleOpen("problems")) ws.toggleModule("problems");
      },
    },
  );

  for (const [tab, label] of SETTINGS_TABS) {
    items.push({
      id: `settings:${tab}`,
      title: `Ayarlar: ${label}`,
      keywords: ["ayar", "settings"],
      group: "Ayarlar",
      icon: Settings,
      run: () => ws.openSettings(tab),
    });
  }

  for (const t of ctx.themes) {
    const active = (settings.theme_id ?? "deep-navy") === t.id;
    if (active) continue;
    items.push({
      id: `theme:${t.id}`,
      title: `Tema: ${t.name}`,
      subtitle: t.description,
      keywords: ["renk", "görünüm", "theme"],
      group: "Tema",
      icon: Palette,
      run: async () => {
        const { terminal: _drop, ...keep } = settings.theme_overrides ?? {};
        await ctx.saveSettings({ ...settings, theme_id: t.id, theme_overrides: keep });
      },
    });
  }

  for (const pl of ctx.plugins) {
    items.push({
      id: `plugin:${pl.id}`,
      title: `Eklenti: ${pl.name}`,
      keywords: ["plugin"],
      group: "Eklentiler",
      icon: Plug,
      run: () => ws.openPlugin(pl),
    });
  }

  return items;
}

/** Modül manifestlerindeki `commands` çıktıları. Tek bir modülün hatası paleti bozmaz. */
export function moduleItems(ctx: PaletteContext): PaletteItem[] {
  const out: PaletteItem[] = [];
  for (const m of MODULES) {
    if (!m.commands || !hasConnection(ctx.settings, m.requires)) continue;
    try {
      const sdk = createModuleSDK(m.id, {
        workspace: ctx.workspace,
        connections: ctx.settings.connections,
        projectRoots: ctx.projectRoots,
      });
      for (const c of m.commands(sdk)) {
        out.push({
          id: `modcmd:${m.id}:${c.id}`,
          title: c.title,
          subtitle: c.subtitle,
          keywords: c.keywords,
          group: c.group ?? m.title,
          icon: m.icon,
          run: c.run,
        });
      }
    } catch (e) {
      console.error(`Modül komutları alınamadı (${m.id})`, e);
    }
  }
  return out;
}

/** `~/.config/ydevdesk/commands/*.json` içinden gelen kullanıcı komutları. */
export function userCommandItems(ctx: PaletteContext): PaletteItem[] {
  return ctx.userCommands.map((c) => ({
    id: `user:${c.id}`,
    title: c.title,
    subtitle: c.subtitle || c.command,
    keywords: c.keywords,
    group: c.group,
    icon: SquareTerminal,
    run: () =>
      c.new_terminal ? ctx.workspace.openTerminal({ title: c.title, initCmd: c.command }) : ctx.workspace.runInTerminal(c.command),
  }));
}

export function allItems(ctx: PaletteContext): PaletteItem[] {
  return [...userCommandItems(ctx), ...moduleItems(ctx), ...coreItems(ctx), ...panelItems(ctx)];
}
