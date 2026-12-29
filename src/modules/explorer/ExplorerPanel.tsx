import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, File, Folder, FolderOpen, FolderPlus, FilePlus, Eye, EyeOff, RefreshCw } from "lucide-react";
import { Modal } from "../../components/Modal";
import { Empty } from "../../components/ui";
import { useSettings } from "../../context/SettingsContext";
import { useWorkspace } from "../../context/WorkspaceContext";
import { useT } from "../../i18n/useT";
import { editorCommands } from "../../lib/editor/commands";
import { emitFileEvent } from "../../lib/editor/fileEvents";
import { consumeNewFileRequest, subscribeNewFile, useExplorerRoot } from "../../lib/editor/explorerStore";
import { api } from "../../lib/tauri";
import { useVisibilityPoll } from "../../lib/useVisibilityPoll";
import type { FsEntry } from "../../types";
import { joinRel, parentRel, sameEntries, sortEntries, validateName } from "./treeModel";

const IS_MAC = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform);
const HIDDEN_KEY = "ydesk.explorer.showHidden";

type Row = { rel: string; name: string; isDir: boolean; depth: number };
type Editing = { kind: "rename"; rel: string } | { kind: "new"; dir: string; isDir: boolean };
type Ctx = { x: number; y: number; rel: string | null; isDir: boolean };

function readHidden(): boolean {
  try {
    return localStorage.getItem(HIDDEN_KEY) === "1";
  } catch {
    return false;
  }
}

