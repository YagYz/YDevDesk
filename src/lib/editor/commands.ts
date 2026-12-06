import { allEditors, getEditor } from "./editorRegistry.ts";

/**
 * Menü komutlarının çağırdığı ince sarmalayıcı. Gerçek işler `useEditorBridge` (Workspace içinde)
 * tarafından bağlanır; köprü kurulmadan önce komutlar sessizce hiçbir şey yapmaz.
 */
export type EditorBridge = {
  openFolder: () => Promise<void>;
  openRecent: (root: string) => void;
  newFile: () => void;
  activePanelId: () => string | null;
  recentFolders: () => string[];
};

let bridge: EditorBridge | null = null;

export function setEditorBridge(b: EditorBridge | null) {
  bridge = b;
}

export const editorCommands = {
  /** Klasör seçtirir; Explorer yoksa açar. */
  async openFolder(): Promise<void> {
    await bridge?.openFolder();
  },
  /** Son klasörlerden birini açar; Explorer yoksa açar. */
  openRecent(root: string): void {
    bridge?.openRecent(root);
  },
  /** Explorer'da (gerekirse açarak) seçili klasörde satır içi "yeni dosya" başlatır. */
  newFile(): void {
    bridge?.newFile();
  },
  /** Etkin editör panelini kaydeder (etkin panel editör değilse hiçbir şey yapmaz). */
  async save(): Promise<void> {
    const id = bridge?.activePanelId();
    if (id) await getEditor(id)?.save();
  },
  async saveAll(): Promise<void> {
    for (const [, h] of allEditors()) if (h.isDirty()) await h.save();
  },
  /** Etkin editör sekmesini kapatır (kirliyse onay sorar). */
  closeTab(): void {
    const id = bridge?.activePanelId();
    if (id) getEditor(id)?.requestClose();
  },
  recentFolders(): string[] {
    return bridge?.recentFolders() ?? [];
  },
};
