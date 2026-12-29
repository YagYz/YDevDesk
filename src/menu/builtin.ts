import type { TKey } from "../i18n/index.ts";
import type { MenuGroup, MenuItem } from "./model.ts";

export type MenuBuildContext = {
  modules: { id: string; title: string; open: boolean }[];
  presets: { id: string; title: string; bypass: boolean }[];
  workspaces: { id: string; name: string }[];
  recentFolders: string[];
  isMac: boolean;
};

let sepSeq = 0;
const sep = (): MenuItem => ({ id: `sep:${++sepSeq}`, separator: true });
const item = (id: string, labelKey: TKey, accelerator?: string, extra?: Partial<MenuItem>): MenuItem => ({
  id,
  labelKey,
  command: id,
  accelerator,
  ...extra,
});

/** Yerleşik menü grupları. Komut kimlikleri `useMenuModel` içinde işlevlere bağlanır. */
export function buildMenuGroups(ctx: MenuBuildContext): MenuGroup[] {
  sepSeq = 0;
  const { isMac } = ctx;

  const recent: MenuItem[] =
    ctx.recentFolders.length === 0
      ? [{ id: "file.noRecent", labelKey: "menu.file.noRecent" }]
      : ctx.recentFolders.map((p) => ({ id: `file.openRecent:${p}`, label: p, command: `file.openRecent:${p}` }));

  const fileTail: MenuItem[] = isMac
    ? []
    : [sep(), item("app.settings", "menu.app.settings", "CmdOrCtrl+,"), item("app.quit", "menu.app.quit", "Alt+F4", { displayOnly: true })];

  const groups: MenuGroup[] = [];

  if (isMac) {
    groups.push({
      id: "app",
      labelKey: "menu.app",
      order: 0,
      items: [
        item("help.about", "menu.help.about"),
        sep(),
        item("app.settings", "menu.app.settings", "CmdOrCtrl+,"),
        sep(),
        item("app.quit", "menu.app.quit", "CmdOrCtrl+Q", { displayOnly: true }),
      ],
    });
  }

  groups.push(
    {
      id: "file",
      labelKey: "menu.file",
      order: 10,
      items: [
        item("file.openFolder", "menu.file.openFolder", "CmdOrCtrl+O"),
        { id: "file.recent", labelKey: "menu.file.recent", submenu: recent },
        sep(),
        item("file.newFile", "menu.file.newFile", "CmdOrCtrl+N"),
        item("file.save", "menu.file.save", "CmdOrCtrl+S"),
        item("file.saveAll", "menu.file.saveAll", "CmdOrCtrl+Shift+S"),
        item("file.closeTab", "menu.file.closeTab", "CmdOrCtrl+W"),
        ...fileTail,
      ],
    },
    {
      id: "edit",
      labelKey: "menu.edit",
      order: 20,
      items: [
        item("edit.undo", "menu.edit.undo", "CmdOrCtrl+Z", { native: "undo", displayOnly: true }),
        item("edit.redo", "menu.edit.redo", isMac ? "CmdOrCtrl+Shift+Z" : "CmdOrCtrl+Y", { native: "redo", displayOnly: true }),
        sep(),
        item("edit.cut", "menu.edit.cut", "CmdOrCtrl+X", { native: "cut", displayOnly: true }),
        item("edit.copy", "menu.edit.copy", "CmdOrCtrl+C", { native: "copy", displayOnly: true }),
        item("edit.paste", "menu.edit.paste", "CmdOrCtrl+V", { native: "paste", displayOnly: true }),
        item("edit.selectAll", "menu.edit.selectAll", "CmdOrCtrl+A", { native: "selectAll", displayOnly: true }),
        sep(),
        item("edit.find", "menu.edit.find", "CmdOrCtrl+F", { displayOnly: true }),
        item("edit.replace", "menu.edit.replace", isMac ? "CmdOrCtrl+Alt+F" : "CmdOrCtrl+H", { displayOnly: true }),
      ],
    },
    {
      id: "view",
      labelKey: "menu.view",
      order: 30,
      items: [
        {
          id: "view.modules",
          labelKey: "menu.view.modules",
          submenu: ctx.modules.map((m) => ({
            id: `view.module:${m.id}`,
            label: m.open ? `✓ ${m.title}` : m.title,
            command: `view.module:${m.id}`,
          })),
        },
        {
          id: "view.workspaces",
          labelKey: "menu.view.workspaces",
          submenu:
            ctx.workspaces.length === 0
              ? [{ id: "view.noWorkspaces", labelKey: "menu.view.noWorkspaces" }]
              : ctx.workspaces.map((w) => ({ id: `view.workspace:${w.id}`, label: w.name, command: `view.workspace:${w.id}` })),
        },
        sep(),
        item("view.palette", "menu.view.palette", "CmdOrCtrl+Shift+P", { displayOnly: true }),
        item("terminal.zoomIn", "keys.zoomIn", "CmdOrCtrl++", { displayOnly: true }),
        item("terminal.zoomOut", "keys.zoomOut", "CmdOrCtrl+-", { displayOnly: true }),
        item("terminal.zoomReset", "keys.zoomReset", "CmdOrCtrl+0", { displayOnly: true }),
        sep(),
        item("view.resetLayout", "menu.view.resetLayout"),
        item("view.fullscreen", "menu.view.fullscreen", isMac ? "Ctrl+Cmd+F" : "F11"),
      ],
    },
    {
      id: "session",
      labelKey: "menu.session",
      order: 40,
      items: [
        ...ctx.presets.map((p) => ({ id: `session.new:${p.id}`, label: p.title, command: `session.new:${p.id}` })),
        ...(ctx.presets.some((p) => p.bypass)
          ? [
              sep(),
              {
                id: "session.bypass",
                labelKey: "menu.session.bypass" as TKey,
                submenu: ctx.presets
                  .filter((p) => p.bypass)
                  .map((p) => ({ id: `session.newBypass:${p.id}`, label: p.title, command: `session.newBypass:${p.id}` })),
              },
            ]
          : []),
        sep(),
        item("session.agentSetup", "menu.session.agentSetup"),
      ],
    },
    {
      id: "help",
      labelKey: "menu.help",
      order: 50,
      items: [
        item("help.update", "menu.help.update"),
        item("help.releaseNotes", "menu.help.releaseNotes"),
        ...(isMac ? [] : [sep(), item("help.about", "menu.help.about")]),
      ],
    },
  );

  return groups;
}
