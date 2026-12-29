import { moduleTitle } from "../i18n/labels";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import type { IDockviewPanelHeaderProps } from "dockview-react";
import { Modal } from "../components/Modal";
import { useT } from "../i18n/useT";
import type { TerminalParams } from "../types";
import { MODULE_MAP, TERMINAL_COMPONENT } from "./registry";

/**
 * Varsayılan sekme (dockview'ın kendisiyle aynı görünüm). Fark: açık bir AI ajan terminali
 * kapatılırken (X veya orta tık) önce onay sorulur; yanlışlıkla oturum kaybı olmasın.
 */
export default function DefaultTab({ api, params }: IDockviewPanelHeaderProps<TerminalParams>) {
  const t = useT();
  const [title, setTitle] = useState(api.title ?? "");
  const [ask, setAsk] = useState(false);

  useEffect(() => {
    setTitle(api.title ?? "");
    const d = api.onDidTitleChange((e) => setTitle(e.title));
    return () => d.dispose();
  }, [api]);

  // Modül adı kayıtlı düzendeki başlıktan değil sözlükten gelir: dil değişince açık sekmeler de değişir.
  const mod = MODULE_MAP[api.component];
  const shown = mod ? moduleTitle(t, mod) : title;

  const needsConfirm = api.component === TERMINAL_COMPONENT && params?.kind === "agent";
  const attemptClose = () => {
    if (needsConfirm) setAsk(true);
    else api.close();
  };

  const btn = "px-3 py-1.5 rounded-lg text-xs border border-[var(--border-glow)] hover:bg-[var(--surface-raised)]";

  return (
    <div className="dv-default-tab" onAuxClick={(e) => e.button === 1 && attemptClose()}>
      <span className="dv-default-tab-content">{shown}</span>
      <div
        className="dv-default-tab-action"
        onPointerDown={(e) => e.preventDefault()}
        onClick={(e) => {
          e.stopPropagation();
          attemptClose();
        }}
      >
        <X className="w-3 h-3" />
      </div>
      {ask &&
        createPortal(
          <Modal title={t("tab.closeAgent.title")} onClose={() => setAsk(false)} width={420}>
            <p className="text-xs break-words">{t("tab.closeAgent.body", { name: title })}</p>
            <div className="flex justify-end gap-2 mt-4">
              <button autoFocus className={btn} onClick={() => setAsk(false)}>
                {t("editor.cancel")}
              </button>
              <button
                className="px-3 py-1.5 rounded-lg text-xs bg-red-500/80 text-white font-semibold hover:brightness-110"
                onClick={() => {
                  setAsk(false);
                  api.close();
                }}
              >
                {t("tab.closeAgent.confirm")}
              </button>
            </div>
          </Modal>,
          document.body,
        )}
    </div>
  );
}
