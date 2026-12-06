import { useSyncExternalStore } from "react";
import type { LogEntry, LspDiagnostic, PendingTrust, ServerStatus } from "./types.ts";

/** Küçük, bağımsız depo: değişince abonelere haber verir; `useSyncExternalStore` ile okunur. */
function createStore<T>(initial: T) {
  let state = initial;
  const subs = new Set<() => void>();
  return {
    get: () => state,
    set(next: T) {
      state = next;
      subs.forEach((f) => f());
    },
    subscribe(fn: () => void) {
      subs.add(fn);
      return () => {
        subs.delete(fn);
      };
    },
  };
}

// ── Sunucu durumları ──────────────────────────────────────────────────────────
const statuses = createStore<ServerStatus[]>([]);
export const getServerStatuses = statuses.get;
export const useServerStatuses = () => useSyncExternalStore(statuses.subscribe, statuses.get, statuses.get);
export function setServerStatus(s: ServerStatus) {
  const cur = statuses.get();
  const i = cur.findIndex((x) => x.key === s.key);
  statuses.set(i === -1 ? [...cur, s] : cur.map((x, j) => (j === i ? s : x)));
}
export function removeServerStatus(key: string) {
  statuses.set(statuses.get().filter((x) => x.key !== key));
}

// ── Tanılamalar ───────────────────────────────────────────────────────────────
const diagnostics = createStore<LspDiagnostic[]>([]);
export const getDiagnostics = diagnostics.get;
export const useDiagnostics = () => useSyncExternalStore(diagnostics.subscribe, diagnostics.get, diagnostics.get);
export function setDiagnostics(key: string, file: string, list: Omit<LspDiagnostic, "key" | "file">[]) {
  const rest = diagnostics.get().filter((d) => !(d.key === key && d.file === file));
  diagnostics.set([...rest, ...list.map((d) => ({ ...d, key, file }))]);
}
export function clearDiagnostics(key: string) {
  diagnostics.set(diagnostics.get().filter((d) => d.key !== key));
}
export function diagnosticCounts(list: LspDiagnostic[]): { errors: number; warnings: number } {
  let errors = 0;
  let warnings = 0;
  for (const d of list) {
    if (d.severity === 1) errors++;
    else if (d.severity === 2) warnings++;
  }
  return { errors, warnings };
}

// ── Günlük (halka tampon) ─────────────────────────────────────────────────────
const MAX_LOG = 2000;
const log = createStore<LogEntry[]>([]);
export const getLspLog = log.get;
export const useLspLog = () => useSyncExternalStore(log.subscribe, log.get, log.get);
export function appendLog(e: Omit<LogEntry, "ts"> & { ts?: number }) {
  const next = [...log.get(), { ...e, ts: e.ts ?? Date.now() }];
  log.set(next.length > MAX_LOG ? next.slice(next.length - MAX_LOG) : next);
}
export function clearLog() {
  log.set([]);
}

// ── Güven istekleri ───────────────────────────────────────────────────────────
const pending = createStore<PendingTrust[]>([]);
export const getPendingTrust = pending.get;
export const usePendingTrust = () => useSyncExternalStore(pending.subscribe, pending.get, pending.get);
export function addPendingTrust(p: PendingTrust) {
  if (pending.get().some((x) => x.id === p.id)) return;
  pending.set([...pending.get(), p]);
}
export function removePendingTrust(id: string) {
  pending.set(pending.get().filter((x) => x.id !== id));
}
