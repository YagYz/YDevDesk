import type { TKey } from "../i18n/index.ts";
import { useT } from "../i18n/useT";
import { useEffect, useMemo, useRef, useState } from "react";
import { Brain, PanelTop, Search, StickyNote, TerminalSquare, type LucideIcon } from "lucide-react";
import { useData } from "../context/DataContext";
import { useSettings } from "../context/SettingsContext";
import { useWorkspace } from "../context/WorkspaceContext";
import { api } from "../lib/tauri";
import { allItems, panelItems, type PaletteContext } from "../lib/palette/sources";
import { loadRecents, MODE_PREFIX, parseInput, pushRecent, rankItems, type PaletteItem, type PaletteMode } from "../lib/palette/search";
import type { UserCommand } from "../types";
import { ErrorBanner } from "./ui";

const MODES: { id: PaletteMode; label: TKey; icon: LucideIcon; placeholder: TKey }[] = [
  { id: "search", label: "omni.search", icon: Search, placeholder: "omni.search.ph" },
  { id: "command", label: "omni.command", icon: TerminalSquare, placeholder: "omni.command.ph" },
  { id: "note", label: "omni.note", icon: StickyNote, placeholder: "omni.note.ph" },
  { id: "log", label: "omni.log", icon: Brain, placeholder: "omni.log.ph" },
  { id: "panels", label: "omni.panels", icon: PanelTop, placeholder: "omni.panels.ph" },
];

const MAX_RESULTS = 50;

/** Ctrl+Shift+P komut paleti: önek olmadan arama, `>` komut, `+` not, `~` hafıza, `@` açık paneller. */
export function OmniBar({ onClose }: { onClose: () => void }) {
  const t = useT();
  const { addNote, addKnowledge, hubStatus } = useData();
  const workspace = useWorkspace();
  const { settings, themes, plugins, projectRoots, saveSettings } = useSettings();
  const [raw, setRaw] = useState("");
  const [cursor, setCursor] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [userCommands, setUserCommands] = useState<UserCommand[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const recents = useMemo(() => loadRecents(), []);

  useEffect(() => {
    inputRef.current?.focus();
    api.listUserCommands().then(setUserCommands).catch(() => {});
  }, []);

  const { mode, text } = parseInput(raw);
  const isList = mode === "search" || mode === "panels";

  const ctx = useMemo<PaletteContext>(
    () => ({ t, workspace, settings, themes, plugins, projectRoots, userCommands, saveSettings }),
    [t, workspace, settings, themes, plugins, projectRoots, userCommands, saveSettings],
  );

  const results = useMemo<PaletteItem[]>(() => {
    if (!isList) return [];
    const pool = mode === "panels" ? panelItems(ctx) : allItems(ctx);
    return rankItems(pool, text, recents).slice(0, MAX_RESULTS);
  }, [isList, mode, ctx, text, recents]);

  useEffect(() => setCursor(0), [raw]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-idx="${cursor}"]`)?.scrollIntoView({ block: "nearest" });
  }, [cursor]);

  const setMode = (m: PaletteMode) => {
    setRaw(m === "search" ? text : `${MODE_PREFIX[m]} ${text}`);
    inputRef.current?.focus();
  };

  const runItem = async (item: PaletteItem) => {
    pushRecent(item.id);
    onClose();
    try {
      await item.run();
    } catch (e) {
      console.error(`Palet komutu başarısız (${item.id})`, e);
    }
  };

  const submit = async () => {
    const value = text.trim();
    if (isList) {
      const item = results[cursor];
      if (item) await runItem(item);
      return;
    }
    if (!value) return;
    setError("");
    if (mode === "command") {
      workspace.runInTerminal(value);
      onClose();
      return;
    }
    if (mode === "note" && hubStatus !== "ok") {
      setError(t("omni.hubMissing"));
      return;
    }
    setBusy(true);
    try {
      if (mode === "note") await addNote(value);
      else await addKnowledge("Hızlı Kayıt", value);
      onClose();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Tab") {
      e.preventDefault();
      const i = MODES.findIndex((m) => m.id === mode);
      setMode(MODES[(i + (e.shiftKey ? MODES.length - 1 : 1)) % MODES.length].id);
    } else if (e.key === "Escape") {
      // Alttaki pencereler Esc'yi window'da dinliyor; oraya ulaşırsa onlar da kapanır
      e.stopPropagation();
      onClose();
    } else if (e.key === "ArrowDown" && isList) {
      e.preventDefault();
      setCursor((c) => Math.min(c + 1, Math.max(results.length - 1, 0)));
    } else if (e.key === "ArrowUp" && isList) {
      e.preventDefault();
      setCursor((c) => Math.max(c - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      void submit();
    }
  };

  const current = MODES.find((m) => m.id === mode)!;

  return (
    <div className="fixed inset-0 z-[110] flex items-start justify-center pt-[14vh] bg-black/50 backdrop-blur-sm" onMouseDown={onClose}>
      <div
        data-overlay
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
        className="w-[600px] max-w-[92vw] rounded-2xl border border-[var(--border-glow)] bg-[var(--surface)] shadow-2xl overflow-hidden"
      >
        <div className="flex gap-1 p-2 border-b border-[var(--border)]">
          {MODES.map((m) => (
            <button
              type="button"
              key={m.id}
              onClick={() => setMode(m.id)}
              title={m.id === "search" ? t("omni.noPrefix") : t("omni.prefix", { p: MODE_PREFIX[m.id] })}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] ${mode === m.id ? "bg-[var(--accent)]/15 text-[var(--accent)]" : "text-[var(--txt-muted)] hover:bg-[var(--surface-raised)]"}`}
            >
              <m.icon className="w-3.5 h-3.5" /> {t(m.label)}
            </button>
          ))}
          <span className="ml-auto text-[10px] text-[var(--txt-dim)] self-center pr-1">{t("omni.keys")}</span>
        </div>
        <input
          ref={inputRef}
          value={raw}
          onChange={(e) => setRaw(e.target.value)}
          placeholder={t(current.placeholder)}
          disabled={busy}
          className="w-full bg-transparent px-4 py-3.5 text-sm font-mono outline-none select-text"
          spellCheck={false}
        />
        {isList && (
          <div ref={listRef} className="max-h-[46vh] overflow-y-auto border-t border-[var(--border)] py-1">
            {results.length === 0 && <div className="px-4 py-3 text-xs text-[var(--txt-dim)]">{t("omni.empty")}</div>}
            {results.map((item, i) => (
              <button
                type="button"
                key={item.id}
                data-idx={i}
                onMouseMove={() => setCursor(i)}
                onClick={() => void runItem(item)}
                className={`w-full flex items-center gap-2.5 px-4 py-1.5 text-left ${i === cursor ? "bg-[var(--accent)]/12" : ""}`}
              >
                {item.icon && <item.icon className="w-3.5 h-3.5 shrink-0 text-[var(--txt-muted)]" />}
                <span className="text-xs truncate">{item.title}</span>
                {item.subtitle && <span className="text-[10px] text-[var(--txt-dim)] truncate">{item.subtitle}</span>}
                <span className="ml-auto shrink-0 text-[10px] text-[var(--txt-dim)]">{item.group}</span>
              </button>
            ))}
          </div>
        )}
        <ErrorBanner error={error} context="hub" compact className="mx-4 mb-3" />
      </div>
    </div>
  );
}
