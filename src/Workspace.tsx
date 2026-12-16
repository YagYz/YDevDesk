import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DockviewReact, type DockviewApi, type DockviewReadyEvent, type IDockviewHeaderActionsProps, type IWatermarkPanelProps } from "dockview-react";
import { Maximize2, Minimize2, Plus } from "lucide-react";
import { WorkspaceContext, type WorkspaceActions } from "./context/WorkspaceContext";
import { useData } from "./context/DataContext";
import { terminalManager } from "./lib/terminalManager";
import { listen } from "@tauri-apps/api/event";
import { handoffOpenToTerminalOpts, pendingTitle, type HandoffOpenPayload } from "./lib/handoff";
import { DOCK_COMPONENTS, EDITOR_COMPONENT, MARKDOWN_COMPONENT, PLUGIN_COMPONENT, TERMINAL_COMPONENT } from "./panels/registry";
import { addModuleDefault, buildDefaultLayout, clearSavedLayout, editorPanelId, findRightModuleGroupId, hasTerminal, modulePosition, LAYOUT_KEY, MAIN_TERMINAL_ID, markdownPanelId, newTerminalId, pruneMissingEditors, saveLayout } from "./lib/layout";
import { panelRemoved } from "./lib/editor/editorRegistry";
import EditorTab from "./panels/EditorTab";
import DefaultTab from "./panels/DefaultTab";
import { deleteWorkspacePreset, loadWorkspaces, saveWorkspacePreset, type SavedWorkspace } from "./lib/workspaces";
import { TitleBar } from "./components/TitleBar";
import { MenuProvider } from "./menu/MenuProvider";
import { MenuEffects } from "./menu/MenuEffects";
import { LspBridge } from "./lib/lsp/LspBridge";
import { LspTrustPrompt } from "./components/LspTrustPrompt";
import { StatusBar } from "./components/StatusBar";
import { OmniBar } from "./components/OmniBar";
import { SettingsModal, type SettingsTab } from "./components/SettingsModal";
import { UpdatePopup } from "./components/UpdatePopup";
import { useSettings } from "./context/SettingsContext";
import { ReleaseNotesModal } from "./components/ReleaseNotesModal";
import { useReleaseNotes } from "./lib/useReleaseNotes";
import { RELEASE_NOTES } from "./lib/releaseNotes";
import { AgentSetupModal } from "./components/AgentSetupModal";
import { McpUpdateModal } from "./components/McpUpdateModal";
import { SyncSetupModal, shouldShowSyncSetupOnLaunch } from "./components/SyncSettingsContent";
import { api } from "./lib/tauri";
import { KnowledgeModal } from "./components/KnowledgeModal";
import { panelHistory } from "./lib/panelHistory";
import { installGroupSizePreservation } from "./lib/groupSizes";
import {
  markSessionCleanExit,
  markSessionRunning,
  missingPanels,
  readPreviousCrashSnapshot,
  snapshotFromDockview,
  type RecoverySnapshot,
} from "./lib/recovery";
import type { AgentPreview, Knowledge } from "./types";
import { useEditorBridge } from "./lib/editor/useEditorBridge";

// Modül düzeyinde sabit: satır içi nesne her render'da yeni kimlik alır, dockview bunu seçenek değişimi sayıp
// updateOptions -> yeniden yerleşim yapar ve sash sürüklenirken panel başa zıplar.
const DOCK_TAB_COMPONENTS = { editor: EditorTab };

