import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Menu as MenuIcon } from "lucide-react";
import { useT, type TFn } from "../i18n/useT";
import { isMac } from "../lib/platform";
import { formatAccel } from "./accelerator";
import { altMenuAllowed } from "./altMenu";
import type { CommandRegistry } from "./commands";
import type { MenuGroup, MenuItem } from "./model";

const labelOf = (it: MenuItem, t: TFn) => (it.labelKey ? t(it.labelKey) : (it.label ?? ""));

/** Alt+<harf> hatırlatıcı harfleri: her grup için etiketteki ilk kullanılmamış harf. */
export function mnemonics(labels: string[]): (string | null)[] {
  const used = new Set<string>();
  return labels.map((l) => {
    for (const ch of l.toLowerCase()) {
      if (/\p{L}/u.test(ch) && !used.has(ch)) {
        used.add(ch);
        return ch;
      }
    }
    return null;
  });
}

const selectable = (it: MenuItem, registry: CommandRegistry) =>
  !it.separator && (it.submenu ? true : !!it.command && registry.isEnabled(it.command));

function nextIndex(items: MenuItem[], from: number, dir: 1 | -1, registry: CommandRegistry): number {
  const n = items.length;
  for (let step = 1; step <= n; step++) {
    const i = (((from + dir * step) % n) + n) % n;
    if (selectable(items[i], registry)) return i;
  }
  return from;
}

