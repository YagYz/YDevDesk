import { useCallback, useEffect, useRef, useState } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import { AlertTriangle, FileWarning, Eye, GitCompare, Play, Save, Wand2 } from "lucide-react";
import { Modal } from "../components/Modal";
import { useSettings } from "../context/SettingsContext";
import { useT } from "../i18n/useT";
import { useWorkspace } from "../context/WorkspaceContext";
import { MarkdownView } from "../components/MarkdownView";
import { buildRunCommand, isMarkdown, shellKindFromName, type ShellKind } from "../lib/editor/runCommand";
import { canFormat, registerPrettier } from "../lib/editor/prettierFormat";
import { decideExternalChange } from "../lib/editor/externalChange";
import { registerEditor, registerModelDisposer, requestPanelClose } from "../lib/editor/editorRegistry";
import { subscribeFileEvents } from "../lib/editor/fileEvents";
import { EDITOR_ACTION_EVENT } from "../menu/events";
import { api } from "../lib/tauri";
import { useVisibilityPoll } from "../lib/useVisibilityPoll";
import type { monaco as MonacoNs } from "../lib/editor/monacoSetup";

import { closingTagFor } from "../lib/editor/autoCloseTag";
import { onModelOpened, onModelSaved } from "../lib/lsp/registry";
import { consumeReveal, REVEAL_EVENT, sameFile, type RevealRequest } from "../lib/lsp/reveal";

const AUTO_CLOSE_LANGS = new Set(["html", "handlebars", "razor"]);

type Params = { root: string; rel: string };
type Banner = "conflict" | "deleted" | null;

/** Rust hata dizesini kullanıcıya anlaşılır metne çevirir (boyut/ikili/UTF-8 sınırları). */
function friendlyReadError(raw: string, t: ReturnType<typeof useT>): string {
  if (/5 MB|çok büyük/i.test(raw)) return t("editor.error.tooLarge");
  if (/ikili/i.test(raw)) return t("editor.error.binary");
  if (/UTF-8/i.test(raw)) return t("editor.error.notUtf8");
  return raw;
}