function HeaderActions({ containerApi, group, panels }: IDockviewHeaderActionsProps) {
  const [maximized, setMaximized] = useState(false);
  const hasTerm = panels.some((p) => p.api.component === TERMINAL_COMPONENT);
  const btn = "p-1 rounded-md text-[var(--txt-muted)] hover:text-[var(--accent)] hover:bg-[var(--surface-raised)]";

  const toggleMax = () => {
    if (containerApi.hasMaximizedGroup()) {
      containerApi.exitMaximizedGroup();
      setMaximized(false);
    } else {
      containerApi.maximizeGroup(group.activePanel ?? group.panels[0]);
      setMaximized(true);
    }
  };

  return (
    <div className="flex items-center gap-0.5 pr-1.5 h-full">
      {hasTerm && (
        <button
          className={btn}
          title="Bu gruba yeni terminal ekle"
          onClick={() => {
            const id = newTerminalId();
            containerApi.addPanel({ id, component: TERMINAL_COMPONENT, title: "Terminal", params: { kind: "shell" }, renderer: "always", position: { referenceGroup: group.id } });
          }}
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      )}
      <button className={btn} title={maximized ? "Küçült" : "Tam ekran yap"} onClick={toggleMax}>
        {maximized ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
      </button>
    </div>
  );
}

function Watermark({ containerApi }: IWatermarkPanelProps) {
  return (
    <div className="h-full w-full flex flex-col items-center justify-center gap-3 text-[var(--txt-dim)]">
      <img
        src="/logo-128.png"
        alt="YDevDesk"
        className="w-20 h-20 rounded-2xl object-contain shadow-2xl border border-[var(--border-glow)] opacity-90 hover:opacity-100 transition-opacity"
      />
      <div className="text-xs font-medium text-[var(--txt-muted)]">Açık panel yok</div>
      <button
        className="px-3.5 py-1.5 rounded-lg text-xs bg-[var(--accent)] text-black font-semibold hover:brightness-110 transition-all shadow"
        onClick={() =>
          containerApi.addPanel({ id: newTerminalId(), component: TERMINAL_COMPONENT, title: "Terminal", params: { kind: "shell" }, renderer: "always" })
        }
      >
        Yeni Terminal
      </button>
    </div>
  );
}

export default function Workspace() {
  const { markSectionDirty, syncStatus, markdowns, settings } = useData();
  const apiRef = useRef<DockviewApi | null>(null);
  const lastTerminalRef = useRef<string | null>(null);
  const knownMarkdownsRef = useRef<Set<string> | null>(null);
  const saveTimer = useRef<number | undefined>(undefined);
  const restoringRef = useRef(false);
  const [openIds, setOpenIds] = useState<Set<string>>(new Set());
  const [showOmni, setShowOmni] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab | null>(null);
  const { configLoaded } = useSettings();
  const releaseNotes = useReleaseNotes(configLoaded);
  const [manualNotes, setManualNotes] = useState(false);
  const [showAgentSetup, setShowAgentSetup] = useState(false);
  const [mcpDrift, setMcpDrift] = useState<AgentPreview[]>([]);
  const [showSyncSetup, setShowSyncSetup] = useState(false);
  const syncPromptCheckedRef = useRef(false);
  const [knowledgeItem, setKnowledgeItem] = useState<Knowledge | null>(null);
  const [crashBanner, setCrashBanner] = useState<RecoverySnapshot | null>(null);
  const [workspaces, setWorkspaces] = useState<SavedWorkspace[]>(() => loadWorkspaces());

  const syncOpen = useCallback(() => {
    const api = apiRef.current;
    if (api) setOpenIds(new Set(api.panels.map((p) => p.id)));
  }, []);

  const resolveCenterPosition = useCallback((api: DockviewApi, groupId?: string) => {
    const existingTerm = !groupId
      ? (lastTerminalRef.current && api.getPanel(lastTerminalRef.current)) ||
        api.getPanel(MAIN_TERMINAL_ID) ||
        api.panels.find((p) => p.api.component === TERMINAL_COMPONENT)
      : undefined;
    const targetGroupId = groupId ?? existingTerm?.group?.id;
    const activeGroupId = api.activeGroup?.id;
    return targetGroupId
      ? { referenceGroup: targetGroupId }
      : activeGroupId
        ? { referenceGroup: activeGroupId, direction: "right" as const }
        : undefined;
  }, []);

  const createTerminal = useCallback((opts: Parameters<WorkspaceActions["openTerminal"]>[0] = {}): string | undefined => {
    const api = apiRef.current;
    if (!api) return undefined;
    const id = opts.id ?? newTerminalId();
    if (opts.id && api.getPanel(id)) {
      api.getPanel(id)?.api.setActive();
      return id;
    }
    api.addPanel({
      id,
      component: TERMINAL_COMPONENT,
      title: opts.title ?? "Terminal",
      params: { initCmd: opts.initCmd, kind: opts.kind ?? "shell", cwd: opts.cwd, noFocusAt: opts.noFocus ? Date.now() : undefined },
      renderer: "always",
      position: resolveCenterPosition(api, opts.groupId),
    });
    api.getPanel(id)?.api.setActive();
    return id;
  }, [resolveCenterPosition]);

  // Ajan devri: arka uç yeni oturum açtırır / bekleyen devir sayısını bildirir.
  useEffect(() => {
    const unlisten: Array<() => void> = [];
    let dead = false;
    listen<HandoffOpenPayload>("handoff-open-session", (e) => {
      const o = handoffOpenToTerminalOpts(e.payload);
      createTerminal(o);
    }).then((u) => (dead ? u() : unlisten.push(u))).catch(() => {});
    listen<{ sessionId: string; count: number }>("handoff-pending", (e) => {
      // Odak değiştirmez: yalnızca sekme başlığı güncellenir.
      const panel = apiRef.current?.getPanel(e.payload.sessionId);
      if (!panel) return;
      // Başlık düzenle birlikte kaydedildiği için rozet pendingTitle içinde ayıklanır.
      panel.api.setTitle(pendingTitle(panel.title ?? "Terminal", e.payload.count));
    }).then((u) => (dead ? u() : unlisten.push(u))).catch(() => {});
    return () => {
      dead = true;
      unlisten.forEach((u) => u());
    };
  }, [createTerminal]);

  const openTerminal = useCallback<WorkspaceActions["openTerminal"]>((opts) => {
    createTerminal(opts);
  }, [createTerminal]);

  const openMarkdown = useCallback<WorkspaceActions["openMarkdown"]>((opts) => {
    const api = apiRef.current;
    if (!api) return;
    const id = markdownPanelId(opts.path);
    const existing = api.getPanel(id);
    if (existing) {
      existing.api.setActive();
      return;
    }
    const fileName = opts.path.split(/[/\\]/).pop() || "Markdown";
    api.addPanel({
      id,
      component: MARKDOWN_COMPONENT,
      title: opts.title ?? fileName,
      params: { path: opts.path, agent: opts.agent, content: opts.content },
      position: resolveCenterPosition(api, opts.groupId),
    });
    api.getPanel(id)?.api.setActive();
  }, [resolveCenterPosition]);

  const openFile = useCallback<WorkspaceActions["openFile"]>((opts) => {
    const api = apiRef.current;
    if (!api) return;
    const id = editorPanelId(opts.root, opts.rel);
    const existing = api.getPanel(id);
    if (existing) {
      existing.api.setActive();
      return;
    }
    api.addPanel({
      id,
      component: EDITOR_COMPONENT,
      tabComponent: "editor",
      title: opts.rel.split("/").pop() || opts.rel,
      params: { root: opts.root, rel: opts.rel },
      renderer: "always",
      position: resolveCenterPosition(api),
    });
    api.getPanel(id)?.api.setActive();
  }, [resolveCenterPosition]);

  const openPlugin = useCallback<WorkspaceActions["openPlugin"]>((plugin) => {
    const api = apiRef.current;
    if (!api) return;
    const id = `plugin-${plugin.id}`;
    const existing = api.getPanel(id);
    if (existing) {
      existing.api.setActive();
      return;
    }
    const rightGroup = findRightModuleGroupId(api);
    api.addPanel({
      id,
      component: PLUGIN_COMPONENT,
      title: plugin.name,
      params: { pluginId: plugin.id, name: plugin.name, permissions: plugin.permissions },
      ...(rightGroup ? {} : { initialWidth: plugin.width || 320 }),
      position: modulePosition(api),
    });
    api.getPanel(id)?.api.setActive();
  }, []);

  const runInTerminal = useCallback((cmd: string) => {
    const api = apiRef.current;
    if (!api) return;
    const active = api.activePanel;
    const target =
      active && active.api.component === TERMINAL_COMPONENT
        ? active.id
        : lastTerminalRef.current && api.getPanel(lastTerminalRef.current)
          ? lastTerminalRef.current
          : null;
    if (target) {
      api.getPanel(target)?.api.setActive();
      terminalManager.write(target, cmd);
    } else {
      openTerminal({ title: "Terminal", initCmd: cmd });
    }
  }, [openTerminal]);

  // Editördeki ▶ Çalıştır: ajan/sunucu sekmelerine yazmak yerine ayrı bir "Çalıştır" kabuğu kullanılır.
  const runTerminalRef = useRef<string | null>(null);
  const runInRunTerminal = useCallback((cmd: string) => {
    const api = apiRef.current;
    if (!api) return;
    let id = runTerminalRef.current;
    if (id && api.getPanel(id)) {
      api.getPanel(id)?.api.setActive();
    } else {
      id = createTerminal({ title: "Çalıştır", kind: "shell" }) ?? null;
      runTerminalRef.current = id;
    }
    if (id) terminalManager.queueCommand(id, cmd);
  }, [createTerminal]);

  const toggleModule = useCallback((id: string) => {
    const api = apiRef.current;
    if (!api) return;
    const existing = api.getPanel(id);
    if (existing) existing.api.close();
    else addModuleDefault(api, id);
  }, []);

  const resetLayout = useCallback(() => {
    const api = apiRef.current;
    if (!api) return;
    clearSavedLayout();
    api.clear();
    buildDefaultLayout(api, settings);
    syncOpen();
  }, [syncOpen, settings]);

  const saveCurrentWorkspace = useCallback((name: string) => {
    const api = apiRef.current;
    if (!api) return;
    const trimmed = name.trim();
    if (!trimmed) return;
    setWorkspaces(saveWorkspacePreset(trimmed, api));
    markSectionDirty("workspaces");
  }, [markSectionDirty]);

  const loadSavedWorkspace = useCallback(
    (id: string) => {
      const api = apiRef.current;
      if (!api) return;
      const target = workspaces.find((w) => w.id === id);
      if (!target) return;
      restoringRef.current = true;
      try {
        api.fromJSON(target.layout);
      } finally {
        restoringRef.current = false;
      }
      saveLayout(api);
      panelHistory.captureSnapshot(api);
      syncOpen();
    },
    [workspaces, syncOpen],
  );

  const deleteSavedWorkspace = useCallback((id: string) => {
    setWorkspaces(deleteWorkspacePreset(id));
    markSectionDirty("workspaces");
  }, [markSectionDirty]);

  const onReady = useCallback(
    (e: DockviewReadyEvent) => {
      const api = e.api;
      apiRef.current = api;
      // Grup kapanınca dockview kardeşleri eşitliyor; modül ölçüleri korunsun, alanı terminal/editör alsın.
      installGroupSizePreservation(api, (view) =>
        ((view as { panels?: { api: { component: string } }[] }).panels ?? []).some((p) =>
          [TERMINAL_COMPONENT, EDITOR_COMPONENT, MARKDOWN_COMPONENT].includes(p.api.component),
        ),
      );
      const prevCrash = readPreviousCrashSnapshot();

      let restored = false;
      const saved = localStorage.getItem(LAYOUT_KEY);
      if (saved) {
        try {
          api.fromJSON(JSON.parse(saved));
          restored = api.panels.length > 0;
        } catch (err) {
          console.warn("Kayıtlı düzen yüklenemedi, varsayılana dönülüyor:", err);
          api.clear();
        }
      }
      if (restored) void pruneMissingEditors(api);
      if (!restored) buildDefaultLayout(api, settings);
      else if (!hasTerminal(api)) {
        api.addPanel({ id: MAIN_TERMINAL_ID, component: TERMINAL_COMPONENT, title: "Terminal", params: { kind: "shell" }, renderer: "always" });
      }

      panelHistory.captureSnapshot(api);
      // Uyarı yalnızca düzende gerçekten eksik panel varsa çıkar (temiz kapanışta beforeunload kaçabiliyor).
      const lost = prevCrash ? missingPanels(prevCrash, api.panels.map((p) => p.id)) : [];
      markSessionRunning(snapshotFromDockview(api));
      if (prevCrash && lost.length > 0) {
        setCrashBanner({ ...prevCrash, panels: lost });
      }

      api.onDidRemovePanel((p) => {
        if (p.api.component === EDITOR_COMPONENT) panelRemoved(p.id);
        if (restoringRef.current) return;
        panelHistory.recordClosedPanel(api, p);
        if (p.api.component === TERMINAL_COMPONENT) {
          terminalManager.dispose(p.id);
          if (lastTerminalRef.current === p.id) lastTerminalRef.current = null;
        }
        markSessionRunning(snapshotFromDockview(api));
        syncOpen();
      });
      api.onDidAddPanel(() => {
        if (restoringRef.current) return;
        panelHistory.captureSnapshot(api);
        markSessionRunning(snapshotFromDockview(api));
        syncOpen();
      });
      api.onDidActivePanelChange(({ panel: p }) => {
        if (p && p.api.component === TERMINAL_COMPONENT) lastTerminalRef.current = p.id;
      });
      api.onDidLayoutChange((e) => {
        // Yalnızca ölçü değiştiyse (sash sürükleme) her harekette toJSON yapılmaz; snapshot hareket durunca alınır.
        const geometryOnly = e.reasons.size === 1 && e.reasons.has("geometry");
        if (!geometryOnly) panelHistory.captureSnapshot(api);
        window.clearTimeout(saveTimer.current);
        saveTimer.current = window.setTimeout(() => {
          if (geometryOnly) panelHistory.captureSnapshot(api);
          saveLayout(api);
          markSessionRunning(snapshotFromDockview(api));
          markSectionDirty("layout");
        }, 400);
      });
      syncOpen();
    },
    [syncOpen],
  );

  // Ctrl/Cmd+Shift+P: komut paleti (Ctrl+K editörün kısa yol zincirleri için serbest: Ctrl+K Ctrl+C/U yorum satırı), Ctrl/Cmd+Shift+T: son kapanan paneli geri aç, Ctrl+Tab: terminal/oturum/doküman geçişi
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === "p") {
        e.preventDefault();
        e.stopPropagation();
        setShowOmni((v) => !v);
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "t") {
        e.preventDefault();
        e.stopPropagation();
        const dock = apiRef.current;
        if (
          dock &&
          panelHistory.restoreClosedPanel(dock, 0, (v) => {
            restoringRef.current = v;
          })
        ) {
          syncOpen();
        }
      } else if (e.ctrlKey && !e.altKey && !e.metaKey && e.key === "Tab") {
        const dock = apiRef.current;
        if (!dock) return;
        const switchable = dock.panels.filter(
          (p) => p.api.component === TERMINAL_COMPONENT || p.api.component === MARKDOWN_COMPONENT,
        );
        if (switchable.length < 2) return;
        e.preventDefault();
        e.stopPropagation();
        const activeId = dock.activePanel?.id;
        const idx = switchable.findIndex((p) => p.id === activeId);
        const step = e.shiftKey ? -1 : 1;
        const nextIdx = idx === -1 ? 0 : (idx + step + switchable.length) % switchable.length;
        switchable[nextIdx]?.api.setActive();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [syncOpen]);

  // Temiz kapanışta son düzeni hemen yaz ve çökme bayrağını temizle
  useEffect(() => {
    const onBeforeUnload = () => {
      const dock = apiRef.current;
      if (!dock) return;
      saveLayout(dock);
      markSessionCleanExit(snapshotFromDockview(dock));
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  useEffect(() => () => window.clearTimeout(saveTimer.current), []);
  // İlk açılışta eksik ajan kontrolü ve karşılama sihirbazı
  useEffect(() => {
    const hide = localStorage.getItem("ydevdesk_hide_agent_setup_on_launch") === "true";
    if (!hide) {
      api.checkAgentEnvironment()
        .then((env) => {
          if (env.agents.some((a) => !a.is_installed)) {
            setShowAgentSetup(true);
          }
        })
        .catch(console.error);
    }
  }, []);


  // Açılışta: kurulu ajanlarda YDevDesk MCP kaydı / kural bloğu eksik ya da eskiyse güncellemeyi sor
  useEffect(() => {
    api.agentSetupDrift().then(setMcpDrift).catch(console.error);
  }, []);

  // İlk açılışta GitHub Sync bağlı değilse bağlantı penceresini göster
  useEffect(() => {
    if (syncPromptCheckedRef.current || !syncStatus) return;
    syncPromptCheckedRef.current = true;
    if (!syncStatus.connected && shouldShowSyncSetupOnLaunch()) {
      setShowSyncSetup(true);
    }
  }, [syncStatus]);

  useEffect(() => {
    if (markdowns.length === 0 && !knownMarkdownsRef.current) return;
    const known = knownMarkdownsRef.current;
    if (!known) {
      knownMarkdownsRef.current = new Set(markdowns.map((f) => f.path));
      return;
    }
    const dock = apiRef.current;
    for (const f of markdowns) {
      if (known.has(f.path)) continue;
      known.add(f.path);
      if (f.modified_ago_secs <= 15 && dock && hasTerminal(dock)) {
        openMarkdown({ path: f.path, title: f.name, agent: f.agent });
      }
    }
  }, [markdowns, openMarkdown]);

  const actions = useMemo<WorkspaceActions>(
    () => ({
      openTerminal,
      openMarkdown,
      openPlugin,
      runInTerminal,
      runInRunTerminal,
      toggleModule,
      isModuleOpen: (id) => openIds.has(id),
      resetLayout,
      workspaces,
      saveCurrentWorkspace,
      loadSavedWorkspace,
      deleteSavedWorkspace,
      openKnowledge: setKnowledgeItem,
      openOmniBar: () => setShowOmni(true),
      listPanels: () =>
        (apiRef.current?.panels ?? []).map((p) => ({ id: p.id, title: p.api.title ?? p.id, component: p.api.component })),
      focusPanel: (id) => apiRef.current?.getPanel(id)?.api.setActive(),
      openSettings: (tab) => setSettingsTab((tab as SettingsTab | undefined) ?? "connections"),
      restoreClosedPanel: () => {
        const dock = apiRef.current;
        if (!dock) return false;
        const ok = panelHistory.restoreClosedPanel(dock, 0, (v) => {
          restoringRef.current = v;
        });
        if (ok) syncOpen();
        return ok;
      },
      openAgentSetup: () => setShowAgentSetup(true),
      openReleaseNotes: () => setManualNotes(true),
      openFile,
    }),
    [openTerminal, openMarkdown, openFile, openPlugin, runInTerminal, runInRunTerminal, toggleModule, openIds, resetLayout, workspaces, saveCurrentWorkspace, loadSavedWorkspace, deleteSavedWorkspace, syncOpen],
  );

  useEditorBridge(() => apiRef.current, actions);

  return (
    <WorkspaceContext.Provider value={actions}>
      <MenuProvider>
      <MenuEffects />
      <LspBridge />
      {/* Zemin body'den gelir; burada tekrar boyanırsa arkaplan görselinin üstüne ikinci katman biner. */}
      <div className="h-full w-full flex flex-col">
        <TitleBar onSettings={() => setSettingsTab("connections")} />
        {crashBanner && (
          <div className="flex items-center justify-between gap-3 px-3 py-1.5 bg-amber-500/10 border-b border-amber-500/30 text-xs text-amber-200">
            <span>
              Önceki oturum beklenmedik şekilde kapandı ({crashBanner.panels.length} panel geri yüklenemedi).
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  const dock = apiRef.current;
                  if (dock) {
                    for (const p of crashBanner.panels) {
                      if (!dock.getPanel(p.id)) {
                        dock.addPanel({
                          id: p.id,
                          component: p.component,
                          title: p.title,
                          params: p.params,
                          renderer: p.component === TERMINAL_COMPONENT ? "always" : undefined,
                        });
                      }
                    }
                    syncOpen();
                  }
                  setCrashBanner(null);
                }}
                className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-500/40 text-amber-100 hover:bg-amber-500/30 cursor-pointer"
              >
                Eksik Panelleri Kurtar
              </button>
              <button
                type="button"
                onClick={() => setCrashBanner(null)}
                className="px-2 py-0.5 rounded text-[var(--txt-dim)] hover:text-[var(--txt-main)] cursor-pointer"
              >
                Kapat
              </button>
            </div>
          </div>
        )}
        <main className="flex-1 min-h-0">
          <DockviewReact
            className="dockview-theme-ydesk"
            components={DOCK_COMPONENTS}
            tabComponents={DOCK_TAB_COMPONENTS}
            defaultTabComponent={DefaultTab}
            rightHeaderActionsComponent={HeaderActions}
            watermarkComponent={Watermark}
            onReady={onReady}
          />
        </main>
        <StatusBar />
        <LspTrustPrompt />
      </div>
      {showOmni && <OmniBar onClose={() => setShowOmni(false)} />}
      {settingsTab && <SettingsModal initialTab={settingsTab} onClose={() => setSettingsTab(null)} />}
      {showAgentSetup && <AgentSetupModal onClose={() => setShowAgentSetup(false)} />}
      {mcpDrift.length > 0 && !showAgentSetup && (
        <McpUpdateModal drift={mcpDrift} onClose={() => setMcpDrift([])} />
      )}
      {showSyncSetup && !showAgentSetup && mcpDrift.length === 0 && <SyncSetupModal onClose={() => setShowSyncSetup(false)} />}
      {knowledgeItem && <KnowledgeModal item={knowledgeItem} onClose={() => setKnowledgeItem(null)} />}
      <ReleaseNotesModal
        notes={manualNotes ? RELEASE_NOTES.slice(0, 3) : releaseNotes.notes}
        onClose={() => (manualNotes ? setManualNotes(false) : releaseNotes.dismiss())}
        onOpenKnowledgeSettings={() => {
          setManualNotes(false);
          setSettingsTab("knowledge");
        }}
      />
      <UpdatePopup onOpenDetails={() => setSettingsTab("update")} />
      </MenuProvider>
    </WorkspaceContext.Provider>
  );
}
