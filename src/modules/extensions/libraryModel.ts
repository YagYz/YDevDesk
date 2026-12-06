import type { InstallCmds, LibraryEntry } from "../../lib/lsp/types.ts";
import type { ExtensionInfo } from "../../types.ts";

/** "1.10.0" > "1.2.0"; öndeki `v` ve sayısal olmayan ekler (`-beta`) yok sayılır, eksik parça 0 sayılır. */
export function compareVersions(a: string, b: string): -1 | 0 | 1 {
  const parts = (v: string) => v.replace(/^v/i, "").split(/[.+-]/).map((x) => parseInt(x, 10)).map((n) => (Number.isFinite(n) ? n : 0));
  const pa = parts(a);
  const pb = parts(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

export type LibraryState = "install" | "update" | "installed" | "needs-newer-app";

export function libraryState(entry: LibraryEntry, installed: ExtensionInfo[], appVersion: string): LibraryState {
  const cur = installed.find((e) => e.id === entry.id);
  if (cur && compareVersions(cur.version, entry.version) >= 0) return "installed";
  if (entry.min_app_version && compareVersions(entry.min_app_version, appVersion) > 0) return "needs-newer-app";
  return cur ? "update" : "install";
}

/** `contributes.languageServer` içinden panelin ihtiyacı olan alanlar (tek nesne veya dizi; bozuk girdi atlanır). */
export type ServerInfo = { id: string; languages: string[]; install?: InstallCmds; requires: { name: string; binary: string; install?: InstallCmds }[] };

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function installOf(v: unknown): InstallCmds | undefined {
  if (!isObj(v)) return undefined;
  const out: InstallCmds = {};
  for (const k of ["description", "macos", "linux", "windows"] as const) if (typeof v[k] === "string") out[k] = v[k];
  return out;
}

export function readServers(info: ExtensionInfo): ServerInfo[] {
  const c = info.contributes;
  const raw = isObj(c) ? c.languageServer : undefined;
  const list = Array.isArray(raw) ? raw : raw === undefined ? [] : [raw];
  const out: ServerInfo[] = [];
  for (const s of list) {
    if (!isObj(s) || typeof s.id !== "string" || !Array.isArray(s.languages)) continue;
    const languages = s.languages.filter((l): l is string => typeof l === "string" && l.length > 0);
    if (languages.length === 0) continue;
    const requires = (Array.isArray(s.requires) ? s.requires : []).flatMap((r) =>
      isObj(r) && typeof r.name === "string" && typeof r.binary === "string" ? [{ name: r.name, binary: r.binary, install: installOf(r.install) }] : [],
    );
    out.push({ id: s.id, languages, install: installOf(s.install), requires });
  }
  return out;
}

/** Eklentinin sunucularının diller birleşimi (sunucusu yoksa boş). */
export function serverLanguages(info: ExtensionInfo): string[] {
  return [...new Set(readServers(info).flatMap((s) => s.languages))];
}

/** `id` eklentisi `languages` dillerini sunuyorsa, aynı dili paylaşan zaten etkin başka sunucu eklentilerinin kimlikleri. */
export function conflictsFor(enabledIds: string[], id: string, languages: string[], installed: ExtensionInfo[]): string[] {
  const langs = new Set(languages);
  return installed
    .filter((e) => e.id !== id && enabledIds.includes(e.id) && !e.error && serverLanguages(e).some((l) => langs.has(l)))
    .map((e) => e.id);
}

export function conflictingPythonLike(enabledIds: string[], entry: LibraryEntry, installed: ExtensionInfo[]): string[] {
  return conflictsFor(enabledIds, entry.id, entry.languages, installed);
}