export default function EditorPanel({ api: panelApi, params }: IDockviewPanelProps<Params>) {
  const t = useT();
  const { runInRunTerminal } = useWorkspace();
  const [shellKind, setShellKind] = useState<ShellKind>("posix");
  useEffect(() => {
    api.defaultShellName().then((n) => setShellKind(shellKindFromName(n, /windows/i.test(navigator.userAgent)))).catch(() => {});
  }, []);
  const { settings } = useSettings();
  const disabledExtRef = useRef<string[]>([]);
  disabledExtRef.current = settings.disabled_extensions ?? [];
  const { root, rel } = params;
  const name = rel.split("/").pop() ?? rel;
  const key = `${root}::${rel}`;

  const hostRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<MonacoNs.editor.IStandaloneCodeEditor | null>(null);
  const modelRef = useRef<MonacoNs.editor.ITextModel | null>(null);
  const monacoRef = useRef<typeof MonacoNs | null>(null);
  const mtimeRef = useRef(0);
  const savedVersionRef = useRef(0);
  const dirtyRef = useRef(false);
  const bannerRef = useRef<Banner>(null);
  const lastDiskMtimeRef = useRef<number | null>(null);
  const savingRef = useRef(false);

  const [phase, setPhase] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [dirty, setDirtyState] = useState(false);
  const [banner, setBannerState] = useState<Banner>(null);
  const [saveConflict, setSaveConflict] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [diffOn, setDiffOn] = useState(false);
  const [diffNote, setDiffNote] = useState("");
  const diffHostRef = useRef<HTMLDivElement>(null);
  /** Markdown önizlemesi: editördeki (kaydedilmemiş dahil) metin; null = kapalı. */
  const [preview, setPreview] = useState<string | null>(null);
  const headTextRef = useRef("");

  const setDirty = useCallback((v: boolean) => {
    dirtyRef.current = v;
    setDirtyState(v);
  }, []);
  const setBanner = useCallback((v: Banner) => {
    bannerRef.current = v;
    setBannerState(v);
  }, []);

  // Sekme başlığı: kirliyse "●" öneki
  useEffect(() => {
    panelApi.setTitle(`${dirty ? "● " : ""}${name}`);
  }, [dirty, name, panelApi]);

  const recomputeDirty = useCallback(() => {
    const m = modelRef.current;
    if (!m) return;
    setDirty(m.getAlternativeVersionId() !== savedVersionRef.current);
  }, [setDirty]);

  /** `force`: diskteki sürümü bilerek ezer (çatışma onayı ya da silinmiş dosyayı yeniden oluşturma). */
  const save = useCallback(
    async (force = false): Promise<boolean> => {
      const m = modelRef.current;
      if (!m || savingRef.current) return false;
      savingRef.current = true;
      setSaveError("");
      try {
        const overwrite = force || bannerRef.current === "deleted";
        const newMtime = await api.writeFile(root, rel, m.getValue(), overwrite ? undefined : mtimeRef.current);
        mtimeRef.current = newMtime;
        lastDiskMtimeRef.current = newMtime;
        savedVersionRef.current = m.getAlternativeVersionId();
        setDirty(false);
        setBanner(null);
        setSaveConflict(false);
        onModelSaved(m);
        return true;
      } catch (e) {
        const msg = String(e);
        if (msg.includes("MTIME_CONFLICT")) {
          panelApi.setActive(); // onay penceresi panel içinde; gizli sekmedeyse öne al
          setSaveConflict(true);
        }
        else setSaveError(msg);
        return false;
      } finally {
        savingRef.current = false;
      }
    },
    [root, rel, setDirty, setBanner, panelApi],
  );
  const saveRef = useRef(save);
  saveRef.current = save;

  /** Diskteki içeriği editöre alır (imleç ve kaydırma korunur). */
  const reloadFromDisk = useCallback(async () => {
    const m = modelRef.current;
    if (!m) return;
    try {
      const fc = await api.readFile(root, rel);
      const ed = editorRef.current;
      const view = ed?.saveViewState();
      m.setValue(fc.content);
      if (view) ed?.restoreViewState(view);
      mtimeRef.current = fc.mtime_ms;
      lastDiskMtimeRef.current = fc.mtime_ms;
      savedVersionRef.current = m.getAlternativeVersionId();
      setDirty(false);
      setBanner(null);
      setSaveConflict(false);
    } catch (e) {
      setSaveError(friendlyReadError(String(e), t));
    }
  }, [root, rel, setDirty, setBanner, t]);

  // Editörü ve modeli kur
  useEffect(() => {
    let cancelled = false;
    let disposeEditor: (() => void) | null = null;
    (async () => {
      try {
        const [fc, setup, cache] = await Promise.all([
          api.readFile(root, rel),
          import("../lib/editor/monacoSetup"),
          import("../lib/editor/modelCache"),
        ]);
        if (cancelled) return;
        setup.setupMonaco();
        registerPrettier(setup.monaco);
        const reg = await import("../lib/extensions/register");
        try {
          // Eklenti dilleri/temaları editör oluşmadan kaydedilsin (hata editörü engellemez)
          await reg.syncExtensions(disabledExtRef.current);
        } catch (e) {
          console.warn("Eklentiler yüklenemedi:", e);
        }
        try {
          // VS Code gibi TextMate renklendirmesi: dilin grammar'ı model oluşmadan yüklenir
          await reg.ensureBuiltinHighlight(setup.detectLanguage(rel));
        } catch (e) {
          console.warn("Renklendirme yüklenemedi:", e);
        }
        if (cancelled || !hostRef.current) return;
        const { monaco } = setup;
        monacoRef.current = monaco;
        const existed = cache.hasModel(key);
        const model = cache.getModel(key, fc.content, setup.detectLanguage(rel));
        modelRef.current = model;
        const prev = existed ? cache.getMeta(key) : undefined;
        if (prev) {
          mtimeRef.current = prev.mtime;
          savedVersionRef.current = prev.savedVersion;
        } else {
          mtimeRef.current = fc.mtime_ms;
          savedVersionRef.current = model.getAlternativeVersionId();
        }
        lastDiskMtimeRef.current = fc.mtime_ms;
        registerModelDisposer(panelApi.id, () => cache.disposeModel(key));

        const editor = monaco.editor.create(hostRef.current, {
          model,
          automaticLayout: true,
          minimap: { enabled: true },
          lineNumbers: "on",
          scrollBeyondLastLine: false,
          fontSize: 13,
          fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
          tabSize: 4,
          insertSpaces: true,
          detectIndentation: false,
          tabCompletion: "on",
          quickSuggestions: { other: true, comments: false, strings: true },
          autoClosingBrackets: "languageDefined",
          autoClosingQuotes: "languageDefined",
          linkedEditing: true,
        });
        // HTML'de `<div>` yazınca `</div>` otomatik eklenir (tek karakterlik `>` girişi)
        const typeSub = model.onDidChangeContent((ev) => {
          if (ev.isUndoing || ev.isRedoing || ev.changes.length !== 1) return;
          const ch = ev.changes[0];
          if (ch.text !== ">" || ch.rangeLength !== 0 || !AUTO_CLOSE_LANGS.has(model.getLanguageId())) return;
          const line = ch.range.startLineNumber;
          const col = ch.range.startColumn + 1;
          window.setTimeout(() => {
            const pos = editor.getPosition();
            if (model.isDisposed() || !pos || pos.lineNumber !== line || pos.column !== col) return;
            const closing = closingTagFor(model.getValueInRange({ startLineNumber: line, startColumn: 1, endLineNumber: line, endColumn: col }));
            if (!closing) return;
            editor.executeEdits("auto-close-tag", [{ range: { startLineNumber: line, startColumn: col, endLineNumber: line, endColumn: col }, text: closing }]);
            editor.setPosition(pos);
          }, 0);
        });
        editorRef.current = editor;
        // Dil sunucusu (LSP): uygun sunucuyu bul/başlat, belgeyi bağla
        void onModelOpened({ monaco, model, root, rel });
        const pendingReveal = consumeReveal(`${root}/${rel}`);
        if (pendingReveal) {
          editor.setPosition({ lineNumber: pendingReveal.line, column: pendingReveal.column });
          editor.revealPositionInCenter({ lineNumber: pendingReveal.line, column: pendingReveal.column });
        }
        // Kısayol burada bağlanmaz: Kaydet tuşu ayarlardan değiştirilebilir, menü kısayolu (file.save) etkin editörü kaydeder.
        const saveAction = editor.addAction({
          id: "ydevdesk.file.save",
          label: t("editor.save"),
          run: () => void saveRef.current(),
        });
        const sub = model.onDidChangeContent(() => {
          cache.setMeta(key, { mtime: mtimeRef.current, savedVersion: savedVersionRef.current });
          recomputeDirty();
        });
        cache.setMeta(key, { mtime: mtimeRef.current, savedVersion: savedVersionRef.current });
        recomputeDirty();
        disposeEditor = () => {
          cache.setMeta(key, { mtime: mtimeRef.current, savedVersion: savedVersionRef.current });
          sub.dispose();
          typeSub.dispose();
          saveAction.dispose();
          editor.dispose();
          editorRef.current = null;
        };
        setPhase("ready");
      } catch (e) {
        if (cancelled) return;
        setError(friendlyReadError(String(e), t));
        setPhase("error");
      }
    })();
    return () => {
      cancelled = true;
      disposeEditor?.();
    };
    // yalnızca dosya kimliği değişince yeniden kur
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root, rel]);

  // Menü / sekme komutları için kayıt
  useEffect(
    () =>
      registerEditor(panelApi.id, {
        save: () => saveRef.current(),
        isDirty: () => dirtyRef.current,
        requestClose: () => requestPanelClose(panelApi.id),
      }),
    [panelApi],
  );

  // Explorer'daki yeniden adlandırma/silme: sekme yeni yolu izler (kirli içerik korunur) ya da "silindi" şeridi gösterir
  useEffect(
    () =>
      subscribeFileEvents((ev) => {
        if (ev.root !== root) return;
        if (ev.type === "renamed") {
          if (rel !== ev.from && !rel.startsWith(`${ev.from}/`)) return;
          const newRel = ev.to + rel.slice(ev.from.length);
          void import("../lib/editor/modelCache").then((cache) => {
            cache.rekeyModel(`${root}::${rel}`, `${root}::${newRel}`);
            panelApi.updateParameters({ root, rel: newRel });
          });
        } else if (rel === ev.rel || rel.startsWith(`${ev.rel}/`)) {
          setBanner("deleted");
        }
      }),
    [root, rel, panelApi, setBanner],
  );

  // Sorunlar paneli / tanıma git: "şu satıra git" (editör zaten açıksa)
  useEffect(() => {
    const onReveal = (ev: Event) => {
      const d = (ev as CustomEvent<RevealRequest>).detail;
      if (!d || !sameFile(d.file, `${root}/${rel}`)) return;
      const ed = editorRef.current;
      if (!ed) return; // panel henüz kurulmadı: istek `consumeReveal` ile alınır
      consumeReveal(d.file);
      ed.setPosition({ lineNumber: d.line, column: d.column });
      ed.revealPositionInCenter({ lineNumber: d.line, column: d.column });
      ed.focus();
    };
    window.addEventListener(REVEAL_EVENT, onReveal);
    return () => window.removeEventListener(REVEAL_EVENT, onReveal);
  }, [root, rel]);

  // Menüden Bul / Değiştir (yalnızca etkin editör paneli yanıtlar)
  useEffect(() => {
    const onAction = (e: Event) => {
      if (!panelApi.isActive) return;
      const kind = (e as CustomEvent<string>).detail;
      editorRef.current?.getAction(kind === "replace" ? "editor.action.startFindReplace" : "actions.find")?.run();
    };
    window.addEventListener(EDITOR_ACTION_EVENT, onAction);
    return () => window.removeEventListener(EDITOR_ACTION_EVENT, onAction);
  }, [panelApi]);

  /** HEAD sürümüyle yan yana karşılaştırma (Monaco diff editörü; sağ taraf düzenlenebilir ve aynı modeli paylaşır). */
  const toggleDiff = useCallback(async () => {
    if (diffOn) {
      setDiffOn(false);
      return;
    }
    try {
      const head = await api.gitShowHead(root, rel);
      headTextRef.current = head ?? "";
      setDiffNote(head === null ? t("editor.diff.noHead") : "");
      setDiffOn(true);
    } catch (e) {
      setSaveError(String(e));
    }
  }, [diffOn, root, rel, t]);

  useEffect(() => {
    if (!diffOn || !diffHostRef.current || !modelRef.current || !monacoRef.current) return;
    const monaco = monacoRef.current;
    const original = monaco.editor.createModel(headTextRef.current, modelRef.current.getLanguageId());
    const de = monaco.editor.createDiffEditor(diffHostRef.current, {
      automaticLayout: true,
      renderSideBySide: true,
      originalEditable: false,
      scrollBeyondLastLine: false,
      fontSize: 13,
    });
    de.setModel({ original, modified: modelRef.current });
    return () => {
      de.dispose();
      original.dispose();
    };
  }, [diffOn]);

  // Panel odaklanınca editöre odak ver
  useEffect(() => {
    const d = panelApi.onDidActiveChange((e) => {
      if (e.isActive) editorRef.current?.focus();
    });
    return () => d.dispose();
  }, [panelApi]);

  // ~2 sn: diskteki değişiklik / silinme denetimi
  useVisibilityPoll(
    async () => {
      if (phase !== "ready" || savingRef.current) return;
      let disk: number | null;
      try {
        disk = await api.statFile(root, rel);
      } catch {
        return;
      }
      lastDiskMtimeRef.current = disk;
      const action = decideExternalChange({ dirty: dirtyRef.current, knownMtime: mtimeRef.current, diskMtime: disk });
      if (action === "reload") await reloadFromDisk();
      else if (action === "conflict") setBanner("conflict");
      else if (action === "deleted") setBanner("deleted");
      else if (bannerRef.current) setBanner(null);
    },
    2000,
    phase === "ready",
  );

  const btn = "px-3 py-1.5 rounded-lg text-xs border border-[var(--border-glow)] hover:bg-[var(--surface-raised)]";

  const formatSupported = canFormat(rel.endsWith(".json") ? "json" : modelRef.current?.getLanguageId() ?? "");
  const runCmd = buildRunCommand(root, rel, shellKind);
  const markdown = isMarkdown(rel);
  const togglePreview = async () => {
    if (preview !== null) {
      setPreview(null);
      return;
    }
    if (diffOn) await toggleDiff();
    setPreview(modelRef.current?.getValue() ?? "");
  };
  // Önizleme açıkken dosya diskten yenilenirse (ajan yazdıysa) görünüm de güncellenir
  const previewOn = preview !== null;
  useEffect(() => {
    if (!previewOn) return;
    const sub = modelRef.current?.onDidChangeContent(() => setPreview(modelRef.current?.getValue() ?? ""));
    return () => sub?.dispose();
  }, [previewOn]);
  const runFile = async () => {
    if (!runCmd) return;
    if (dirtyRef.current) await save();
    runInRunTerminal(runCmd);
  };

  if (phase === "error") {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-2 px-6 text-center text-[var(--txt-muted)]">
        <FileWarning className="w-6 h-6 text-[var(--warn)]" />
        <div className="text-xs font-medium text-[var(--txt-main)] break-all">{name}</div>
        <div className="text-xs break-words max-w-md">{error}</div>
      </div>
    );
  }

  return (
    <div className="h-full w-full flex flex-col text-[var(--txt-main)]">
      <div className="flex items-center gap-2 px-3 py-1 border-b border-[var(--border)] bg-[var(--surface-raised)] shrink-0">
        <span className="text-[11px] text-[var(--txt-muted)] truncate flex-1" title={`${root}/${rel}`}>
          {rel}
        </span>
        <button
          className="p-1 rounded-md text-[var(--txt-muted)] hover:text-[var(--accent)] hover:bg-[var(--surface)] disabled:opacity-30"
          title={t("editor.format")}
          disabled={!formatSupported}
          onClick={() => void editorRef.current?.getAction("editor.action.formatDocument")?.run()}
        >
          <Wand2 className="w-3.5 h-3.5" />
        </button>
        <button
          className={`p-1 rounded-md hover:bg-[var(--surface)] disabled:opacity-30 ${previewOn ? "text-[var(--accent)]" : "text-[var(--ok)]"}`}
          title={markdown ? t(previewOn ? "editor.preview.close" : "editor.preview.open") : runCmd ? t("editor.run") : t("editor.run.unsupported")}
          disabled={markdown ? phase !== "ready" : !runCmd}
          onClick={() => void (markdown ? togglePreview() : runFile())}
        >
          {previewOn ? <Eye className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
        </button>
        <button
          className={`p-1 rounded-md hover:bg-[var(--surface)] ${diffOn ? "text-[var(--accent)]" : "text-[var(--txt-muted)] hover:text-[var(--accent)]"}`}
          title={diffOn ? t("editor.diff.close") : t("editor.diff.open")}
          onClick={() => {
            setPreview(null);
            void toggleDiff();
          }}
        >
          <GitCompare className="w-3.5 h-3.5" />
        </button>
        <button
          className="p-1 rounded-md text-[var(--txt-muted)] hover:text-[var(--accent)] hover:bg-[var(--surface)] disabled:opacity-40"
          title={t("editor.save")}
          disabled={!dirty}
          onClick={() => void save()}
        >
          <Save className="w-3.5 h-3.5" />
        </button>
      </div>

      {banner === "conflict" && (
        <div className="flex items-center gap-2 px-3 py-1.5 text-xs bg-[var(--warn)]/15 border-b border-[var(--warn)]/40">
          <AlertTriangle className="w-3.5 h-3.5 text-[var(--warn)] shrink-0" />
          <span className="flex-1">{t("editor.banner.conflict")}</span>
          <button className={btn} onClick={() => void reloadFromDisk()}>
            {t("editor.banner.reload")}
          </button>
          <button
            className={btn}
            onClick={() => {
              if (lastDiskMtimeRef.current !== null) mtimeRef.current = lastDiskMtimeRef.current;
              setBanner(null);
            }}
          >
            {t("editor.banner.keepMine")}
          </button>
        </div>
      )}
      {banner === "deleted" && (
        <div className="flex items-center gap-2 px-3 py-1.5 text-xs bg-[var(--warn)]/15 border-b border-[var(--warn)]/40">
          <AlertTriangle className="w-3.5 h-3.5 text-[var(--warn)] shrink-0" />
          <span className="flex-1">{t("editor.banner.deleted")}</span>
          <button className={btn} onClick={() => void save(true)}>
            {t("editor.banner.recreate")}
          </button>
        </div>
      )}
      {saveError && (
        <div className="px-3 py-1.5 text-xs text-[var(--err)] border-b border-[var(--border)] break-words">{saveError}</div>
      )}

      {diffOn && diffNote && (
        <div className="px-3 py-1 text-[11px] text-[var(--txt-muted)] border-b border-[var(--border)]">{diffNote}</div>
      )}
      <div className="relative flex-1 min-h-0">
        <div ref={hostRef} className={`absolute inset-0 ${diffOn || previewOn ? "invisible" : ""}`} />
        {diffOn && <div ref={diffHostRef} className="absolute inset-0" />}
        {preview !== null && (
          <div className="absolute inset-0 overflow-y-auto px-5 py-4 select-text">
            <div className="max-w-3xl">
              <MarkdownView content={preview} />
            </div>
          </div>
        )}
        {phase === "loading" && (
          <div className="absolute inset-0 flex items-center justify-center text-xs text-[var(--txt-dim)]">{t("editor.loading")}</div>
        )}
      </div>

      {saveConflict && (
        <Modal title={t("editor.conflict.title")} onClose={() => setSaveConflict(false)} width={440}>
          <p className="text-xs break-words">{t("editor.conflict.body", { name })}</p>
          <div className="flex justify-end gap-2 mt-4">
            <button className={btn} onClick={() => setSaveConflict(false)}>
              {t("editor.cancel")}
            </button>
            <button className={btn} onClick={() => void reloadFromDisk()}>
              {t("editor.conflict.reload")}
            </button>
            <button
              className="px-3 py-1.5 rounded-lg text-xs bg-[var(--err)] text-black font-semibold hover:brightness-110"
              onClick={() => void save(true)}
            >
              {t("editor.conflict.overwrite")}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
