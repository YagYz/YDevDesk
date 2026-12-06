import type { InstallCmds, Requirement, ServerDef } from "./types.ts";

const SAFE_ID = /^[A-Za-z0-9_-]+$/;
const BAD_CHARS = /[;&|<>$`"'\s]/;
const TRAVERSAL = /(^|[\\/])\.\.([\\/]|$)/;

/** Kabuksuz çalıştırılacak komut: çıplak ad veya mutlak yol; kabuk karakteri, boşluk ve `..` yok. */
export function isValidCommand(c: unknown): c is string {
  return typeof c === "string" && c.length > 0 && !BAD_CHARS.test(c) && !TRAVERSAL.test(c);
}

function strArray(v: unknown): string[] | null {
  return Array.isArray(v) && v.every((x) => typeof x === "string") ? (v as string[]) : null;
}

function parseInstall(v: unknown): InstallCmds | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  const out: InstallCmds = {};
  for (const k of ["description", "macos", "linux", "windows"] as const) {
    if (typeof o[k] === "string" && (o[k] as string).trim()) out[k] = (o[k] as string).trim();
  }
  return Object.keys(out).length ? out : undefined;
}

function parseRequirement(v: unknown, errors: string[], where: string): Requirement | null {
  if (!v || typeof v !== "object") {
    errors.push(`${where}: requires öğesi nesne olmalı`);
    return null;
  }
  const o = v as Record<string, unknown>;
  if (typeof o.name !== "string" || !o.name.trim() || !isValidCommand(o.binary)) {
    errors.push(`${where}: geçersiz requires (ad veya binary hatalı)`);
    return null;
  }
  return {
    name: o.name.trim(),
    binary: o.binary,
    why: typeof o.why === "string" ? o.why : undefined,
    install: parseInstall(o.install),
  };
}

/** `contributes.languageServer` değerini (tek nesne veya dizi) doğrular. Asla throw etmez; hatalı tanımları atlar. */
export function parseLanguageServers(raw: unknown): { servers: ServerDef[]; errors: string[] } {
  const errors: string[] = [];
  const servers: ServerDef[] = [];
  if (raw === undefined || raw === null) return { servers, errors };
  const list = Array.isArray(raw) ? raw : [raw];
  list.forEach((item, i) => {
    const where = `languageServer[${i}]`;
    if (!item || typeof item !== "object") {
      errors.push(`${where}: nesne olmalı`);
      return;
    }
    const o = item as Record<string, unknown>;
    if (typeof o.id !== "string" || !SAFE_ID.test(o.id)) {
      errors.push(`${where}: id geçersiz`);
      return;
    }
    const languages = strArray(o.languages);
    if (!languages || languages.length === 0) {
      errors.push(`${where} (${o.id}): languages boş olamaz`);
      return;
    }
    if (!isValidCommand(o.command)) {
      errors.push(`${where} (${o.id}): command geçersiz (kabuk karakteri, boşluk veya .. içeremez)`);
      return;
    }
    const args = o.args === undefined ? [] : strArray(o.args);
    if (!args) {
      errors.push(`${where} (${o.id}): args yalnızca metin dizisi olabilir`);
      return;
    }
    const markers = o.rootMarkers === undefined ? [".git"] : strArray(o.rootMarkers);
    const requires: Requirement[] = [];
    if (Array.isArray(o.requires)) {
      for (const r of o.requires) {
        const req = parseRequirement(r, errors, `${where} (${o.id})`);
        if (req) requires.push(req);
      }
    }
    servers.push({
      id: o.id,
      languages,
      command: o.command,
      args,
      rootMarkers: markers && markers.length ? markers : [".git"],
      initializationOptions: o.initializationOptions,
      requires,
      install: parseInstall(o.install),
    });
  });
  return { servers, errors };
}
