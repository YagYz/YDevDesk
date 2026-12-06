import { Modal } from "./Modal";
import { useT } from "../i18n/useT";
import { lspActions } from "../lib/lsp/actions";
import { usePendingTrust } from "../lib/lsp/stores";

/** Bekleyen ilk güven isteğini gösterir. Workspace'te tek yerde bağlanır: `<LspTrustPrompt />`. */
export function LspTrustPrompt() {
  const t = useT();
  const pending = usePendingTrust();
  const p = pending[0];
  if (!p) return null;
  const full = [p.command, ...p.args].join(" ");
  const row = (label: string, value: string, mono = false) => (
    <div className="flex gap-2 text-xs">
      <span className="w-20 shrink-0 text-[var(--txt-dim)]">{label}</span>
      <span className={`min-w-0 break-all ${mono ? "font-mono" : ""}`}>{value}</span>
    </div>
  );
  return (
    <Modal title={`${t("lsp.trust.title")}${pending.length > 1 ? ` (+${pending.length - 1})` : ""}`} onClose={() => lspActions.denyTrust(p.id)} width={480}>
      <p className="text-xs break-words">{t("lsp.trust.body", { name: p.extName || p.extId, command: p.command })}</p>
      <div className="mt-3 flex flex-col gap-1.5">
        {row(t("lsp.trust.ext"), p.extName || p.extId)}
        {row(t("lsp.trust.author"), p.author || "—")}
        {row(t("lsp.trust.server"), p.serverId)}
        {row(t("lsp.trust.root"), p.root, true)}
      </div>
      <div className="text-[10px] uppercase tracking-wider text-[var(--txt-dim)] mt-3 mb-1">{t("lsp.trust.command")}</div>
      <pre className="p-2 rounded-lg text-[11px] font-mono whitespace-pre-wrap break-all bg-[var(--surface-raised)] border border-[var(--border)]">{full}</pre>
      <p className="text-[11px] text-[var(--warn)] mt-2">{t("lsp.trust.warning")}</p>
      <div className="flex justify-end gap-2 mt-4">
        <button className="px-3 py-1.5 rounded-lg text-xs border border-[var(--border-glow)] hover:bg-[var(--surface-raised)]" onClick={() => lspActions.denyTrust(p.id)}>
          {t("lsp.trust.deny")}
        </button>
        <button className="px-3 py-1.5 rounded-lg text-xs bg-[var(--accent)] text-black font-semibold hover:brightness-110" onClick={() => lspActions.grantTrust(p.id)}>
          {t("lsp.trust.grant")}
        </button>
      </div>
    </Modal>
  );
}
