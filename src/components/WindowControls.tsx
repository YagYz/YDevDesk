import { useT } from "../i18n/useT";
import { Minus, Square, X } from "lucide-react";
import { api } from "../lib/tauri";
import type { WindowControlsStyle } from "../types";

const run = (fn: () => Promise<void>) => () => fn().catch(console.error);
const winBtn = "flex items-center justify-center w-9 h-7 rounded-md text-[var(--txt-muted)] hover:text-[var(--txt-main)] hover:bg-[var(--surface-raised)] transition-colors";

export function WindowControls({ variant }: { variant: WindowControlsStyle }) {
  const t = useT();
  if (variant === "windows") {
    return (
      <div className="flex items-center ml-1">
        <button type="button" onClick={run(api.windowMinimize)} className={winBtn} title={t("window.minimize")}>
          <Minus className="w-3.5 h-3.5" />
        </button>
        <button type="button" onClick={run(api.windowToggleMaximize)} className={winBtn} title={t("window.maximize")}>
          <Square className="w-3 h-3" />
        </button>
        <button type="button" onClick={run(api.windowClose)} className={`${winBtn} hover:!bg-red-600 hover:!text-white`} title={t("common.close")}>
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-1.5 mr-1" data-tauri-drag-region>
      <button type="button" onClick={run(api.windowClose)} className="w-3 h-3 rounded-full bg-[#ff5f57] hover:brightness-125" title={t("common.close")} />
      <button type="button" onClick={run(api.windowMinimize)} className="w-3 h-3 rounded-full bg-[#febc2e] hover:brightness-125" title={t("window.minimize")} />
      <button type="button" onClick={run(api.windowToggleMaximize)} className="w-3 h-3 rounded-full bg-[#28c840] hover:brightness-125" title={t("window.maximize")} />
    </div>
  );
}
