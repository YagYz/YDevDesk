import { agentText } from "../i18n/labels";
import { useEffect, useState } from "react";
import { useAgent, useHomelab } from "../context/DataContext";
import { formatClock, formatSpeed } from "../lib/format";
import { Dot } from "./ui";
import { api } from "../lib/tauri";
import { AlertCircle, AlertTriangle } from "lucide-react";
import { useWorkspace } from "../context/WorkspaceContext";
import { useT } from "../i18n/useT";
import { diagnosticCounts, useDiagnostics } from "../lib/lsp/stores";

export function StatusBar() {
  const { agent } = useAgent();
  const { network, hubStatus } = useHomelab();
  const [clock, setClock] = useState(() => formatClock(new Date()));
  const [version, setVersion] = useState("");
  const t = useT();
  const ws = useWorkspace();
  const problems = diagnosticCounts(useDiagnostics());

  useEffect(() => {
    api.appVersion().then(setVersion).catch(() => {});
    const id = setInterval(() => setClock(formatClock(new Date())), 1000);
    return () => clearInterval(id);
  }, []);

  const hubTone = hubStatus === "ok" ? "ok" : hubStatus === "error" ? "err" : hubStatus === "loading" ? "warn" : "idle";
  const netTone = network.status === "live" ? "ok" : network.status === "offline" ? "err" : network.status === "connecting" ? "warn" : "idle";

  return (
    <footer className="h-6 shrink-0 flex items-center gap-4 px-3 border-t border-[var(--border)] bg-[var(--surface)] text-[10px] text-[var(--txt-muted)] font-mono">
      <span className="flex items-center gap-1.5 min-w-0 truncate">
        <Dot tone={agent.agent_state === "working" ? "ok" : "idle"} />
        <span className="truncate">{agentText(t, agent.marquee_text)}</span>
      </span>
      <div className="ml-auto flex items-center gap-4 shrink-0">
        {hubStatus !== "unconfigured" && (
          <span className="flex items-center gap-1.5 shrink-0">
            <Dot tone={hubTone} /> YDevHub
          </span>
        )}
        {network.status !== "unconfigured" && (
          <span className="flex items-center gap-1.5 shrink-0">
            <Dot tone={netTone} /> YNetMon{network.status === "live" ? ` ↓${formatSpeed(network.rx_bps)} ↑${formatSpeed(network.tx_bps)}` : ""}
          </span>
        )}
        <button
          className="flex items-center gap-2 shrink-0 hover:text-[var(--txt-main)]"
          title={t("problems.status.title", { errors: problems.errors, warnings: problems.warnings })}
          onClick={() => ws.toggleModule("problems")}
        >
          <span className={`flex items-center gap-0.5 ${problems.errors > 0 ? "text-[var(--err)]" : ""}`}>
            <AlertCircle className="w-3 h-3" />
            {problems.errors}
          </span>
          <span className={`flex items-center gap-0.5 ${problems.warnings > 0 ? "text-[var(--warn)]" : ""}`}>
            <AlertTriangle className="w-3 h-3" />
            {problems.warnings}
          </span>
        </button>
        <span className="shrink-0">{t("status.sessions", { n: agent.active_sessions_count })}</span>
        {version && <span className="shrink-0 text-[var(--txt-dim)]">v{version}</span>}
        <span className="shrink-0 text-[var(--txt-main)]">{clock}</span>
      </div>
    </footer>
  );
}
