/** Ajan devri (handoff): arka uç olaylarını arayüz seçeneklerine çeviren saf yardımcılar. */

export type HandoffOpenPayload = {
  sessionId: string;
  agent: "claude" | "agy" | "codex";
  cwd: string;
  initCmd: string;
};

export type HandoffTerminalOpts = {
  id: string;
  title: string;
  initCmd: string;
  cwd: string;
  kind: "agent";
};

// settings.ts DEFAULT_TERMINAL_PRESETS başlıklarıyla aynı
const AGENT_TITLES: Record<string, string> = {
  claude: "Claude Code",
  agy: "Antigravity (AGY)",
  codex: "OpenAI Codex",
};

function baseName(p: string): string {
  const parts = p.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? p;
}

/** `handoff-open-session` yükünü `createTerminal` seçeneklerine çevirir. */
export function handoffOpenToTerminalOpts(p: HandoffOpenPayload): HandoffTerminalOpts {
  return {
    id: p.sessionId,
    title: `${AGENT_TITLES[p.agent] ?? p.agent} · ${baseName(p.cwd)}`,
    initCmd: p.initCmd,
    cwd: p.cwd,
    kind: "agent",
  };
}

/** Sekme başlığına bekleyen devir rozeti ekler; count 0 ise ham başlık. */
export function pendingTitle(base: string, count: number): string {
  return count > 0 ? `${base} · ⏳ ${count} devir bekliyor` : base;
}
