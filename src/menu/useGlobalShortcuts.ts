import { useEffect, useMemo } from "react";
import { matchesEvent, parseAccel, type Accel } from "./accelerator";
import type { CommandRegistry } from "./commands";
import { findBinding, scopedBindings, shortcutRecording, type Keybindings } from "./keybindings";
import type { MenuGroup, MenuItem } from "./model";
import { isMac } from "../lib/platform";

type Binding = { accel: Accel; command: string };

function collectBindings(groups: MenuGroup[]): Binding[] {
  const out: Binding[] = [];
  const walk = (items: MenuItem[]) => {
    for (const it of items) {
      if (it.accelerator && it.command && !it.displayOnly && !it.native) {
        out.push({ accel: parseAccel(it.accelerator, isMac), command: it.command });
      }
      if (it.submenu) walk(it.submenu);
    }
  };
  for (const g of groups) walk(g.items);
  return out;
}

/**
 * Win/Linux'ta menü kısayollarını tek bir dinleyiciyle çalıştırır (Mac'te native menü işler).
 * Terminal (xterm) odaktayken hiçbir şey yakalanmaz: kabuk kısayolları (Ctrl+W, Ctrl+N…) bozulmasın.
 */
export function useGlobalShortcuts(groups: MenuGroup[], registry: CommandRegistry, enabled: boolean): void {
  const bindings = useMemo(() => collectBindings(groups), [groups]);
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || shortcutRecording.active) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest?.(".xterm")) return;
      const hit = bindings.find((b) => matchesEvent(b.accel, e));
      if (!hit || !registry.isEnabled(hit.command)) return;
      e.preventDefault();
      void registry.run(hit.command);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [bindings, registry, enabled]);
}

/**
 * Terminal odaktayken de çalışan kısayollar (palet, sekme geçişi, yakınlaştırma…). Mac dahil her platformda etkindir.
 * capture + stopPropagation: tuş xterm'e ulaşıp kabuğa yazılmasın.
 */
export function useScopedShortcuts(keybindings: Keybindings | undefined, registry: CommandRegistry): void {
  const bindings = useMemo(() => scopedBindings(keybindings ?? {}, isMac), [keybindings]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (shortcutRecording.active) return;
      const inTerminal = !!(e.target as HTMLElement | null)?.closest?.(".xterm");
      const hit = findBinding(bindings, e, inTerminal);
      if (!hit || !registry.isEnabled(hit.command)) return;
      e.preventDefault();
      e.stopPropagation();
      void registry.run(hit.command);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [bindings, registry]);
}
