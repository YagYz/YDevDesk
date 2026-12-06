import { useEffect, useRef } from "react";
import { useSettings } from "../../context/SettingsContext";
import { useWorkspace } from "../../context/WorkspaceContext";
import { getExplorerRoot } from "../editor/explorerStore";
import { initLspRegistry, reconcile } from "./registry";
import { requestReveal } from "./reveal";

const norm = (p: string) => p.replace(/\\/g, "/");

/** React bağlamlarını (ayarlar, çalışma alanı) LSP kayıt defterine bağlar; ayrıca eklenti değişimlerinde sunucuları uzlaştırır. */
export function LspBridge() {
  const { settings, saveSettings, extensions } = useSettings();
  const ws = useWorkspace();
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const saveRef = useRef(saveSettings);
  saveRef.current = saveSettings;
  const wsRef = useRef(ws);
  wsRef.current = ws;

  useEffect(
    () =>
      initLspRegistry({
        getSettings: () => settingsRef.current,
        saveSettings: (s) => saveRef.current(s),
        openFileAt: (absPath, line, column) => {
          const root = getExplorerRoot();
          if (!root) return false;
          const abs = norm(absPath);
          const base = norm(root).replace(/\/$/, "");
          if (!abs.startsWith(`${base}/`)) return false; // açılan klasörün dışındaki dosyalar açılmaz
          wsRef.current.openFile({ root, rel: abs.slice(base.length + 1) });
          if (line) requestReveal({ file: abs, line, column: column ?? 1 });
          return true;
        },
      }),
    [],
  );

  // Eklenti açma/kapama ya da kurulum/yenileme (liste değişimi) olunca sunucuları uzlaştır ve açık dosyaları yeniden eşle
  const disabledKey = (settings.disabled_extensions ?? []).join("|");
  const extKey = extensions.map((e) => `${e.id}@${e.version}`).join("|");
  useEffect(() => {
    void reconcile();
  }, [disabledKey, extKey]);

  return null;
}
