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

/** Başlıktaki bekleyen devir rozetini kaldırır (kayıtlı düzenden geri yüklenen başlıklar için). */
export function stripPendingBadge(title: string): string {
  return title.replace(/ · ⏳ \d+ devir bekliyor$/, "");
}

/** Sekme başlığına bekleyen devir rozeti ekler (mevcut rozet değiştirilir); count 0 ise temiz başlık. */
export function pendingTitle(base: string, count: number): string {
  const clean = stripPendingBadge(base);
  return count > 0 ? `${clean} · ⏳ ${count} devir bekliyor` : clean;
}
