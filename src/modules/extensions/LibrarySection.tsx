import { AlertTriangle, Download, RefreshCw } from "lucide-react";
import { useT } from "../../i18n/useT";
import type { LibraryEntry } from "../../lib/lsp/types";
import type { ExtensionInfo } from "../../types";
import { libraryState, readServers } from "./libraryModel";

const smallBtn =
  "flex items-center gap-1 px-2 py-1 rounded-md text-[10px] border border-[var(--border-glow)] text-[var(--txt-muted)] hover:text-[var(--accent)] hover:bg-[var(--surface-raised)] disabled:opacity-40";

/** Siteden gelen kütüphane listesi: sürüm, gereksinim rozetleri (kurulumdan önce), Kur/Güncelle. */
export function LibrarySection({
  entries,
  loading,
  error,
  installed,
  appVersion,
  probe,
  busyId,
  onInstall,
  onReload,
  conflictNames,
}: {
  entries: LibraryEntry[] | null;
  loading: boolean;
  error: string;
  installed: ExtensionInfo[];
  appVersion: string;
  probe: Record<string, boolean>;
  busyId: string | null;
  onInstall: (entry: LibraryEntry) => void;
  onReload: () => void;
  /** Kurulursa kapatılacak etkin eklenti adları. */
  conflictNames: (entry: LibraryEntry) => string[];
}) {
  const t = useT();

  /** Gereksinim, kurulu bir eklentinin önkoşuluysa ve ikilisi bulunduysa karşılanmış sayılır. */
  const satisfied = (name: string) =>
    installed.some((e) => readServers(e).some((s) => s.requires.some((r) => r.name === name && probe[r.binary] === true)));

  return (
    <div className="mt-1">
      <div className="flex items-center gap-1 mb-1">
        <span className="text-[10px] uppercase tracking-wider text-[var(--txt-dim)] flex-1">{t("lsp.section.library")}</span>
        <button className="p-1 rounded-md text-[var(--txt-muted)] hover:text-[var(--accent)] hover:bg-[var(--surface-raised)]" title={t("extensions.refresh")} disabled={loading} onClick={onReload}>
          <RefreshCw className={`w-3 h-3 ${loading ? "animate-spin" : ""}`} />
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-[var(--warn)]/40 bg-[var(--warn)]/10 px-2.5 py-2 text-[11px]">
          <div className="text-[var(--warn)]">{t("lsp.library.unreachable")}</div>
          <div className="text-[10px] text-[var(--txt-muted)] break-words mt-0.5">{error}</div>
          <button className={`${smallBtn} mt-1.5`} onClick={onReload}>
            <RefreshCw className="w-3 h-3" />
            {t("lsp.retry")}
          </button>
        </div>
      )}
      {!error && loading && !entries && <div className="text-[11px] text-[var(--txt-dim)] px-1">{t("lsp.library.loading")}</div>}
      {!error && entries && entries.length === 0 && <div className="text-[11px] text-[var(--txt-dim)] px-1">{t("lsp.library.empty")}</div>}

      <div className="flex flex-col gap-2">
        {(entries ?? []).map((en) => {
          const st = libraryState(en, installed, appVersion);
          const swap = st === "install" ? conflictNames(en) : [];
          return (
            <div key={en.id} className="rounded-lg border border-[var(--border)] bg-[var(--surface-raised)] px-2.5 py-2">
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium truncate">
                    {en.name} <span className="text-[10px] font-mono text-[var(--txt-dim)]">{en.version}</span>
                  </div>
                  {en.author && <div className="text-[10px] text-[var(--txt-dim)] truncate">{en.author}</div>}
                </div>
                {(st === "install" || st === "update") && (
                  <button className={smallBtn} disabled={busyId !== null} onClick={() => onInstall(en)}>
                    <Download className={`w-3 h-3 ${busyId === en.id ? "animate-pulse" : ""}`} />
                    {st === "update" ? t("lsp.update") : t("lsp.install")}
                  </button>
                )}
                {st === "installed" && <span className="text-[10px] text-[var(--ok)]">{t("lsp.installed")}</span>}
                {st === "needs-newer-app" && (
                  <span className="text-[10px] text-[var(--warn)]">{t("lsp.needsNewerApp", { version: en.min_app_version ?? "" })}</span>
                )}
              </div>
              {en.description && <div className="text-[11px] text-[var(--txt-muted)] mt-1 break-words">{en.description}</div>}
              {en.requires.length > 0 && (
                <div className="flex flex-wrap gap-1 mt-1.5">
                  {en.requires.map((name) => {
                    const ok = satisfied(name);
                    return (
                      <span
                        key={name}
                        className={`flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-full border ${
                          ok ? "text-[var(--ok)] border-[var(--ok)]/50" : "text-[var(--err)] border-[var(--err)]/50"
                        }`}
                      >
                        {!ok && <AlertTriangle className="w-3 h-3" />}
                        {t("lsp.requiresBadge", { name })}
                      </span>
                    );
                  })}
                </div>
              )}
              {swap.length > 0 && <div className="text-[10px] text-[var(--warn)] mt-1 break-words">{t("lsp.willSwap", { names: swap.join(", ") })}</div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
