import type { TKey } from "../i18n/index.ts";
import { eventKey, matchesEvent, parseAccel, type Accel, type KeyEventLike } from "./accelerator.ts";
import type { MenuGroup, MenuItem } from "./model.ts";

/** Kullanıcının değiştirdiği kısayollar: komut kimliği → kısayol; "" = kısayol kapalı. Varsayılanlar burada tutulmaz. */
export type Keybindings = Record<string, string>;

/**
 * global: her yerde çalışır (terminal odaktayken de).
 * terminal: yalnızca terminal odaktayken.
 * app: terminal odakta değilken (kabuk kısayolları bozulmasın).
 */
export type ShortcutScope = "global" | "terminal" | "app";

export type ShortcutDef = { id: string; labelKey: TKey; accel: string; scope: ShortcutScope; /** Yalnızca varsayılan kısayolla birlikte geçerli ek tuş. */ alias?: string };

export function shortcutDefs(isMac: boolean): ShortcutDef[] {
  return [
    { id: "terminal.zoomIn", labelKey: "keys.zoomIn", accel: "CmdOrCtrl++", scope: "global", alias: "CmdOrCtrl+=" },
    { id: "terminal.zoomOut", labelKey: "keys.zoomOut", accel: "CmdOrCtrl+-", scope: "global" },
    { id: "terminal.zoomReset", labelKey: "keys.zoomReset", accel: "CmdOrCtrl+0", scope: "global" },
    { id: "terminal.copy", labelKey: "keys.terminalCopy", accel: "Ctrl+Shift+C", scope: "terminal" },
    { id: "view.palette", labelKey: "menu.view.palette", accel: "CmdOrCtrl+Shift+P", scope: "global" },
    { id: "panel.next", labelKey: "keys.panelNext", accel: "Ctrl+Tab", scope: "global" },
    { id: "panel.prev", labelKey: "keys.panelPrev", accel: "Ctrl+Shift+Tab", scope: "global" },
    { id: "panel.reopenClosed", labelKey: "keys.reopenClosed", accel: "CmdOrCtrl+Shift+T", scope: "global" },
    { id: "file.openFolder", labelKey: "menu.file.openFolder", accel: "CmdOrCtrl+O", scope: "app" },
    { id: "file.newFile", labelKey: "menu.file.newFile", accel: "CmdOrCtrl+N", scope: "app" },
    { id: "file.save", labelKey: "menu.file.save", accel: "CmdOrCtrl+S", scope: "app" },
    { id: "file.saveAll", labelKey: "menu.file.saveAll", accel: "CmdOrCtrl+Shift+S", scope: "app" },
    { id: "file.closeTab", labelKey: "menu.file.closeTab", accel: "CmdOrCtrl+W", scope: "app" },
    { id: "view.fullscreen", labelKey: "menu.view.fullscreen", accel: isMac ? "Ctrl+Cmd+F" : "F11", scope: "app" },
    { id: "view.resetLayout", labelKey: "menu.view.resetLayout", accel: "", scope: "app" },
    { id: "app.settings", labelKey: "menu.app.settings", accel: "CmdOrCtrl+,", scope: "app" },
    { id: "session.agentSetup", labelKey: "menu.session.agentSetup", accel: "", scope: "app" },
  ];
}

/** Sistemin, metin alanlarının ve editörün kendi kullandığı, atanamayan kısayollar. */
const RESERVED = ["CmdOrCtrl+C", "CmdOrCtrl+V", "CmdOrCtrl+X", "CmdOrCtrl+A", "CmdOrCtrl+Z", "CmdOrCtrl+Y", "CmdOrCtrl+Shift+Z", "CmdOrCtrl+F", "CmdOrCtrl+H", "CmdOrCtrl+Q", "CmdOrCtrl+Shift+V", "Alt+F4"];

export function normalizeKeybindings(saved: unknown): Keybindings {
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
  return Object.fromEntries(Object.entries(saved).filter((e): e is [string, string] => typeof e[1] === "string"));
}

export function accelOf(def: ShortcutDef, kb: Keybindings): string {
  return kb[def.id] ?? def.accel;
}

/** Komutu tetikleyen bütün tuşlar (varsayılansa ek tuş dahil). */
function accelsOf(def: ShortcutDef, kb: Keybindings): string[] {
  const main = accelOf(def, kb);
  if (!main) return [];
  return def.alias && kb[def.id] === undefined ? [main, def.alias] : [main];
}

