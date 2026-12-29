import { moduleTitle } from "../i18n/labels";
import { useT } from "../i18n/useT";
import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { api } from "../lib/tauri";
import { bypassCommand } from "../lib/bypass";
import { hasConnection } from "../lib/settings";
import { isMac } from "../lib/platform";
import { MODULES } from "../panels/registry";
import { useSettings } from "../context/SettingsContext";
import { useWorkspace } from "../context/WorkspaceContext";
import { CommandRegistry } from "./commands";
import { EDITOR_ACTION_EVENT } from "./events";
import { editorCommands } from "../lib/editor/commands";
import { buildMenuGroups } from "./builtin";
import { applyKeybindings } from "./keybindings";
import { terminalManager } from "../lib/terminalManager";
import type { MenuGroup, NativeRole } from "./model";

type MenuContextValue = { groups: MenuGroup[]; registry: CommandRegistry };

const MenuContext = createContext<MenuContextValue | null>(null);

export function useMenu(): MenuContextValue {
  const v = useContext(MenuContext);
  if (!v) throw new Error("useMenu yalnızca MenuProvider içinde kullanılabilir");
  return v;
}

const NATIVE_COMMANDS: Record<NativeRole, string> = {
  undo: "undo",
  redo: "redo",
  cut: "cut",
  copy: "copy",
  paste: "paste",
  selectAll: "selectAll",
};

/**
 * Menü modelini ve komut kayıt defterini üretir. Komutlar çekirdek eylemlere (Workspace, ayarlar)
 * bağlanır; `file.*` komutları editör tarafından `registry.register` ile eklenir.
 */
export function MenuProvider({ children }: { children: ReactNode }) {
  const t = useT();
  const ws = useWorkspace();
  const { settings } = useSettings();
  const registry = useMemo(() => new CommandRegistry(), []);

  const recentFolders = useMemo(
    () => (settings.recent_folders ?? []).slice(0, 10),
    [settings],
  );

  const groups = useMemo(
    () =>
      applyKeybindings(buildMenuGroups({
        isMac,
        modules: MODULES.filter((m) => !settings.disabled_modules.includes(m.id) && hasConnection(settings, m.requires)).map((m) => ({
          id: m.id,
          title: moduleTitle(t, m),
          open: ws.isModuleOpen(m.id),
        })),
        presets: settings.terminal_presets.map((p) => ({ id: p.id, title: p.title, bypass: bypassCommand(p.initCmd) !== null })),
        workspaces: ws.workspaces.map((w) => ({ id: w.id, name: w.name })),
        recentFolders,
      }), settings.keybindings ?? {}, isMac),
    [settings, ws, recentFolders, t],
  );

  // Komutlar her güncellemede en yeni bağlama göre yeniden kaydedilir.
  const wsRef = useRef(ws);
  wsRef.current = ws;
  useEffect(() => {
    const w = () => wsRef.current;
    registry.register("app.settings", () => w().openSettings("connections"));
    registry.register("app.quit", () => api.windowClose());
    registry.register("help.update", () => w().openSettings("update"));
    registry.register("help.releaseNotes", () => w().openReleaseNotes());
    registry.register("help.about", () => w().openSettings("update"));
    registry.register("view.palette", () => w().toggleOmniBar());
    registry.register("terminal.zoomIn", () => terminalManager.zoomBy(1));
    registry.register("terminal.zoomOut", () => terminalManager.zoomBy(-1));
    registry.register("terminal.zoomReset", () => terminalManager.zoomBy(0));
    registry.register("terminal.copy", () => terminalManager.copySelection());
    registry.register("panel.next", () => w().switchTab(1));
    registry.register("panel.prev", () => w().switchTab(-1));
    registry.register("panel.reopenClosed", () => void w().restoreClosedPanel());
    registry.register("view.resetLayout", () => w().resetLayout());
    registry.register("view.fullscreen", async () => {
      const win = getCurrentWindow();
      await win.setFullscreen(!(await win.isFullscreen()));
    });
    registry.register("session.agentSetup", () => w().openAgentSetup());
    for (const m of MODULES) registry.register(`view.module:${m.id}`, () => w().toggleModule(m.id));
    for (const sw of ws.workspaces) registry.register(`view.workspace:${sw.id}`, () => w().loadSavedWorkspace(sw.id));
    for (const p of settings.terminal_presets) {
      registry.register(`session.new:${p.id}`, () => w().openTerminal({ title: p.title, initCmd: p.initCmd, kind: p.kind }));
      const bypass = bypassCommand(p.initCmd);
      if (bypass) {
        registry.register(`session.newBypass:${p.id}`, () => w().openTerminal({ title: `${p.title} (Bypass)`, initCmd: bypass, kind: p.kind }));
      }
    }
    for (const [role, cmd] of Object.entries(NATIVE_COMMANDS)) {
      registry.register(`edit.${role}`, () => void document.execCommand(cmd));
    }
    registry.register("file.openFolder", () => editorCommands.openFolder());
    registry.register("file.newFile", () => editorCommands.newFile());
    registry.register("file.save", () => editorCommands.save());
    registry.register("file.saveAll", () => editorCommands.saveAll());
    registry.register("file.closeTab", () => editorCommands.closeTab());
    for (const folder of recentFolders) registry.register(`file.openRecent:${folder}`, () => editorCommands.openRecent(folder));
    registry.register("edit.find", () => void window.dispatchEvent(new CustomEvent(EDITOR_ACTION_EVENT, { detail: "find" })));
    registry.register("edit.replace", () => void window.dispatchEvent(new CustomEvent(EDITOR_ACTION_EVENT, { detail: "replace" })));
  }, [registry, ws.workspaces, settings.terminal_presets, recentFolders]);

  const value = useMemo(() => ({ groups, registry }), [groups, registry]);
  return <MenuContext.Provider value={value}>{children}</MenuContext.Provider>;
}
