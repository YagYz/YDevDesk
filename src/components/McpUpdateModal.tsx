import { useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { api } from "../lib/tauri";
import { Modal } from "./Modal";
import type { AgentApplyResult, AgentPreview } from "../types";

const AGENT_NAMES: Record<string, string> = { claude: "Claude Code", codex: "Codex", agy: "Antigravity" };

const ACTION: Record<string, string> = { add: "eklenecek", update: "güncellenecek" };

/** Açılışta: kurulu ajanlarda YDevDesk MCP kaydı / kural bloğu eksik ya da eskiyse kullanıcıya sorar ve günceller. */
export function McpUpdateModal({ drift, onClose }: { drift: AgentPreview[]; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<AgentApplyResult[] | null>(null);
  const [error, setError] = useState("");

  const apply = async () => {
    setBusy(true);
    setError("");
    try {
      setResults(await api.agentSetupApply(drift.map((d) => d.id)));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const allOk = results?.every((r) => r.ok) ?? false;

  return (
    <Modal title="Ajan entegrasyonu güncellemesi" onClose={busy ? () => {} : onClose} width={500}>
      <div className="space-y-3 text-xs">
        <p className="text-[var(--txt-muted)]">
          YDevDesk'in ajanlarla tam çalışması (iş devri, bilgi ağı) için aşağıdaki ajanlarda YDevDesk MCP kaydının
          güncellenmesi gerekiyor. Yalnızca YDevDesk'e ait işaretli kayıtlar değişir; diğer ayarlarınıza dokunulmaz.
        </p>

        <div className="space-y-1.5">
          {drift.map((d) => {
            const r = results?.find((x) => x.id === d.id);
            return (
              <div key={d.id} className="rounded-lg border border-[var(--border)] px-2.5 py-2 space-y-0.5">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-[var(--txt-main)]">{AGENT_NAMES[d.id] ?? d.id}</span>
                  {r && (
                    <span className={`text-[10px] font-mono ${r.ok ? "text-[var(--ok)]" : "text-[var(--err)]"}`}>
                      {r.ok ? "güncellendi" : "hata"}
                    </span>
                  )}
                </div>
                {ACTION[d.mcp_action] && (
                  <div className="text-[10px] font-mono text-[var(--txt-dim)] truncate" title={d.mcp_target}>
                    MCP {ACTION[d.mcp_action]}: {d.mcp_target}
                  </div>
                )}
                {ACTION[d.rules_action] && (
                  <div className="text-[10px] font-mono text-[var(--txt-dim)] truncate" title={d.rules_path}>
                    Kurallar {ACTION[d.rules_action]}: {d.rules_path}
                  </div>
                )}
                {r && !r.ok && <div className="text-[10px] text-[var(--err)] whitespace-pre-wrap">{r.message}</div>}
              </div>
            );
          })}
        </div>

        {error && <div className="text-[11px] text-[var(--err)] font-mono">{error}</div>}
        {allOk && (
          <div className="text-[11px] text-[var(--ok)]">
            Tamam. Açık ajan oturumlarının yeni kaydı görmesi için onları yeniden başlatın.
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border)]">
          {results ? (
            <button
              type="button"
              onClick={onClose}
              className="px-2.5 py-1 rounded text-xs font-mono border border-[var(--border)] text-[var(--txt-main)] hover:bg-[var(--surface-raised)]"
            >
              kapat
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={onClose}
                className="px-2.5 py-1 rounded text-xs font-mono text-[var(--txt-muted)] hover:text-[var(--txt-main)] hover:bg-[var(--surface-raised)] disabled:opacity-50"
              >
                şimdi değil
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={apply}
                className="px-2.5 py-1 rounded text-xs font-mono border border-[var(--accent)]/50 text-[var(--accent)] hover:bg-[var(--accent)]/10 disabled:opacity-50"
              >
                {busy ? <Loader2 className="w-3 h-3 animate-spin inline mr-1" /> : <RefreshCw className="w-3 h-3 inline mr-1" />}
                güncelle
              </button>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
