import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, FolderOpen, Plus, RefreshCw, Trash2 } from "lucide-react";
import { Modal } from "../../components/Modal";
import { Empty } from "../../components/ui";
import { useSettings } from "../../context/SettingsContext";
import { useT } from "../../i18n/useT";
import { setEditorThemeChoice, useEditorThemeChoice } from "../../lib/editor/themeChoice";
import { parseContributes } from "../../lib/extensions/manifest";
import { useExtensionStatus } from "../../lib/extensions/status";
import { api } from "../../lib/tauri";
import { useWorkspace } from "../../context/WorkspaceContext";
import { lspActions } from "../../lib/lsp/actions";
import type { LibraryEntry } from "../../lib/lsp/types";
import type { ExtensionInfo } from "../../types";
import { InstallDialog, type InstallRequest } from "./InstallDialog";
import { LibrarySection } from "./LibrarySection";
import { ServerRows } from "./ServerRows";
import { conflictingPythonLike, conflictsFor, readServers, serverLanguages } from "./libraryModel";

export default function ExtensionsPanel() {
  const t = useT();
  const { settings, saveSettings, extensions, refreshExtensions } = useSettings();
  const status = useExtensionStatus();
  const themeChoice = useEditorThemeChoice();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [confirmRemove, setConfirmRemove] = useState<ExtensionInfo | null>(null);
  const disabled = useMemo(() => settings.disabled_extensions ?? [], [settings.disabled_extensions]);
  const ws = useWorkspace();
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const extensionsRef = useRef(extensions);
  extensionsRef.current = extensions;
  const [installReq, setInstallReq] = useState<InstallRequest | null>(null);
  const [library, setLibrary] = useState<LibraryEntry[] | null>(null);
  const [libLoading, setLibLoading] = useState(false);
  const [libError, setLibError] = useState("");
  const [appVersion, setAppVersion] = useState("0.0.0");
  const [busyId, setBusyId] = useState<string | null>(null);
  /** Önkoşul ikilisi -> makinede bulundu mu (sunucu başlamadan önce taranır). */
  const [probe, setProbe] = useState<Record<string, boolean>>({});
  const [probeNonce, setProbeNonce] = useState(0);
  /** Eklenti kimliği -> açılırken otomatik kapatılan (aynı dili paylaşan) eklenti adları. */
  const [swapped, setSwapped] = useState<Record<string, string[]>>({});

  const loadLibrary = useCallback(async () => {
    setLibLoading(true);
    setLibError("");
    try {
      setLibrary(await api.fetchExtensionIndex());
    } catch (e) {
      setLibError(String(e));
    } finally {
      setLibLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLibrary();
    api.appVersion().then(setAppVersion).catch(() => {});
  }, [loadLibrary]);

  // Etkin sunucu eklentilerinin önkoşullarını (ör. node) tara; uyarı sunucu başlamadan önce görünsün
  const probeBinaries = useMemo(() => {
    const set = new Set<string>();
    for (const e of extensions) {
      if (e.error || disabled.includes(e.id)) continue;
      for (const sv of readServers(e)) for (const r of sv.requires) set.add(r.binary);
    }
    return [...set].sort();
  }, [extensions, disabled]);
  const probeKey = probeBinaries.join("\n");
  useEffect(() => {
    let cancelled = false;
    void Promise.all(probeBinaries.map((b) => api.lspProbe(b).then((r) => [b, r.found] as const, () => null))).then((res) => {
      if (cancelled) return;
      const next: Record<string, boolean> = {};
      for (const r of res) if (r) next[r[0]] = r[1];
      setProbe((p) => ({ ...p, ...next }));
    });
    return () => {
      cancelled = true;
    };
    // probeKey ikili listesinin özeti
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [probeKey, probeNonce]);

  const retry = (extId: string) => {
    lspActions.retry(extId);
    setProbeNonce((n) => n + 1);
  };

  const enabledIdList = () => extensionsRef.current.filter((e) => !e.error && !(settingsRef.current.disabled_extensions ?? []).includes(e.id)).map((e) => e.id);

  const installFromLibrary = async (entry: LibraryEntry) => {
    const fresh = !extensionsRef.current.some((e) => e.id === entry.id);
    const clash = fresh ? conflictingPythonLike(enabledIdList(), entry, extensionsRef.current) : [];
    setBusyId(entry.id);
    setMsg("");
    try {
      await lspActions.installLibrary(entry);
      await refreshExtensions();
      if (clash.length > 0) {
        // Aynı dilde tek etkin sunucu eklentisi: yenisi kurulduğu için eskisini kapat
        const cur = settingsRef.current;
        const next = [...new Set([...(cur.disabled_extensions ?? []), ...clash])];
        await saveSettings({ ...cur, disabled_extensions: next });
        setSwapped((m) => ({ ...m, [entry.id]: clash.map((id) => extensionsRef.current.find((e) => e.id === id)?.name ?? id) }));
      }
      setProbeNonce((n) => n + 1);
    } catch (e) {
      setMsg(t("lsp.installFailed", { error: String(e) }));
    } finally {
      setBusyId(null);
    }
  };

  /** Listeyi yeniler ve etkin eklentileri Monaco'ya kaydeder (Monaco bu noktada tembel yüklenir). */
  const refresh = useCallback(async () => {
    setBusy(true);
    setMsg("");
    try {
      await refreshExtensions();
      const reg = await import("../../lib/extensions/register");
      await reg.syncExtensions(disabled);
    } catch (e) {
      setMsg(String(e));
    } finally {
      setBusy(false);
    }
  }, [refreshExtensions, disabled]);

  useEffect(() => {
    void refresh();
    // yalnızca ilk açılışta
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggle = async (id: string) => {
    let next = disabled.includes(id) ? disabled.filter((x) => x !== id) : [...disabled, id];
    try {
      if (!next.includes(id)) {
        // Açılıyor: aynı dili paylaşan başka etkin sunucu eklentisi varsa onu kapat ve belirt
        const me = extensions.find((e) => e.id === id);
        const enabledNow = extensions.filter((e) => !e.error && !disabled.includes(e.id)).map((e) => e.id);
        const clash = me ? conflictsFor(enabledNow, id, serverLanguages(me), extensions) : [];
        if (clash.length > 0) {
          next = [...new Set([...next, ...clash])];
          setSwapped((m) => ({ ...m, [id]: clash.map((c) => extensions.find((e) => e.id === c)?.name ?? c) }));
        }
      } else {
        setSwapped((m) => {
          const { [id]: _drop, ...rest } = m;
          return rest;
        });
      }
      await saveSettings({ ...settings, disabled_extensions: next });
      if (!next.includes(id)) {
        const reg = await import("../../lib/extensions/register");
        await reg.applyExtensions(extensions, next);
      }
    } catch (e) {
      setMsg(String(e));
    }
  };

  const remove = async (info: ExtensionInfo) => {
    setConfirmRemove(null);
    try {
      await api.removeExtension(info.id);
      await refreshExtensions();
    } catch (e) {
      setMsg(String(e));
    }
  };

  const createSample = async () => {
    try {
      await api.createSampleExtension();
      await refresh();
    } catch (e) {
      setMsg(String(e));
    }
  };

  // Kaydedilmiş bir eklenti devre dışı bırakıldı/kaldırıldıysa Monaco'dan geri alınamaz
  const enabledIds = new Set(extensions.filter((e) => !e.error && !disabled.includes(e.id)).map((e) => e.id));
  const needsRestart = status.loaded.some((id) => !enabledIds.has(id));

  const themes = extensions.flatMap((e) =>
    e.error || disabled.includes(e.id)
      ? []
      : parseContributes(e.contributes).value.themes.map((th) => ({ name: `ext:${e.id}:${th.label}`, label: th.label, ext: e.name })),
  );

  const btn = "p-1 rounded-md text-[var(--txt-muted)] hover:text-[var(--accent)] hover:bg-[var(--surface-raised)] disabled:opacity-40";

  return (
    <div className="h-full flex flex-col text-[var(--txt-main)]">
      <div className="flex items-center gap-1 px-2 py-1.5 border-b border-[var(--border)] shrink-0">
        <span className="text-xs font-medium flex-1">{t("extensions.title")}</span>
        <button className={btn} title={t("extensions.createSample")} onClick={() => void createSample()}>
          <Plus className="w-3.5 h-3.5" />
        </button>
        <button className={btn} title={t("extensions.openFolder")} onClick={() => void api.openExtensionsDir().catch((e) => setMsg(String(e)))}>
          <FolderOpen className="w-3.5 h-3.5" />
        </button>
        <button className={btn} title={t("extensions.refresh")} disabled={busy} onClick={() => void refresh()}>
          <RefreshCw className={`w-3.5 h-3.5 ${busy ? "animate-spin" : ""}`} />
        </button>
      </div>

      {needsRestart && (
        <div className="px-2 py-1.5 text-[11px] bg-[var(--warn)]/15 border-b border-[var(--warn)]/40">{t("extensions.needsRestart")}</div>
      )}
      {msg && <div className="px-2 py-1.5 text-[11px] text-[var(--err)] break-words border-b border-[var(--border)]">{msg}</div>}

      <div className="flex-1 min-h-0 overflow-auto p-2 flex flex-col gap-2">
        <div className="text-[10px] uppercase tracking-wider text-[var(--txt-dim)]">{t("lsp.section.installed")}</div>
        {extensions.length === 0 && <Empty title={t("extensions.empty")} hint={t("extensions.emptyHint")} />}
        {extensions.map((e) => {
          const regErrors = status.errors[e.id] ?? [];
          const off = disabled.includes(e.id);
          return (
            <div key={e.id} className="rounded-lg border border-[var(--border)] bg-[var(--surface-raised)] px-2.5 py-2">
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium truncate">
                    {e.name || e.id} <span className="text-[10px] font-mono text-[var(--txt-dim)]">{e.version}</span>
                  </div>
                  {e.author && <div className="text-[10px] text-[var(--txt-dim)] truncate">{e.author}</div>}
                </div>
                {(e.error || regErrors.length > 0) && (
                  <span className="flex items-center gap-1 text-[10px] text-[var(--warn)]" title={[e.error, ...regErrors].filter(Boolean).join("\n")}>
                    <AlertTriangle className="w-3 h-3" />
                    {t("extensions.errorBadge")}
                  </span>
                )}
                <label className="flex items-center gap-1 text-[10px] text-[var(--txt-muted)] cursor-pointer">
                  <input type="checkbox" checked={!off && !e.error} disabled={!!e.error} onChange={() => void toggle(e.id)} />
                  {t("extensions.enabled")}
                </label>
                <button className={btn} title={t("extensions.remove")} onClick={() => setConfirmRemove(e)}>
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
              {e.description && <div className="text-[11px] text-[var(--txt-muted)] mt-1 break-words">{e.description}</div>}
              {e.error && <div className="text-[11px] text-[var(--warn)] mt-1 break-words">{e.error}</div>}
              {regErrors.map((m, i) => (
                <div key={i} className="text-[10px] text-[var(--warn)] mt-0.5 break-words font-mono">
                  {m}
                </div>
              ))}
              {!off && swapped[e.id] && (
                <div className="text-[10px] text-[var(--warn)] mt-1 break-words">{t("lsp.swapped", { names: swapped[e.id].join(", ") })}</div>
              )}
              {!e.error && <ServerRows ext={e} enabled={!off} probe={probe} onInstall={setInstallReq} onRetry={retry} />}
            </div>
          );
        })}

        <LibrarySection
          entries={library}
          loading={libLoading}
          error={libError}
          installed={extensions}
          appVersion={appVersion}
          probe={probe}
          busyId={busyId}
          onInstall={(en) => void installFromLibrary(en)}
          onReload={() => void loadLibrary()}
          conflictNames={(en) =>
            conflictingPythonLike([...enabledIds], en, extensions).map((id) => extensions.find((x) => x.id === id)?.name ?? id)
          }
        />

        {themes.length > 0 && (
          <div className="mt-1">
            <div className="text-[10px] uppercase tracking-wider text-[var(--txt-dim)] mb-1">{t("extensions.editorTheme")}</div>
            <button
              className={`w-full text-left text-xs px-2 py-1 rounded hover:bg-[var(--surface-raised)] ${themeChoice === null ? "text-[var(--accent)]" : ""}`}
              onClick={() => setEditorThemeChoice(null)}
            >
              {t("extensions.themeDefault")}
            </button>
            {themes.map((th) => (
              <button
                key={th.name}
                className={`w-full text-left text-xs px-2 py-1 rounded hover:bg-[var(--surface-raised)] ${themeChoice === th.name ? "text-[var(--accent)]" : ""}`}
                onClick={() => setEditorThemeChoice(th.name)}
              >
                {th.label} <span className="text-[10px] text-[var(--txt-dim)]">· {th.ext}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {installReq && (
        <InstallDialog
          req={installReq}
          onCancel={() => setInstallReq(null)}
          onConfirm={(r) => {
            setInstallReq(null);
            ws.openTerminal({ title: r.title, initCmd: r.command });
          }}
        />
      )}

      {confirmRemove && (
        <Modal title={t("extensions.removeTitle")} onClose={() => setConfirmRemove(null)} width={400}>
          <p className="text-xs break-words">{t("extensions.removeBody", { name: confirmRemove.name || confirmRemove.id })}</p>
          <div className="flex justify-end gap-2 mt-4">
            <button className="px-3 py-1.5 rounded-lg text-xs border border-[var(--border-glow)] hover:bg-[var(--surface-raised)]" onClick={() => setConfirmRemove(null)}>
              {t("editor.cancel")}
            </button>
            <button className="px-3 py-1.5 rounded-lg text-xs bg-[var(--err)] text-black font-semibold hover:brightness-110" onClick={() => void remove(confirmRemove)}>
              {t("extensions.remove")}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
