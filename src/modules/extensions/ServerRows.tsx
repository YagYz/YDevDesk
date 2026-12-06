import { AlertTriangle, RefreshCw, RotateCcw, Wrench } from "lucide-react";
import { useT } from "../../i18n/useT";
import { lspActions } from "../../lib/lsp/actions";
import { useServerStatuses } from "../../lib/lsp/stores";
import { currentPlatform, installCommandFor, type InstallCmds, type ServerState } from "../../lib/lsp/types";
import type { ExtensionInfo } from "../../types";
import type { InstallRequest } from "./InstallDialog";
import { readServers } from "./libraryModel";

const STATE_CLS: Record<ServerState, string> = {
  stopped: "text-[var(--txt-dim)] border-[var(--border)]",
  missing: "text-[var(--warn)] border-[var(--warn)]/50",
  "missing-requirement": "text-[var(--err)] border-[var(--err)]/50",
  "needs-trust": "text-[var(--warn)] border-[var(--warn)]/50",
  starting: "text-[var(--accent)] border-[var(--accent)]/50",
  running: "text-[var(--ok)] border-[var(--ok)]/50",
  crashed: "text-[var(--err)] border-[var(--err)]/50",
  error: "text-[var(--err)] border-[var(--err)]/50",
};

const smallBtn =
  "flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] border border-[var(--border-glow)] text-[var(--txt-muted)] hover:text-[var(--accent)] hover:bg-[var(--surface-raised)]";

function baseName(p: string): string {
  const parts = p.replace(/\\/g, "/").replace(/\/+$/, "").split("/");
  return parts[parts.length - 1] || p;
}

/**
 * Kurulu bir eklentinin dil sunucusu durumu: rozet, Yeniden başlat/Yeniden dene, eksik sunucu için Kur
 * ve eksik önkoşul (ör. Node.js) için kaybolmayan kırmızı uyarı. `probe[binary] === false` sunucu başlamadan
 * önce yapılan taramada önkoşulun bulunamadığını gösterir.
 */
export function ServerRows({
  ext,
  enabled,
  probe,
  onInstall,
  onRetry,
}: {
  ext: ExtensionInfo;
  enabled: boolean;
  probe: Record<string, boolean>;
  onInstall: (req: InstallRequest) => void;
  onRetry: (extId: string) => void;
}) {
  const t = useT();
  const platform = currentPlatform();
  const statuses = useServerStatuses().filter((s) => s.extId === ext.id);
  const servers = readServers(ext);
  if (servers.length === 0 || !enabled) return null;

  // Önkoşullar: tanımdan (probe sonucu) ve çalışma zamanı durumundan (ServerStatus.missing), ikilisine göre tekil
  const missingReqs = new Map<string, { name: string; binary: string; why?: string; install?: InstallCmds }>();
  for (const s of servers) for (const r of s.requires) if (probe[r.binary] === false) missingReqs.set(r.binary, r);
  for (const st of statuses) for (const r of st.missing ?? []) missingReqs.set(r.binary, r);

  const ask = (title: string, c: InstallCmds | undefined) => {
    const command = installCommandFor(c, platform);
    if (command) onInstall({ title, command, description: c?.description });
  };

  return (
    <div className="mt-1.5 flex flex-col gap-1.5">
      {[...missingReqs.values()].map((r) => {
        const cmd = installCommandFor(r.install, platform);
        return (
          <div key={r.binary} className="rounded-md border border-[var(--err)]/50 bg-[var(--err)]/10 px-2 py-1.5">
            <div className="flex items-start gap-1.5 text-[11px] text-[var(--err)]">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span className="break-words">{t("lsp.requirementMissing", { name: r.name })}</span>
            </div>
            {r.why && <div className="text-[10px] text-[var(--txt-muted)] mt-0.5 break-words">{r.why}</div>}
            {cmd ? (
              <div className="flex items-center gap-2 mt-1">
                <code className="flex-1 min-w-0 text-[10px] font-mono break-all text-[var(--txt-main)]">{cmd}</code>
                <button className={smallBtn} onClick={() => ask(t("lsp.installTitle", { name: r.name }), r.install)}>
                  <Wrench className="w-3 h-3" />
                  {t("lsp.install")}
                </button>
              </div>
            ) : (
              <div className="text-[10px] text-[var(--txt-dim)] mt-1">{t("lsp.noInstallCmd")}</div>
            )}
          </div>
        );
      })}

      {statuses.map((st) => {
        const def = servers.find((s) => s.id === st.serverId);
        const cmd = installCommandFor(def?.install, platform);
        const canRestart = st.state === "running" || st.state === "starting" || st.state === "crashed" || st.state === "error";
        const canRetry = st.state === "missing" || st.state === "missing-requirement" || st.state === "error" || st.state === "stopped";
        return (
          <div key={st.key} className="rounded-md border border-[var(--border)] px-2 py-1.5">
            <div className="flex items-center gap-1.5">
              <span className={`text-[10px] px-1.5 py-0.5 rounded-full border ${STATE_CLS[st.state]}`}>{t(`lsp.state.${st.state}` as never)}</span>
              <span className="text-[10px] font-mono text-[var(--txt-dim)] truncate flex-1 min-w-0" title={st.key}>
                {st.serverId} · {baseName(st.root)}
                {st.restarts > 0 ? ` · ↻${st.restarts}` : ""}
              </span>
              {canRestart && (
                <button className={smallBtn} onClick={() => lspActions.restart(st.key)}>
                  <RotateCcw className="w-3 h-3" />
                  {t("lsp.restart")}
                </button>
              )}
              {canRetry && (
                <button className={smallBtn} onClick={() => onRetry(ext.id)}>
                  <RefreshCw className="w-3 h-3" />
                  {t("lsp.retry")}
                </button>
              )}
            </div>
            {st.message && <div className="text-[10px] text-[var(--txt-muted)] mt-1 break-words">{st.message}</div>}
            {st.state === "missing" && (
              <div className="mt-1">
                <div className="text-[11px] text-[var(--warn)]">{t("lsp.serverMissing")}</div>
                {cmd ? (
                  <div className="flex items-center gap-2 mt-1">
                    <code className="flex-1 min-w-0 text-[10px] font-mono break-all text-[var(--txt-main)]">{cmd}</code>
                    <button className={smallBtn} onClick={() => ask(t("lsp.installTitle", { name: ext.name || ext.id }), def?.install)}>
                      <Wrench className="w-3 h-3" />
                      {t("lsp.install")}
                    </button>
                  </div>
                ) : (
                  <div className="text-[10px] text-[var(--txt-dim)] mt-1">{t("lsp.noInstallCmd")}</div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