export default function ExplorerPanel() {
  const t = useT();
  const ws = useWorkspace();
  const { settings } = useSettings();
  const root = useExplorerRoot();

  const [showHidden, setShowHidden] = useState(readHidden);
  const [children, setChildren] = useState<Record<string, FsEntry[]>>({});
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<{ rel: string; isDir: boolean } | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [editValue, setEditValue] = useState("");
  const [editError, setEditError] = useState("");
  const [ctx, setCtx] = useState<Ctx | null>(null);
  const [confirmPermanent, setConfirmPermanent] = useState<{ rel: string; isDir: boolean } | null>(null);
  const [error, setError] = useState("");
  const wrapRef = useRef<HTMLDivElement>(null);
  const showHiddenRef = useRef(showHidden);
  showHiddenRef.current = showHidden;
  const rootRef = useRef(root);
  rootRef.current = root;

  const loadDir = useCallback(async (rel: string) => {
    const r = rootRef.current;
    if (!r) return;
    try {
      const list = await api.listDir(r, rel, showHiddenRef.current);
      if (rootRef.current !== r) return;
      setChildren((c) => ({ ...c, [rel]: sortEntries(list) }));
      setError("");
    } catch (e) {
      setError(String(e));
    }
  }, []);

  // Kök veya gizli dosya ayarı değişince ağacı sıfırla
  useEffect(() => {
    setChildren({});
    setExpanded(new Set());
    setSelected(null);
    setEditing(null);
    if (root) void loadDir("");
  }, [root, showHidden, loadDir]);

  const expandedRef = useRef(expanded);
  expandedRef.current = expanded;
  const refreshAll = useCallback(() => {
    setChildren({});
    void loadDir("");
    expandedRef.current.forEach((rel) => void loadDir(rel));
  }, [loadDir]);

  // Diskte oluşan/silinen/taşınan dosyalar için sessiz yenileme: açık klasörleri ~2 sn'de bir karşılaştırır
  const childrenRef = useRef(children);
  childrenRef.current = children;
  const editingRef = useRef(editing);
  editingRef.current = editing;
  useVisibilityPoll(
    async () => {
      const r = rootRef.current;
      if (!r || editingRef.current) return;
      const dirs = ["", ...expandedRef.current];
      const results = await Promise.all(
        dirs.map(async (rel) => {
          try {
            return { rel, list: sortEntries(await api.listDir(r, rel, showHiddenRef.current)) };
          } catch {
            return { rel, list: null };
          }
        }),
      );
      if (rootRef.current !== r) return;
      const changed = results.filter((x) => x.list && !sameEntries(childrenRef.current[x.rel], x.list));
      const gone = results.filter((x) => x.list === null && x.rel !== "").map((x) => x.rel);
      if (changed.length === 0 && gone.length === 0) return;
      setChildren((c) => {
        const next = { ...c };
        for (const x of changed) next[x.rel] = x.list as FsEntry[];
        for (const rel of gone) delete next[rel];
        return next;
      });
      if (gone.length > 0) {
        setExpanded((ex) => {
          const next = new Set(ex);
          gone.forEach((rel) => next.delete(rel));
          return next;
        });
      }
    },
    2000,
    !!root,
  );

  const toggleDir = useCallback(
    (rel: string) => {
      setExpanded((cur) => {
        const next = new Set(cur);
        if (next.has(rel)) next.delete(rel);
        else {
          next.add(rel);
          void loadDir(rel);
        }
        return next;
      });
    },
    [loadDir],
  );

  const toggleHidden = () => {
    const next = !showHidden;
    try {
      localStorage.setItem(HIDDEN_KEY, next ? "1" : "0");
    } catch {
      /* sessiz */
    }
    setShowHidden(next);
  };

  // Seçili klasörün (veya seçili dosyanın üst klasörünün) altında satır içi yeni giriş
  const beginNew = useCallback(
    (isDir: boolean, dirOverride?: string) => {
      if (!rootRef.current) return;
      const dir = dirOverride ?? (selected ? (selected.isDir ? selected.rel : parentRel(selected.rel)) : "");
      if (dir) {
        setExpanded((cur) => new Set(cur).add(dir));
        if (!children[dir]) void loadDir(dir);
      }
      setEditing({ kind: "new", dir, isDir });
      setEditValue("");
      setEditError("");
    },
    [selected, children, loadDir],
  );
  const beginNewRef = useRef(beginNew);
  beginNewRef.current = beginNew;

  // Menüden "Yeni dosya" isteği (panel sonradan açıldıysa bekleyen istek de tüketilir)
  useEffect(() => {
    const run = () => {
      if (rootRef.current && consumeNewFileRequest()) beginNewRef.current(false);
    };
    run();
    return subscribeNewFile(run);
  }, [root]);

  const beginRename = (rel: string) => {
    const name = rel.split("/").pop() ?? rel;
    setEditing({ kind: "rename", rel });
    setEditValue(name);
    setEditError("");
  };

  const commitEdit = async () => {
    if (!editing || !root) return;
    const check = validateName(editValue);
    if (check !== "ok") {
      setEditError(t(check === "empty" ? "editor.explorer.nameEmpty" : "editor.explorer.nameInvalid"));
      return;
    }
    const name = editValue.trim();
    try {
      if (editing.kind === "rename") {
        const to = joinRel(parentRel(editing.rel), name);
        if (to === editing.rel) {
          setEditing(null);
          return;
        }
        await api.renameEntry(root, editing.rel, to);
        emitFileEvent({ type: "renamed", root, from: editing.rel, to });
        const sel = selected && selected.rel === editing.rel ? { rel: to, isDir: selected.isDir } : selected;
        setEditing(null);
        setSelected(sel);
        await loadDir(parentRel(editing.rel));
        if (sel?.isDir && expanded.has(editing.rel)) {
          // açık klasör taşındı: eski anahtarları bırak, yenisini yükle
          setExpanded((cur) => {
            const next = new Set(cur);
            next.delete(editing.rel);
            next.add(to);
            return next;
          });
          void loadDir(to);
        }
      } else {
        const rel = joinRel(editing.dir, name);
        await api.createEntry(root, rel, editing.isDir);
        setEditing(null);
        setSelected({ rel, isDir: editing.isDir });
        await loadDir(editing.dir);
        if (!editing.isDir) ws.openFile({ root, rel });
      }
    } catch (e) {
      setEditError(String(e));
    }
  };

  const doDelete = async (rel: string, permanent: boolean) => {
    if (!root) return;
    try {
      await api.deleteEntry(root, rel, permanent);
      emitFileEvent({ type: "deleted", root, rel });
      if (selected?.rel === rel) setSelected(null);
      await loadDir(parentRel(rel));
    } catch (e) {
      setError(String(e));
    }
  };

  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    const walk = (dir: string, depth: number) => {
      for (const e of children[dir] ?? []) {
        const rel = joinRel(dir, e.name);
        out.push({ rel, name: e.name, isDir: e.is_dir, depth });
        if (e.is_dir && expanded.has(rel)) walk(rel, depth + 1);
      }
    };
    walk("", 0);
    return out;
  }, [children, expanded]);

  const openRow = (r: Row) => {
    if (!root) return;
    if (r.isDir) toggleDir(r.rel);
    else ws.openFile({ root, rel: r.rel });
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).tagName === "INPUT") return;
    const idx = selected ? rows.findIndex((r) => r.rel === selected.rel) : -1;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = rows[Math.max(0, Math.min(rows.length - 1, idx + (e.key === "ArrowDown" ? 1 : -1)))];
      if (next) setSelected({ rel: next.rel, isDir: next.isDir });
    } else if (e.key === "Enter" && idx >= 0) {
      e.preventDefault();
      openRow(rows[idx]);
    } else if (e.key === "F2" && selected) {
      e.preventDefault();
      beginRename(selected.rel);
    } else if (selected) {
      // Delete: çöp kutusu; Shift+Delete: kalıcı (ayrı onay). Mac: Cmd+Backspace / Cmd+Shift+Backspace.
      const trash = e.key === "Delete" ? !e.shiftKey : IS_MAC && e.metaKey && e.key === "Backspace" && !e.shiftKey;
      const permanent = e.key === "Delete" ? e.shiftKey : IS_MAC && e.metaKey && e.key === "Backspace" && e.shiftKey;
      if (trash) {
        e.preventDefault();
        void doDelete(selected.rel, false);
      } else if (permanent) {
        e.preventDefault();
        setConfirmPermanent(selected);
      }
    }
  };

  // Bağlam menüsünü dışarı tıklayınca / Esc ile kapat
  useEffect(() => {
    if (!ctx) return;
    const close = () => setCtx(null);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", close);
    };
  }, [ctx]);

  const delTrashHint = IS_MAC ? "⌘⌫" : "Del";
  const delPermHint = IS_MAC ? "⌘⇧⌫" : "Shift+Del";

  if (!root) {
    const recents = settings.recent_folders ?? [];
    return (
      <div className="h-full overflow-auto p-3 flex flex-col gap-3 text-[var(--txt-main)]">
        <Empty icon={<FolderOpen className="w-6 h-6" />} title={t("editor.explorer.noFolder")} hint={t("editor.explorer.noFolderHint")} />
        <button
          onClick={() => void editorCommands.openFolder()}
          className="px-3 py-1.5 rounded-lg text-xs bg-[var(--accent)] text-black font-semibold hover:brightness-110"
        >
          {t("editor.explorer.openFolder")}
        </button>
        {recents.length > 0 && (
          <div>
            <div className="text-[10px] uppercase tracking-wider text-[var(--txt-dim)] mb-1">{t("editor.explorer.recent")}</div>
            {recents.map((p) => (
              <button
                key={p}
                onClick={() => editorCommands.openRecent(p)}
                title={p}
                className="w-full text-left truncate text-[11px] px-2 py-1 rounded hover:bg-[var(--surface-raised)] text-[var(--txt-muted)]"
              >
                {p}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  const rootName = root.split(/[/\\]/).filter(Boolean).pop() ?? root;
  const iconBtn = "p-1 rounded-md text-[var(--txt-muted)] hover:text-[var(--accent)] hover:bg-[var(--surface-raised)]";

  const editRow = (depth: number, isDir: boolean) => (
    <div className="flex items-center gap-1 py-0.5" style={{ paddingLeft: 8 + depth * 12 }}>
      <span className="w-3.5 shrink-0" />
      {isDir ? <Folder className="w-3.5 h-3.5 shrink-0 text-[var(--accent)]" /> : <File className="w-3.5 h-3.5 shrink-0 text-[var(--txt-muted)]" />}
      <div className="min-w-0 flex-1">
        <input
          autoFocus
          value={editValue}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => {
            setEditValue(e.target.value);
            setEditError("");
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") void commitEdit();
            else if (e.key === "Escape") setEditing(null);
            e.stopPropagation();
          }}
          onBlur={() => setEditing(null)}
          className={`w-full bg-[var(--bg)] text-xs px-1 py-0.5 rounded border outline-none ${editError ? "border-[var(--err)]" : "border-[var(--accent)]"}`}
        />
        {editError && <div className="text-[10px] text-[var(--err)] break-words">{editError}</div>}
      </div>
    </div>
  );

  return (
    <div ref={wrapRef} className="h-full flex flex-col text-[var(--txt-main)] outline-none" tabIndex={0} onKeyDown={onKeyDown}>
      <div className="flex items-center gap-1 px-2 py-1.5 border-b border-[var(--border)] shrink-0">
        <FolderOpen className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
        <span className="text-xs font-medium truncate flex-1" title={root}>
          {rootName}
        </span>
        <button className={iconBtn} title={t("editor.explorer.newFile")} onClick={() => beginNew(false)}>
          <FilePlus className="w-3.5 h-3.5" />
        </button>
        <button className={iconBtn} title={t("editor.explorer.newFolder")} onClick={() => beginNew(true)}>
          <FolderPlus className="w-3.5 h-3.5" />
        </button>
        <button className={iconBtn} title={t(showHidden ? "editor.explorer.hideHidden" : "editor.explorer.showHidden")} onClick={toggleHidden}>
          {showHidden ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
        </button>
        <button className={iconBtn} title={t("editor.explorer.refresh")} onClick={refreshAll}>
          <RefreshCw className="w-3.5 h-3.5" />
        </button>
        <button className={iconBtn} title={t("editor.explorer.openFolder")} onClick={() => void editorCommands.openFolder()}>
          <Folder className="w-3.5 h-3.5" />
        </button>
      </div>

      {error && <div className="px-2 py-1 text-[11px] text-[var(--err)] break-words border-b border-[var(--border)]">{error}</div>}

      <div
        className="flex-1 min-h-0 overflow-auto py-1"
        onContextMenu={(e) => {
          e.preventDefault();
          setCtx({ x: e.clientX, y: e.clientY, rel: null, isDir: true });
        }}
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) setSelected(null);
        }}
      >
        {editing?.kind === "new" && editing.dir === "" && editRow(0, editing.isDir)}
        {rows.map((r) => {
          const isSel = selected?.rel === r.rel;
          const isOpen = r.isDir && expanded.has(r.rel);
          const renaming = editing?.kind === "rename" && editing.rel === r.rel;
          return (
            <div key={r.rel}>
              {renaming ? (
                editRow(r.depth, r.isDir)
              ) : (
                <div
                  className={`flex items-center gap-1 py-0.5 pr-2 cursor-pointer text-xs select-none ${
                    isSel ? "bg-[var(--surface-raised)] text-[var(--accent)]" : "hover:bg-[var(--surface-raised)]"
                  }`}
                  style={{ paddingLeft: 8 + r.depth * 12 }}
                  onClick={() => {
                    setSelected({ rel: r.rel, isDir: r.isDir });
                    wrapRef.current?.focus();
                    if (r.isDir) toggleDir(r.rel);
                  }}
                  onDoubleClick={() => !r.isDir && openRow(r)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setSelected({ rel: r.rel, isDir: r.isDir });
                    setCtx({ x: e.clientX, y: e.clientY, rel: r.rel, isDir: r.isDir });
                  }}
                >
                  {r.isDir ? (
                    isOpen ? <ChevronDown className="w-3.5 h-3.5 shrink-0" /> : <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <span className="w-3.5 shrink-0" />
                  )}
                  {r.isDir ? (
                    isOpen ? <FolderOpen className="w-3.5 h-3.5 shrink-0 text-[var(--accent)]" /> : <Folder className="w-3.5 h-3.5 shrink-0 text-[var(--accent)]" />
                  ) : (
                    <File className="w-3.5 h-3.5 shrink-0 text-[var(--txt-muted)]" />
                  )}
                  <span className="truncate">{r.name}</span>
                </div>
              )}
              {editing?.kind === "new" && editing.dir === r.rel && isOpen && editRow(r.depth + 1, editing.isDir)}
            </div>
          );
        })}
        {rows.length === 0 && !error && !editing && (
          <div className="px-3 py-4 text-[11px] text-[var(--txt-dim)]">{t("editor.explorer.empty")}</div>
        )}
      </div>

      {ctx && (
        <div
          data-overlay
          className="fixed z-[200] min-w-44 rounded-lg border border-[var(--border-glow)] bg-[var(--surface)] shadow-2xl p-1 text-xs"
          style={{ left: ctx.x, top: ctx.y }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          {[
            { label: t("editor.explorer.newFile"), run: () => beginNew(false, ctx.rel ? (ctx.isDir ? ctx.rel : parentRel(ctx.rel)) : ""), show: true },
            { label: t("editor.explorer.newFolder"), run: () => beginNew(true, ctx.rel ? (ctx.isDir ? ctx.rel : parentRel(ctx.rel)) : ""), show: true },
            { label: t("editor.explorer.rename"), hint: "F2", run: () => ctx.rel && beginRename(ctx.rel), show: !!ctx.rel },
            { label: t("editor.explorer.delete"), hint: delTrashHint, run: () => ctx.rel && void doDelete(ctx.rel, false), show: !!ctx.rel },
            { label: t("editor.explorer.deletePermanent"), hint: delPermHint, run: () => ctx.rel && setConfirmPermanent({ rel: ctx.rel, isDir: ctx.isDir }), show: !!ctx.rel },
          ]
            .filter((i) => i.show)
            .map((i) => (
              <button
                key={i.label}
                className="w-full flex items-center justify-between gap-4 px-2.5 py-1.5 rounded text-left hover:bg-[var(--surface-raised)]"
                onClick={() => {
                  setCtx(null);
                  i.run();
                }}
              >
                <span>{i.label}</span>
                {i.hint && <span className="font-mono text-[10px] text-[var(--txt-dim)]">{i.hint}</span>}
              </button>
            ))}
        </div>
      )}

      {confirmPermanent && (
        <Modal title={t("editor.explorer.permanentTitle")} onClose={() => setConfirmPermanent(null)} width={420}>
          <p className="text-xs text-[var(--txt-main)] break-words">
            {t(confirmPermanent.isDir ? "editor.explorer.permanentBodyDir" : "editor.explorer.permanentBodyFile", { name: confirmPermanent.rel })}
          </p>
          <p className="text-xs text-[var(--err)] mt-2">{t("editor.explorer.permanentWarn")}</p>
          <div className="flex justify-end gap-2 mt-4">
            <button
              autoFocus
              className="px-3 py-1.5 rounded-lg text-xs border border-[var(--border-glow)] hover:bg-[var(--surface-raised)]"
              onClick={() => setConfirmPermanent(null)}
            >
              {t("editor.cancel")}
            </button>
            <button
              className="px-3 py-1.5 rounded-lg text-xs bg-[var(--err)] text-black font-semibold hover:brightness-110"
              onClick={() => {
                const target = confirmPermanent;
                setConfirmPermanent(null);
                void doDelete(target.rel, true);
              }}
            >
              {t("editor.explorer.deletePermanentConfirm")}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