/** Menüdeki kısayolları kullanıcının seçtikleriyle değiştirir. */
export function applyKeybindings(groups: MenuGroup[], kb: Keybindings, isMac: boolean): MenuGroup[] {
  const defs = new Map(shortcutDefs(isMac).map((d) => [d.id, d]));
  const walk = (items: MenuItem[]): MenuItem[] =>
    items.map((it) => {
      if (it.submenu) return { ...it, submenu: walk(it.submenu) };
      const def = it.command ? defs.get(it.command) : undefined;
      return def ? { ...it, accelerator: accelOf(def, kb) || undefined } : it;
    });
  return groups.map((g) => ({ ...g, items: walk(g.items) }));
}

export type ScopedBinding = { accel: Accel; command: string; scope: ShortcutScope };

/** Menü dışı dinleyicinin işlediği kısayollar (terminal odaktayken de çalışanlar). */
export function scopedBindings(kb: Keybindings, isMac: boolean): ScopedBinding[] {
  return shortcutDefs(isMac)
    .filter((d) => d.scope !== "app")
    .flatMap((d) => accelsOf(d, kb).map((a) => ({ accel: parseAccel(a, isMac), command: d.id, scope: d.scope })));
}

const MODIFIER_KEYS = new Set(["control", "shift", "alt", "meta", "altgraph", "capslock", "dead", "unidentified", "process"]);

/** Basılan tuşları kayıt biçimine çevirir; yalnızca değiştirici tuşa basıldıysa null. */
export function accelFromEvent(e: KeyEventLike, isMac: boolean): string | null {
  const key = eventKey(e);
  if (MODIFIER_KEYS.has(key)) return null;
  const parts: string[] = [];
  if (isMac ? e.metaKey : e.ctrlKey) parts.push("CmdOrCtrl");
  if (isMac && e.ctrlKey) parts.push("Ctrl");
  if (!isMac && e.metaKey) parts.push("Meta");
  if (e.altKey) parts.push("Alt");
  // Simge zaten Shift ile üretilmiş olabilir (TR klavyede + = Shift+4); Shift ayrıca yazılmaz
  if (e.shiftKey && !isSymbolKey(key)) parts.push("Shift");
  parts.push(key === " " ? "Space" : key.length === 1 ? key.toUpperCase() : key.charAt(0).toUpperCase() + key.slice(1));
  return parts.join("+");
}

export function isSymbolKey(key: string): boolean {
  return key.length === 1 && key !== " " && !/[\p{L}\p{N}]/u.test(key);
}

const same = (a: Accel, b: Accel) =>
  a.key === b.key && a.ctrl === b.ctrl && a.shift === b.shift && a.alt === b.alt && a.meta === b.meta;

export type AccelProblem = { kind: "modifier" } | { kind: "reserved" } | { kind: "shell" } | { kind: "conflict"; def: ShortcutDef };

/** Kısayol bu komuta atanabilir mi? Sorun yoksa null. */
export function checkAccel(id: string, accel: string, kb: Keybindings, isMac: boolean): AccelProblem | null {
  const a = parseAccel(accel, isMac);
  const fnKey = /^f([1-9]|1\d|2[0-4])$/.test(a.key);
  if (RESERVED.some((r) => same(parseAccel(r, isMac), a))) return { kind: "reserved" };
  if (!a.ctrl && !a.meta && !fnKey) return { kind: "modifier" };
  const defs = shortcutDefs(isMac);
  const self = defs.find((d) => d.id === id);
  // Ctrl+harf kabuğundur (Ctrl+C durdur, Ctrl+R ara…): terminalde de çalışan komuta verilmez
  if (self && self.scope !== "app" && a.ctrl && !a.shift && !a.alt && !a.meta && /^\p{L}$/u.test(a.key)) return { kind: "shell" };
  const other = defs.find((d) => d.id !== id && accelsOf(d, kb).some((x) => same(parseAccel(x, isMac), a)));
  return other ? { kind: "conflict", def: other } : null;
}

/** Ayarlar'da yeni tuş beklenirken genel dinleyiciler susar; yoksa basılan kısayol çalışırdı. */
export const shortcutRecording = { active: false };

export function findBinding(bindings: ScopedBinding[], e: KeyEventLike, inTerminal: boolean): ScopedBinding | undefined {
  return bindings.find((b) => (b.scope === "global" || inTerminal) && matchesEvent(b.accel, e));
}
