/** LSP özelliği için paylaşılan tipler (Rust, arayüz ve paneller bunlara dayanır). */

export type InstallCmds = { description?: string; macos?: string; linux?: string; windows?: string };

export type Requirement = { name: string; binary: string; why?: string; install?: InstallCmds };

export type ServerDef = {
  id: string;
  languages: string[];
  command: string;
  args: string[];
  rootMarkers: string[];
  initializationOptions?: unknown;
  requires: Requirement[];
  install?: InstallCmds;
};

export type ServerState =
  | "stopped"
  | "missing"
  | "missing-requirement"
  | "needs-trust"
  | "starting"
  | "running"
  | "crashed"
  | "error";

export type ServerStatus = {
  key: string;
  extId: string;
  extName: string;
  serverId: string;
  root: string;
  state: ServerState;
  message?: string;
  restarts: number;
  missing?: Requirement[];
};

/** `line`/`column` 1 tabanlı, `file` mutlak yoldur. */
export type LspDiagnostic = {
  key: string;
  file: string;
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
  severity: 1 | 2 | 3 | 4;
  message: string;
  source?: string;
  code?: string;
};

export type LogEntry = { ts: number; key: string; level: "info" | "warn" | "error"; text: string };

/** `id` güven anahtarıdır (`trustKey`). */
export type PendingTrust = {
  id: string;
  extId: string;
  extName: string;
  author: string;
  serverId: string;
  command: string;
  args: string[];
  root: string;
};

export type LibraryEntry = {
  id: string;
  name: string;
  description: string;
  author: string;
  version: string;
  min_app_version?: string;
  url: string;
  sha256: string;
  languages: string[];
  requires: string[];
};

export type Platform = "macos" | "linux" | "windows";

export function currentPlatform(): Platform {
  const p = typeof navigator === "undefined" ? "" : (navigator.platform || navigator.userAgent || "");
  if (/Mac/i.test(p)) return "macos";
  if (/Win/i.test(p)) return "windows";
  return "linux";
}

export function installCommandFor(c: InstallCmds | undefined, platform: Platform): string | null {
  return c?.[platform] ?? null;
}

export function serverKey(extId: string, serverId: string, root: string): string {
  return `${extId}/${serverId}@${root}`;
}

export function trustKey(extId: string, serverId: string, command: string, args: string[]): string {
  return `${extId}|${serverId}|${command}|${args.join(" ")}`;
}
