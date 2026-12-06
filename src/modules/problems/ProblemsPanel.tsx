import { useMemo, useState } from "react";
import { AlertCircle, AlertTriangle, Info, Lightbulb, Trash2 } from "lucide-react";
import { Empty } from "../../components/ui";
import { useWorkspace } from "../../context/WorkspaceContext";
import { useT } from "../../i18n/useT";
import { clearLog, diagnosticCounts, useDiagnostics, useLspLog, useServerStatuses } from "../../lib/lsp/stores";
import type { LspDiagnostic } from "../../lib/lsp/types";
import { filterLog, groupByFile, relativeTo, rootFromKey, severityLabelKey } from "./problemsModel";

type Tab = "diagnostics" | "log";

const SEV_STYLE: Record<1 | 2 | 3 | 4, { icon: typeof Info; cls: string }> = {
  1: { icon: AlertCircle, cls: "text-[var(--err)]" },
  2: { icon: AlertTriangle, cls: "text-[var(--warn)]" },
  3: { icon: Info, cls: "text-[var(--accent)]" },
  4: { icon: Lightbulb, cls: "text-[var(--txt-muted)]" },
};

const LEVEL_CLS = { info: "text-[var(--txt-muted)]", warn: "text-[var(--warn)]", error: "text-[var(--err)]" } as const;

function clock(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export default function ProblemsPanel() {
  const t = useT();
  const ws = useWorkspace();
  const diagnostics = useDiagnostics();
  const log = useLspLog();
  const statuses = useServerStatuses();
  const [tab, setTab] = useState<Tab>("diagnostics");
  const [serverFilter, setServerFilter] = useState<string | null>(null);
  const [msg, setMsg] = useState("");

  const counts = diagnosticCounts(diagnostics);
  const groups = useMemo(() => groupByFile(diagnostics), [diagnostics]);
  const serverKeys = useMemo(() => [...new Set([...statuses.map((s) => s.key), ...log.map((e) => e.key)])].sort(), [statuses, log]);
  const shownLog = useMemo(() => filterLog(log, serverFilter), [log, serverFilter]);
  const rootOf = (key: string) => statuses.find((s) => s.key === key)?.root ?? rootFromKey(key);

  const open = (d: LspDiagnostic) => {
    const root = rootOf(d.key);
    const rel = root ? relativeTo(d.file, root) : null;
    if (!root || !rel) {
      setMsg(t("problems.outsideRoot"));
      return;
    }
    setMsg("");
    ws.openFile({ root, rel });
    // Satıra gitmeyi editör tarafı dinler (ydesk:reveal)
    window.dispatchEvent(new CustomEvent("ydesk:reveal", { detail: { file: d.file, line: d.line, column: d.column } }));
  };

  const tabBtn = (id: Tab, label: string) => (
    <button
      key={id}
      onClick={() => setTab(id)}
      className={`px-2 py-1 text-xs rounded-md ${tab === id ? "bg-[var(--surface-raised)] text-[var(--accent)]" : "text-[var(--txt-muted)] hover:text-[var(--txt-main)]"}`}
    >
      {label}
    </button>
  );

  return (
    <div className="h-full flex flex-col text-[var(--txt-main)]">
      <div className="flex items-center gap-1 px-2 py-1.5 border-b border-[var(--border)] shrink-0">
        {tabBtn("diagnostics", t("problems.tab.diagnostics"))}
        {tabBtn("log", t("problems.tab.log"))}
        <span className="ml-auto flex items-center gap-2 text-[10px] font-mono text-[var(--txt-muted)]">
          <span className="flex items-center gap-0.5 text-[var(--err)]">
            <AlertCircle className="w-3 h-3" />
            {counts.errors}
          </span>
          <span className="flex items-center gap-0.5 text-[var(--warn)]">
            <AlertTriangle className="w-3 h-3" />
            {counts.warnings}
          </span>
        </span>
      </div>

      {msg && <div className="px-2 py-1.5 text-[11px] text-[var(--warn)] border-b border-[var(--border)] break-words">{msg}</div>}

      {tab === "diagnostics" ? (
        <div className="flex-1 min-h-0 overflow-auto">
          {groups.length === 0 && <Empty title={t("problems.empty")} hint={t("problems.emptyHint")} />}
          {groups.map((g) => {
            const root = rootOf(g.items[0].key);
            const label = (root && relativeTo(g.file, root)) || g.file;
            return (
              <div key={g.file} className="border-b border-[var(--border)]">
                <div className="px-2 py-1 text-[11px] font-medium truncate bg-[var(--surface-raised)]" title={g.file}>
                  {label} <span className="text-[10px] text-[var(--txt-dim)]">{g.items.length}</span>
                </div>
                {g.items.map((d, i) => {
                  const { icon: Icon, cls } = SEV_STYLE[d.severity];
                  return (
                    <button
                      key={i}
                      onClick={() => open(d)}
                      title={t(severityLabelKey(d.severity))}
                      className="w-full flex items-start gap-1.5 px-2 py-1 text-left hover:bg-[var(--surface-raised)]"
                    >
                      <Icon className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${cls}`} />
                      <span className="min-w-0 flex-1 text-[11px] break-words">
                        {d.message}
                        {(d.source || d.code) && <span className="text-[10px] text-[var(--txt-dim)]"> {[d.source, d.code].filter(Boolean).join(" ")}</span>}
                      </span>
                      <span className="shrink-0 text-[10px] font-mono text-[var(--txt-dim)]">
                        {d.line}:{d.column}
                      </span>
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      ) : (
        <>
          <div className="flex items-center gap-1 px-2 py-1.5 border-b border-[var(--border)] shrink-0">
            <select
              aria-label={t("problems.log.filter")}
              title={t("problems.log.filter")}
              value={serverFilter ?? ""}
              onChange={(e) => setServerFilter(e.target.value || null)}
              className="flex-1 min-w-0 text-[11px] px-1.5 py-1 rounded-md bg-[var(--surface-raised)] border border-[var(--border)] text-[var(--txt-main)]"
            >
              <option value="">{t("problems.log.all")}</option>
              {serverKeys.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
            <button
              title={t("problems.log.clear")}
              onClick={clearLog}
              className="p-1 rounded-md text-[var(--txt-muted)] hover:text-[var(--accent)] hover:bg-[var(--surface-raised)]"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="flex-1 min-h-0 overflow-auto font-mono text-[10px]">
            {shownLog.length === 0 && <Empty title={t("problems.log.empty")} hint={t("problems.log.emptyHint")} />}
            {shownLog.map((e, i) => (
              <div key={i} className="px-2 py-0.5 break-words whitespace-pre-wrap">
                <span className="text-[var(--txt-dim)]">{clock(e.ts)}</span>{" "}
                {serverFilter === null && <span className="text-[var(--txt-dim)]">[{e.key}] </span>}
                <span className={LEVEL_CLS[e.level]}>{e.text}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
