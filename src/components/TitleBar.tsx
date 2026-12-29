import { presetDesc } from "../i18n/labels";
import { useEffect, useRef, useState } from "react";
import { Plus, Search, Settings, SquareTerminal, Zap } from "lucide-react";
import { useWorkspace } from "../context/WorkspaceContext";
import { useSettings } from "../context/SettingsContext";
import { Menu, MenuItem } from "./Menu";
import { MenuBar } from "../menu/MenuBar";
import { useMenu } from "../menu/MenuProvider";
import { useT } from "../i18n/useT";
import { isMac } from "../lib/platform";
import { chooseLeftMode, estimateMenusWidth } from "./titlebarLayout";
import { WindowControls } from "./WindowControls";
import { bypassCommand } from "../lib/bypass";
import { formatAccel } from "../menu/accelerator";
import { accelOf, shortcutDefs } from "../menu/keybindings";

const btn = "flex items-center gap-1.5 px-2.5 h-7 rounded-lg text-[11px] text-[var(--txt-muted)] hover:text-[var(--txt-main)] hover:bg-[var(--surface-raised)] transition-colors";

export function TitleBar({ onSettings }: { onSettings: () => void }) {
  const ws = useWorkspace();
  const { settings } = useSettings();
  const { groups, registry } = useMenu();
  const t = useT();
  const paletteDef = shortcutDefs(isMac).find((d) => d.id === "view.palette")!;
  const paletteAccel = accelOf(paletteDef, settings.keybindings ?? {});
  const paletteKeys = paletteAccel && formatAccel(paletteAccel, isMac);
  const headerRef = useRef<HTMLElement>(null);
  const [headerWidth, setHeaderWidth] = useState(1440);
  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setHeaderWidth(el.clientWidth));
    ro.observe(el);
    setHeaderWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  // Komut paleti kutusu pencerenin tam ortasında sabit kalır; sol sütun taşacaksa önce menüler ☰'e, sonra "Yeni oturum" simgeye iner.
  const OMNI_WIDTH = 320;
  const leftMode = isMac
    ? "full"
    : chooseLeftMode({
        available: headerWidth / 2 - OMNI_WIDTH / 2 - 24,
        logo: 120 + (settings.window_controls !== "windows" ? 64 : 0),
        menus: estimateMenusWidth(groups.map((g) => t(g.labelKey))),
        hamburger: 36,
        session: 112,
        sessionIcon: 32,
      });
  const sessionCompact = leftMode === "compactSession";

  return (
    <header ref={headerRef} data-tauri-drag-region className="h-10 shrink-0 grid grid-cols-[1fr_auto_1fr] items-center gap-2 pl-3 pr-2 border-b border-[var(--border)] bg-[var(--surface)]">
      <div data-tauri-drag-region className="flex items-center gap-2 min-w-0 h-full">
      {settings.window_controls !== "windows" && <WindowControls variant="mac" />}
      <div className="flex items-center gap-1.5 mr-0.5 select-none" data-tauri-drag-region>
        <img src="/logo.png" alt="YDevDesk" className="w-6 h-6 rounded-md object-contain shadow-sm" />
        <span className="text-xs font-semibold tracking-wide text-[var(--txt-main)]">
          YDev<span className="text-[var(--accent)]">Desk</span>
        </span>
      </div>
      {!isMac && <MenuBar groups={groups} registry={registry} collapsed={leftMode !== "full"} />}

      <Menu
        trigger={() => (
          <button className={btn} title={sessionCompact ? t("titlebar.newSession") : undefined}>
            <Plus className="w-3.5 h-3.5" />{sessionCompact ? null : t("titlebar.newSession")}
          </button>
        )}
      >
        {(close) =>
          settings.terminal_presets.map((p) => {
            const bypass = bypassCommand(p.initCmd);
            const open = (title: string, initCmd?: string) => {
              ws.openTerminal({ title, initCmd, kind: p.kind });
              close();
            };
            return (
              <div key={p.id} className="flex items-center gap-1">
                <div className="flex-1 min-w-0">
                  <MenuItem
                    icon={<SquareTerminal className="w-3.5 h-3.5" />}
                    title={p.title}
                    description={presetDesc(t, p)}
                    onClick={() => open(p.title, p.initCmd)}
                  />
                </div>
                {bypass && (
                  <button
                    type="button"
                    onClick={() => open(`${p.title} (Bypass)`, bypass)}
                    title={t("common.startBypass")}
                    aria-label={`${p.title}: ${t("common.startBypass")}`}
                    className="shrink-0 p-1.5 rounded-lg text-[var(--txt-dim)] hover:bg-amber-500/15 hover:text-amber-300 cursor-pointer"
                  >
                    <Zap className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            );
          })
        }
      </Menu>

      </div>

      <button
        type="button"
        onClick={ws.openOmniBar}
        title={paletteKeys ? t("palette.titleKeys", { keys: paletteKeys }) : t("palette.title")}
        className="justify-self-center flex items-center gap-2 px-3 h-7 w-[320px] max-w-[34vw] min-w-[160px] rounded-lg border border-[var(--border)] bg-[var(--bg)]/80 hover:border-[var(--accent)]/50 text-[11px] text-[var(--txt-dim)] hover:text-[var(--txt-main)] transition-colors cursor-pointer"
      >
        <Search className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
        <span className="truncate">{t("palette.box")}</span>
        {paletteKeys && <kbd className="ml-auto px-1.5 py-0.5 rounded bg-[var(--surface-raised)] border border-[var(--border)] text-[10px] font-mono text-[var(--txt-muted)] shrink-0">
          {paletteKeys}
        </kbd>}
      </button>

      <div data-tauri-drag-region className="flex items-center justify-end gap-1 min-w-0 h-full">
        <button
          type="button"
          onClick={() => ws.openTerminal({ title: "Terminal", kind: "shell" })}
          className={btn}
          title={t("common.newTerminal")}
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
        <button type="button" onClick={onSettings} className={btn} title={t("common.settings")}>
          <Settings className="w-3.5 h-3.5" />
        </button>
        {settings.window_controls === "windows" && <WindowControls variant="windows" />}
      </div>
    </header>
  );
}
