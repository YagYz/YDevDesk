/** Kısayol biçimi: `CmdOrCtrl+Shift+S`, `Alt+F4`, `Shift+Delete`, `CmdOrCtrl+,`. */
export type Accel = { ctrl: boolean; shift: boolean; alt: boolean; meta: boolean; key: string };

export type KeyEventLike = { key: string; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean };

const KEY_ALIASES: Record<string, string> = {
  esc: "escape",
  del: "delete",
  return: "enter",
  space: " ",
};

export function parseAccel(s: string, isMac: boolean): Accel {
  const a: Accel = { ctrl: false, shift: false, alt: false, meta: false, key: "" };
  // `+` tuşunun kendisi için "Ctrl++" biçimi: son parça boş kalırsa anahtar "+".
  const parts = s.split("+");
  if (parts.length > 1 && parts[parts.length - 1] === "") {
    parts.pop();
    parts[parts.length - 1] = "+";
  }
  for (const raw of parts) {
    const p = raw.trim();
    switch (p.toLowerCase()) {
      case "cmdorctrl":
      case "commandorcontrol":
        if (isMac) a.meta = true;
        else a.ctrl = true;
        break;
      case "ctrl":
      case "control":
        a.ctrl = true;
        break;
      case "cmd":
      case "command":
      case "meta":
      case "super":
        a.meta = true;
        break;
      case "shift":
        a.shift = true;
        break;
      case "alt":
      case "option":
        a.alt = true;
        break;
      default: {
        const k = p.toLowerCase();
        a.key = KEY_ALIASES[k] ?? k;
      }
    }
  }
  return a;
}

export function matchesEvent(a: Accel, e: KeyEventLike): boolean {
  return (
    a.ctrl === e.ctrlKey &&
    a.shift === e.shiftKey &&
    a.alt === e.altKey &&
    a.meta === e.metaKey &&
    a.key === e.key.toLowerCase()
  );
}

const MAC_KEY_LABELS: Record<string, string> = {
  delete: "⌫",
  backspace: "⌫",
  enter: "↩",
  escape: "⎋",
  " ": "Space",
};

function keyLabel(key: string): string {
  if (key.length === 1) return key.toUpperCase();
  return key.charAt(0).toUpperCase() + key.slice(1);
}

export function formatAccel(s: string, isMac: boolean): string {
  const a = parseAccel(s, isMac);
  if (isMac) {
    const key = MAC_KEY_LABELS[a.key] ?? keyLabel(a.key);
    return `${a.ctrl ? "⌃" : ""}${a.alt ? "⌥" : ""}${a.shift ? "⇧" : ""}${a.meta ? "⌘" : ""}${key}`;
  }
  const parts: string[] = [];
  if (a.ctrl) parts.push("Ctrl");
  if (a.alt) parts.push("Alt");
  if (a.shift) parts.push("Shift");
  if (a.meta) parts.push("Meta");
  parts.push(keyLabel(a.key));
  return parts.join("+");
}

/** Tauri native menü accelerator'ı bu biçimi doğrudan kabul eder. */
export function toTauriAccel(s: string): string {
  return s;
}
