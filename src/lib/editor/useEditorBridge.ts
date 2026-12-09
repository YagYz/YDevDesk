import { useEffect, useRef } from "react";
import type { DockviewApi } from "dockview-react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { useSettings } from "../../context/SettingsContext";
import type { WorkspaceActions } from "../../context/WorkspaceContext";
import { pushRecent } from "../../modules/explorer/treeModel.ts";
import { setEditorBridge } from "./commands.ts";
import { requestNewFile, setExplorerRoot } from "./explorerStore.ts";
import { droppedPaths, hasExternalFiles, splitPath } from "./fileDrop.ts";
import { api } from "../tauri";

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

  // Dışarıdan dosya/klasör sürükle-bırak: klasör → Explorer kökü; dosya → üst klasörü Explorer'da açılır, dosya yeni sekmede.
  useEffect(() => {
    const onOver = (e: DragEvent) => {
      if (!hasExternalFiles(e.dataTransfer)) return;
      e.preventDefault(); // aksi halde WebView dosyaya "gider"
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    };
    const onDrop = async (e: DragEvent) => {
      if (!hasExternalFiles(e.dataTransfer)) return;
      e.preventDefault();
      const paths = droppedPaths(e.dataTransfer!);
      if (paths.length === 0) {
        console.warn("Bırakılan dosyanın yolu alınamadı (WebView yol vermiyor).");
        return;
      }
      try {
        const kinds = await Promise.all(paths.map((p) => api.classifyPath(p)));
        const dir = paths.find((_, i) => kinds[i] === "dir");
        const files = paths.filter((_, i) => kinds[i] === "file").slice(0, 10);
        const first = files.map(splitPath).find((x) => x !== null) ?? null;
        const root = dir ?? first?.root;
        if (root) {
          setExplorerRoot(root);
          const { settings: s, saveSettings: save } = ref.current;
          void save({ ...s, recent_folders: pushRecent(s.recent_folders ?? [], root) }).catch(console.error);
          const a = ref.current.actions;
          if (!a.isModuleOpen("explorer")) a.toggleModule("explorer");
          else a.focusPanel("explorer");
        }
        if (!dir) {
          for (const f of files) {
            const sp = splitPath(f);
            if (sp) ref.current.actions.openFile(sp);
          }
        }
      } catch (err) {
        console.error("Sürükle-bırak açılamadı:", err);
      }
    };
    window.addEventListener("dragover", onOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("drop", onDrop);
    };
  }, []);
}