function Panel({
  items,
  path,
  depth,
  registry,
  t,
  setPath,
  run,
}: {
  items: MenuItem[];
  path: number[];
  depth: number;
  registry: CommandRegistry;
  t: TFn;
  setPath: (p: number[]) => void;
  run: (command: string) => void;
}) {
  const active = path[depth];
  return (
    <div
      role="menu"
      className="min-w-56 rounded-xl border border-[var(--border-glow)] bg-[var(--surface)] shadow-2xl p-1"
    >
      {items.map((it, i) => {
        if (it.separator) return <div key={it.id} className="my-1 border-t border-[var(--border)]" />;
        const enabled = selectable(it, registry);
        const isActive = active === i;
        return (
          <div key={it.id} className="relative">
            <button
              type="button"
              role="menuitem"
              disabled={!enabled}
              onMouseEnter={() => enabled && setPath([...path.slice(0, depth), i])}
              onClick={() => {
                if (it.submenu) setPath([...path.slice(0, depth), i, ...(it.submenu.length ? [0] : [])]);
                else if (it.command) run(it.command);
              }}
              className={`w-full flex items-center gap-3 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors disabled:opacity-40 ${
                isActive && enabled ? "bg-[var(--surface-raised)] text-[var(--txt-main)]" : "text-[var(--txt-main)]"
              }`}
            >
              <span className="flex-1 min-w-0 truncate">{labelOf(it, t)}</span>
              {it.accelerator && (
                <span className="shrink-0 font-mono text-[10px] text-[var(--txt-dim)]">{formatAccel(it.accelerator, isMac)}</span>
              )}
              {it.submenu && <ChevronRight className="w-3 h-3 shrink-0 text-[var(--txt-dim)]" />}
            </button>
            {it.submenu && isActive && path.length > depth + 1 && (
              <div data-overlay className="absolute left-full top-0 ml-1 z-50">
                <Panel items={it.submenu} path={path} depth={depth + 1} registry={registry} t={t} setPath={setPath} run={run} />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Windows/Linux uygulama içi menü çubuğu. `collapsed` iken tüm gruplar tek `☰` menüsünde alt menü olur.
 * Renkler yalnızca tema değişkenlerinden gelir.
 */
export function MenuBar({ groups, registry, collapsed }: { groups: MenuGroup[]; registry: CommandRegistry; collapsed: boolean }) {
  const t = useT();
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [path, setPath] = useState<number[]>([]);

  const bar = useMemo<MenuGroup[]>(() => {
    if (!collapsed) return groups;
    return [
      {
        id: "collapsed",
        labelKey: "menu.collapsed",
        order: 0,
        items: groups.map((g) => ({ id: `grp:${g.id}`, labelKey: g.labelKey, submenu: g.items })),
      },
    ];
  }, [groups, collapsed]);

  const marks = useMemo(() => mnemonics(bar.map((g) => t(g.labelKey))), [bar, t]);

  const close = useCallback(() => {
    setOpen(null);
    setPath([]);
  }, []);

  const run = useCallback(
    (command: string) => {
      close();
      void registry.run(command);
    },
    [registry, close],
  );

  const openGroup = useCallback((i: number) => {
    setOpen(i);
    setPath([]);
  }, []);

  useEffect(() => {
    let altAlone = false;
    const onKeyDown = (e: KeyboardEvent) => {
      // Terminal odaktayken Alt kombinasyonları (kelime atlama vb.) kabuğa aittir; menü açık değilse karışma
      if (open === null && !altMenuAllowed(e.target)) {
        altAlone = false;
        return;
      }
      if (e.key === "Alt") {
        altAlone = !e.repeat;
        return;
      }
      altAlone = false;
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.length === 1) {
        const idx = marks.indexOf(e.key.toLowerCase());
        if (idx !== -1) {
          e.preventDefault();
          openGroup(idx);
        }
        return;
      }
      if (open === null) return;
      const items = bar[open].items;
      // Etkin yolun bulunduğu paneldeki kardeşler
      let siblings = items;
      for (let d = 0; d < path.length - 1; d++) siblings = siblings[path[d]].submenu ?? siblings;
      const depth = Math.max(path.length - 1, 0);
      const cur = path[depth] ?? -1;
      const move = (dir: 1 | -1) => {
        const next = nextIndex(siblings, cur === -1 ? (dir === 1 ? -1 : 0) : cur, dir, registry);
        setPath([...path.slice(0, depth), next]);
      };
      switch (e.key) {
        case "Escape":
          e.preventDefault();
          close();
          break;
        case "ArrowDown":
          e.preventDefault();
          move(1);
          break;
        case "ArrowUp":
          e.preventDefault();
          move(-1);
          break;
        case "ArrowRight": {
          e.preventDefault();
          const it = siblings[cur];
          if (it?.submenu?.length) setPath([...path, nextIndex(it.submenu, -1, 1, registry)]);
          else openGroup((open + 1) % bar.length);
          break;
        }
        case "ArrowLeft":
          e.preventDefault();
          if (path.length > 1) setPath(path.slice(0, -1));
          else openGroup((open - 1 + bar.length) % bar.length);
          break;
        case "Enter": {
          e.preventDefault();
          const it = siblings[cur];
          if (!it) break;
          if (it.submenu?.length) setPath([...path, nextIndex(it.submenu, -1, 1, registry)]);
          else if (it.command) run(it.command);
          break;
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Alt" && altAlone && (open !== null || altMenuAllowed(e.target))) {
        altAlone = false;
        if (open === null) openGroup(0);
        else close();
      }
    };
    const onDown = (e: MouseEvent) => {
      if (open !== null && !rootRef.current?.contains(e.target as Node)) close();
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("mousedown", onDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("mousedown", onDown);
    };
  }, [bar, marks, open, path, registry, openGroup, close, run]);

  return (
    <div ref={rootRef} role="menubar" className="flex items-center gap-0.5 select-none" onMouseDown={(e) => e.preventDefault()}>
      {bar.map((g, i) => {
        const label = t(g.labelKey);
        const mark = marks[i];
        const markIdx = mark ? label.toLowerCase().indexOf(mark) : -1;
        return (
          <div key={g.id} className="relative">
            <button
              type="button"
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={open === i}
              title={collapsed ? label : undefined}
              onClick={() => (open === i ? close() : openGroup(i))}
              onMouseEnter={() => open !== null && open !== i && openGroup(i)}
              className={`flex items-center gap-1.5 px-2.5 h-7 rounded-lg text-[11px] transition-colors ${
                open === i
                  ? "bg-[var(--surface-raised)] text-[var(--txt-main)]"
                  : "text-[var(--txt-muted)] hover:text-[var(--txt-main)] hover:bg-[var(--surface-raised)]"
              }`}
            >
              {collapsed ? (
                <MenuIcon className="w-3.5 h-3.5" />
              ) : markIdx === -1 ? (
                label
              ) : (
                <span>
                  {label.slice(0, markIdx)}
                  <span className={open !== null ? "underline" : ""}>{label.slice(markIdx, markIdx + 1)}</span>
                  {label.slice(markIdx + 1)}
                </span>
              )}
            </button>
            {open === i && (
              <div data-overlay className="absolute left-0 top-full mt-1.5 z-50">
                <Panel items={g.items} path={path} depth={0} registry={registry} t={t} setPath={setPath} run={run} />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
