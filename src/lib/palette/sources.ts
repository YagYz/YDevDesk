import type { TKey } from "../../i18n/index.ts";
import type { TFn } from "../../i18n/useT";
import { moduleDesc, moduleTitle, presetDesc } from "../../i18n/labels";
import { AlertTriangle, Layers, PanelTop, Palette, Play, Plug, RotateCcw, Settings, SquareTerminal, Undo2, Wrench, Zap } from "lucide-react";
import type { WorkspaceActions } from "../../context/WorkspaceContext";
import { createModuleSDK } from "../../sdk/moduleSdk";
import { MODULE_MAP, MODULES } from "../../panels/registry";
import { hasConnection } from "../settings";
import { lspActions } from "../lsp/actions";
import { getServerStatuses } from "../lsp/stores";
import type { AppSettings, InstalledPlugin, ThemeManifest, UserCommand } from "../../types";
import type { PaletteItem } from "./search";

export type PaletteContext = {
  t: TFn;
  workspace: WorkspaceActions;
  settings: AppSettings;
  themes: ThemeManifest[];
  plugins: InstalledPlugin[];
  projectRoots: string[];
  userCommands: UserCommand[];
  saveSettings: (next: AppSettings) => Promise<void>;
};

const SETTINGS_TABS: [string, TKey][] = [
  ["general", "settings.tab.general"],
  ["shortcuts", "keys.title"],
  ["connections", "settings.tab.connections"],
  ["modules", "settings.tab.modules"],
  ["themes", "settings.tab.themes"],
  ["plugins", "settings.tab.plugins"],
  ["commands", "settings.tab.commands"],
  ["notifications", "settings.tab.notifications"],
  ["agents", "settings.tab.agents"],
  ["knowledge", "settings.tab.knowledge"],
  ["sync", "settings.tab.sync"],
  ["update", "settings.tab.update"],
];

/** Açık Dockview panelleri; `@` modunda ve genel aramada kullanılır. */
export function panelItems(ctx: PaletteContext): PaletteItem[] {
  const { t } = ctx;
  return ctx.workspace.listPanels().map((p) => ({
    id: `panel:${p.id}`,
    title: MODULE_MAP[p.component] ? moduleTitle(t, MODULE_MAP[p.component]) : p.title,
    subtitle: p.component === "terminal" ? "Terminal" : p.component,
    group: t("pal.group.openPanels"),
    icon: p.component === "terminal" ? SquareTerminal : PanelTop,
    run: () => ctx.workspace.focusPanel(p.id),
  }));
}

/** Çekirdeğin kendi komutları: modül aç/kapat, terminal, çalışma alanı, ayarlar, tema, eklentiler. */
export function coreItems(ctx: PaletteContext): PaletteItem[] {
  const { t, workspace: ws, settings } = ctx;
  const items: PaletteItem[] = [];

  for (const m of MODULES) {
    if (!hasConnection(settings, m.requires)) continue;
    const open = ws.isModuleOpen(m.id);
    items.push({
      id: `module:${m.id}`,
      title: t(open ? "pal.close" : "pal.open", { name: moduleTitle(t, m) }),
      subtitle: moduleDesc(t, m),
      keywords: ["panel", "modül", m.id],
      group: t("pal.group.panels"),
      icon: m.icon,
      run: () => ws.toggleModule(m.id),
    });
  }

  for (const p of settings.terminal_presets) {
    items.push({
      id: `preset:${p.id}`,
      title: t("pal.newSession", { name: p.title }),
      subtitle: presetDesc(t, p),
      keywords: ["terminal", "oturum", p.kind],
      group: "Terminal",
      icon: Play,
      run: () => ws.openTerminal({ title: p.title, initCmd: p.initCmd, kind: p.kind }),
    });
  }
  items.push({
    id: "terminal:new",
    title: t("pal.newTerminal"),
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
      group: t("pal.group.quick"),
      icon: Zap,
      run: () => ws.runInTerminal(a.cmd),
    });
  }

  for (const w of ws.workspaces) {
    items.push({
      id: `workspace:${w.id}`,
      title: t("pal.loadWs", { name: w.name }),
      keywords: ["düzen", "layout"],
      group: t("pal.group.ws"),
      icon: Layers,
      run: () => ws.loadSavedWorkspace(w.id),
    });
  }
  items.push(
    {
      id: "layout:restore-closed",
      title: t("pal.restore"),
      keywords: ["geri", "kapanan", "restore"],
      group: t("pal.group.ws"),
      icon: Undo2,
      run: () => {
        ws.restoreClosedPanel();
      },
    },
    {
      id: "layout:reset",
      title: t("pal.reset"),
      keywords: ["layout", "varsayılan"],
      group: t("pal.group.ws"),
      icon: RotateCcw,
      run: () => ws.resetLayout(),
    },
    {
      id: "agents:setup",
      title: t("pal.connectAgents"),
      keywords: ["claude", "codex", "agy", "mcp"],
      group: t("pal.group.agents"),
      icon: Wrench,
      run: () => ws.openAgentSetup(),
    },
  );

  items.push(
    {
      id: "lsp:restart",
      title: t("pal.lspRestart"),
      subtitle: t("pal.lspRestart.sub"),
      keywords: ["lsp", "language server", "dil sunucusu", "restart"],
      group: t("pal.group.lsp"),
      icon: RotateCcw,
      run: () => {
        const all = getServerStatuses();
        const broken = all.filter((s) => s.state === "crashed" || s.state === "error");
        for (const s of broken.length > 0 ? broken : all) lspActions.restart(s.key);
      },
    },
    {
      id: "lsp:problems",
      title: t("pal.problems"),
      keywords: ["problems", "tanılama", "hata", "uyarı", "lsp"],
      group: t("pal.group.lsp"),
      icon: AlertTriangle,
      run: () => {
        if (!ws.isModuleOpen("problems")) ws.toggleModule("problems");
      },
    },
  );

  for (const [tab, label] of SETTINGS_TABS) {
    items.push({
      id: `settings:${tab}`,
      title: t("pal.settings", { name: t(label) }),
      keywords: ["ayar", "settings"],
      group: t("pal.group.settings"),
      icon: Settings,
      run: () => ws.openSettings(tab),
    });
  }

  for (const th of ctx.themes) {
    const active = (settings.theme_id ?? "deep-navy") === th.id;
    if (active) continue;
    items.push({
      id: `theme:${th.id}`,
      title: t("pal.theme", { name: th.name }),
      subtitle: th.description,
      keywords: ["renk", "görünüm", "theme"],
      group: t("pal.group.theme"),
      icon: Palette,
      run: async () => {
        const { terminal: _drop, ...keep } = settings.theme_overrides ?? {};
        await ctx.saveSettings({ ...settings, theme_id: th.id, theme_overrides: keep });
      },
    });
  }

  for (const pl of ctx.plugins) {
    items.push({
      id: `plugin:${pl.id}`,
      title: t("pal.plugin", { name: pl.name }),
      keywords: ["plugin"],
      group: t("pal.group.plugins"),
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
          group: c.group ?? moduleTitle(ctx.t, m),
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
