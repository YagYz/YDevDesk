import { useCallback, useEffect, useState } from "react";
import { FolderOpen, RefreshCw } from "lucide-react";
import { api } from "../lib/tauri";

/** Komut paletine dışarıdan eklenen komutlar (`~/.config/ydevdesk/commands/*.json`). */
export function UserCommandsSection() {
  const [count, setCount] = useState<number | null>(null);
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    try {
      setCount((await api.listUserCommands()).length);
    } catch {
      setCount(null);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const openDir = async () => {
    try {
      setNotice(`Komut klasörü: ${await api.openUserCommandsDir()}`);
    } catch (e) {
      setNotice(String(e));
    }
  };

  return (
    <section className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[11px] text-[var(--txt-muted)]">
          Komut paleti — dışarıdan komutlar{count !== null ? ` (${count} yüklü)` : ""}
        </h3>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => void openDir()}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] border border-[var(--border)] bg-[var(--surface-raised)] hover:border-[var(--accent)]/50 cursor-pointer"
          >
            <FolderOpen className="w-3 h-3" /> Klasör
          </button>
          <button
            type="button"
            onClick={() => void refresh()}
            title="Yenile"
            className="p-1.5 rounded-md border border-[var(--border)] bg-[var(--surface-raised)] hover:text-[var(--accent)] cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
          </button>
        </div>
      </div>
      <p className="text-[10px] text-[var(--txt-dim)]">
        <code className="font-mono">~/.config/ydevdesk/commands/*.json</code> içine bir komut nesnesi ya da dizisi bırak; Ctrl+Shift+P paletinde görünür (palet her açılışta okur).
      </p>
      <pre className="text-[10px] font-mono rounded-lg border border-[var(--border)] bg-[var(--bg)] p-2 overflow-x-auto select-text">{`{
  "title": "Deploy",
  "subtitle": "Üretime gönder",
  "keywords": ["yayın", "release"],
  "command": "make deploy",
  "new_terminal": true
}`}</pre>
      {notice && <p className="text-[11px] text-[var(--accent)]">{notice}</p>}
    </section>
  );
}
