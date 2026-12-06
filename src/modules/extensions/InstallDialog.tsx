import { Modal } from "../../components/Modal";
import { useT } from "../../i18n/useT";

export type InstallRequest = { title: string; command: string; description?: string };

/** Kurulum komutunu aynen gösterir; yalnızca onaylanınca (görünür terminalde) çalıştırılır. */
export function InstallDialog({ req, onCancel, onConfirm }: { req: InstallRequest; onCancel: () => void; onConfirm: (req: InstallRequest) => void }) {
  const t = useT();
  return (
    <Modal title={req.title} onClose={onCancel} width={460}>
      <p className="text-xs text-[var(--txt-muted)] break-words">{t("lsp.installDialog.body")}</p>
      {req.description && <p className="text-xs mt-2 break-words">{req.description}</p>}
      <pre className="mt-2 p-2 rounded-lg text-[11px] font-mono whitespace-pre-wrap break-all bg-[var(--surface-raised)] border border-[var(--border)] text-[var(--txt-main)]">
        {req.command}
      </pre>
      <p className="text-[11px] text-[var(--txt-dim)] mt-2">{t("lsp.installDialog.after")}</p>
      <div className="flex justify-end gap-2 mt-4">
        <button className="px-3 py-1.5 rounded-lg text-xs border border-[var(--border-glow)] hover:bg-[var(--surface-raised)]" onClick={onCancel}>
          {t("editor.cancel")}
        </button>
        <button className="px-3 py-1.5 rounded-lg text-xs bg-[var(--accent)] text-black font-semibold hover:brightness-110" onClick={() => onConfirm(req)}>
          {t("lsp.installDialog.run")}
        </button>
      </div>
    </Modal>
  );
}
