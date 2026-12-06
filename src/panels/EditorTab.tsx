import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import type { IDockviewPanelHeaderProps } from "dockview-react";
import { Modal } from "../components/Modal";
import { useT } from "../i18n/useT";
import { getEditor, subscribeCloseRequests } from "../lib/editor/editorRegistry";

/** Editör sekmesi: kirli dosya kapatılırken Kaydet / Kaydetme / İptal sorar. */
export default function EditorTab({ api }: IDockviewPanelHeaderProps) {
  const t = useT();
  const [title, setTitle] = useState(api.title ?? "");
  const [ask, setAsk] = useState(false);

  useEffect(() => {
    setTitle(api.title ?? "");
    const d = api.onDidTitleChange((e) => setTitle(e.title));
    return () => d.dispose();
  }, [api]);

  const attemptClose = () => {
    if (getEditor(api.id)?.isDirty()) setAsk(true);
    else api.close();
  };

  useEffect(() => subscribeCloseRequests((id) => id === api.id && attemptClose()), [api]);

  const btn = "px-3 py-1.5 rounded-lg text-xs border border-[var(--border-glow)] hover:bg-[var(--surface-raised)]";

  return (
    <div className="dv-default-tab" onAuxClick={(e) => e.button === 1 && attemptClose()}>
      <span className="dv-default-tab-content">{title}</span>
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
          <Modal title={t("editor.closeDirty.title")} onClose={() => setAsk(false)} width={420}>
            <p className="text-xs break-words">{t("editor.closeDirty.body", { name: title.replace(/^● /, "") })}</p>
            <div className="flex justify-end gap-2 mt-4">
              <button className={btn} onClick={() => setAsk(false)}>
                {t("editor.cancel")}
              </button>
              <button
                className={btn}
                onClick={() => {
                  setAsk(false);
                  api.close();
                }}
              >
                {t("editor.closeDirty.discard")}
              </button>
              <button
                autoFocus
                className="px-3 py-1.5 rounded-lg text-xs bg-[var(--accent)] text-black font-semibold hover:brightness-110"
                onClick={async () => {
                  setAsk(false);
                  if (await getEditor(api.id)?.save()) api.close();
                }}
              >
                {t("editor.save")}
              </button>
            </div>
          </Modal>,
          document.body,
        )}
    </div>
  );
}
