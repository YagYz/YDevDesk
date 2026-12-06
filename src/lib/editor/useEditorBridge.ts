import { useEffect, useRef } from "react";
import type { DockviewApi } from "dockview-react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { useSettings } from "../../context/SettingsContext";
import type { WorkspaceActions } from "../../context/WorkspaceContext";
import { pushRecent } from "../../modules/explorer/treeModel.ts";
import { setEditorBridge } from "./commands.ts";
import { requestNewFile, setExplorerRoot } from "./explorerStore.ts";

/** `editorCommands`'ı Workspace'e (Dockview + ayarlar) bağlar; Workspace içinde bir kez çağrılır. */
export function useEditorBridge(getApi: () => DockviewApi | null, actions: WorkspaceActions) {
  const { settings, saveSettings } = useSettings();
  const ref = useRef({ settings, saveSettings, actions, getApi });
  ref.current = { settings, saveSettings, actions, getApi };

  useEffect(() => {
    const ensureExplorer = () => {
      const a = ref.current.actions;
      if (!a.isModuleOpen("explorer")) a.toggleModule("explorer");
      else a.focusPanel("explorer");
    };
    const applyRoot = (root: string) => {
      setExplorerRoot(root);
      const { settings: s, saveSettings: save } = ref.current;
      void save({ ...s, recent_folders: pushRecent(s.recent_folders ?? [], root) }).catch(console.error);
      ensureExplorer();
    };
    setEditorBridge({
      openFolder: async () => {
        const sel = await openDialog({ directory: true, multiple: false });
        if (typeof sel === "string" && sel) applyRoot(sel);
      },
      openRecent: applyRoot,
      newFile: () => {
        ensureExplorer();
        requestNewFile();
      },
      activePanelId: () => ref.current.getApi()?.activePanel?.id ?? null,
      recentFolders: () => ref.current.settings.recent_folders ?? [],
    });
    return () => setEditorBridge(null);
  }, []);
}
