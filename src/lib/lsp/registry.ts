import type * as Monaco from "monaco-editor";
import { api } from "../tauri.ts";
import type { AppSettings, ExtensionInfo } from "../../types.ts";
import { LspClient } from "./client.ts";
import { buildIncrementalChanges, DocVersions, type LspContentChange } from "./documents.ts";
import { parseLanguageServers } from "./manifest.ts";
import { crashPolicy, findRootRel, pickServerForFile, type ServerCandidate } from "./policy.ts";
import { pathToUri, uriToPath } from "./convert.ts";
import { registerProviders, toMarkers } from "./providers.ts";
import { setLspActions } from "./actions.ts";
import { installRevealListener } from "./reveal.ts";
import { addPendingTrust, appendLog, clearDiagnostics, removePendingTrust, removeServerStatus, setDiagnostics, setServerStatus } from "./stores.ts";
import { LspTransport } from "./transport.ts";
import { serverKey, trustKey, type LibraryEntry, type Requirement, type ServerDef, type ServerState } from "./types.ts";

type M = typeof Monaco;
type Model = Monaco.editor.ITextModel;

/** React dünyasından registry'ye verilen erişim noktaları. */
export type LspHost = {
  getSettings: () => AppSettings;
  saveSettings: (s: AppSettings) => Promise<void>;
  /** Mutlak yolu açılan klasöre göre dosya olarak açar; klasör dışındaysa false. */
  openFileAt: (absPath: string, line?: number, column?: number) => boolean;
  /** Test için: taşıyıcıyı dışarıdan üretir (varsayılan: Tauri). */
  createTransport?: (id: string) => LspTransport;
};

type Doc = {
  model: Model;
  uri: string;
  pending: LspContentChange[];
  timer: ReturnType<typeof setTimeout> | null;
  subs: Monaco.IDisposable[];
};

type Instance = {
  key: string;
  extId: string;
  extName: string;
  author: string;
  def: ServerDef;
  root: string;
  state: ServerState;
  docs: Map<Model, Doc>;
  client: LspClient | null;
  crashes: number[];
  restarts: number;
  stopping: boolean;
  starting: boolean;
  /** Sunucunun son stderr satırları (başlatma hatasını açıklamak için). */
  stderr: string[];
  /** Güven reddedildi: bu oturumda yeniden sorulmaz. */
  denied: boolean;
};

let host: LspHost | null = null;
let monacoRef: M | null = null;
let disposeReveal: (() => void) | null = null;
const instances = new Map<string, Instance>();
const modelInstance = new WeakMap<Model, Instance>();
const versions = new DocVersions();
const providerLangs = new Set<string>();
/** Açık editör modelleri: eklenti sonradan kurulunca/etkinleşince yeniden eşlemek için. */
const tracked = new Map<Model, { monaco: M; root: string; rel: string }>();
let counter = 0;
type Candidate = ServerCandidate & { extName: string; author: string };
/** Son okunan aday listesi (yalnızca `onModelOpened` içinde aynı çağrının ikinci kez okumasını önlemek için); her çağrıda yeniden okunur. */
let lastCandidates: Candidate[] = [];

const log = (inst: Instance, level: "info" | "warn" | "error", text: string) => appendLog({ key: inst.key, level, text });

function publishStatus(inst: Instance, state: ServerState, message?: string, missing?: Requirement[]) {
  inst.state = state;
  setServerStatus({
    key: inst.key,
    extId: inst.extId,
    extName: inst.extName,
    serverId: inst.def.id,
    root: inst.root,
    state,
    message,
    restarts: inst.restarts,
    missing,
  });
}

async function getCandidates(): Promise<Candidate[]> {
  const disabled = host?.getSettings().disabled_extensions ?? [];
  const list: ExtensionInfo[] = await api.listExtensions();
  const out: Candidate[] = [];
  for (const ext of list) {
    if (ext.error) continue;
    const raw = (ext.contributes as { languageServer?: unknown } | null)?.languageServer;
    const { servers, errors } = parseLanguageServers(raw);
    for (const e of errors) appendLog({ key: ext.id, level: "warn", text: `${ext.name}: ${e}` });
    for (const def of servers) out.push({ extId: ext.id, extName: ext.name, author: ext.author, enabled: !disabled.includes(ext.id), def });
  }
  lastCandidates = out;
  return out;
}

async function exists(root: string, rel: string): Promise<boolean> {
  try {
    return (await api.statFile(root, rel)) !== null;
  } catch {
    return false;
  }
}

// ── Belge eşitleme ────────────────────────────────────────────────────────────

function flush(inst: Instance, doc: Doc) {
  if (doc.timer) clearTimeout(doc.timer);
  doc.timer = null;
  if (!inst.client || inst.state !== "running" || doc.pending.length === 0) return;
  const changes = doc.pending;
  doc.pending = [];
  inst.client.transport.notify("textDocument/didChange", { textDocument: { uri: doc.uri, version: versions.bump(doc.uri) }, contentChanges: changes });
}

function sendDidOpen(inst: Instance, doc: Doc) {
  inst.client?.transport.notify("textDocument/didOpen", {
    textDocument: { uri: doc.uri, languageId: doc.model.getLanguageId(), version: versions.open(doc.uri), text: doc.model.getValue() },
  });
}

function attachDoc(inst: Instance, model: Model, file: string) {
  if (inst.docs.has(model)) return;
  const doc: Doc = { model, uri: pathToUri(file), pending: [], timer: null, subs: [] };
  doc.subs.push(
    model.onDidChangeContent((e) => {
      if (inst.state !== "running") return; // çalışmıyorsa didOpen tam metni gönderecek
      doc.pending.push(...buildIncrementalChanges(e.changes));
      if (!doc.timer) doc.timer = setTimeout(() => flush(inst, doc), 150);
    }),
    model.onWillDispose(() => detachDoc(inst, model)),
  );
  inst.docs.set(model, doc);
  modelInstance.set(model, inst);
}

function detachDoc(inst: Instance, model: Model) {
  const doc = inst.docs.get(model);
  if (!doc) return;
  if (doc.timer) clearTimeout(doc.timer);
  doc.subs.forEach((s) => s.dispose());
  if (inst.state === "running") inst.client?.transport.notify("textDocument/didClose", { textDocument: { uri: doc.uri } });
  versions.close(doc.uri);
  inst.docs.delete(model);
  modelInstance.delete(model);
  if (monacoRef) monacoRef.editor.setModelMarkers(model, inst.key, []);
  setDiagnostics(inst.key, uriToPath(doc.uri), []);
}

// ── Sunucu yaşam döngüsü ──────────────────────────────────────────────────────

async function probeRequirements(def: ServerDef): Promise<Requirement[]> {
  const missing: Requirement[] = [];
  for (const r of def.requires) {
    const p = await api.lspProbe(r.binary).catch(() => ({ found: false }));
    if (!p.found) missing.push(r);
  }
  return missing;
}

async function startInstance(inst: Instance) {
  if (inst.starting || inst.state === "running") return;
  inst.starting = true;
  try {
    const probe = await api.lspProbe(inst.def.command).catch(() => ({ found: false }) as { found: boolean });
    if (!probe.found) {
      publishStatus(inst, "missing", `${inst.def.command} bulunamadı`);
      log(inst, "warn", `${inst.def.command} bulunamadı`);
      return;
    }
    const missing = await probeRequirements(inst.def);
    if (missing.length > 0) {
      publishStatus(inst, "missing-requirement", `Gerekli: ${missing.map((m) => m.name).join(", ")}`, missing);
      log(inst, "warn", `Önkoşul eksik: ${missing.map((m) => m.name).join(", ")}`);
      return;
    }
    const tk = trustKey(inst.extId, inst.def.id, inst.def.command, inst.def.args);
    if (!(host?.getSettings().trusted_servers ?? []).includes(tk)) {
      if (inst.denied) {
        publishStatus(inst, "stopped", "Çalıştırma izni reddedildi");
        return;
      }
      addPendingTrust({ id: tk, extId: inst.extId, extName: inst.extName, author: inst.author, serverId: inst.def.id, command: inst.def.command, args: inst.def.args, root: inst.root });
      publishStatus(inst, "needs-trust", "Onay bekleniyor");
      return;
    }
    publishStatus(inst, "starting");
    const tid = `lsp${++counter}`;
    const transport = host?.createTransport?.(tid) ?? new LspTransport(tid);
    const client = new LspClient(transport, inst.def, inst.root);
    inst.stderr = [];
    transport.onLog((line) => {
      inst.stderr = [...inst.stderr, line.trim()].filter(Boolean).slice(-6);
      log(inst, "info", line);
    });
    transport.onNotification("textDocument/publishDiagnostics", (p) => onDiagnostics(inst, p));
    transport.onExit((code) => onExit(inst, code));
    inst.stopping = false;
    await transport.start(inst.def.command, inst.def.args, inst.root);
    await client.initialize();
    inst.client = client;
    inst.state = "running";
    publishStatus(inst, "running");
    log(inst, "info", `${inst.def.command} başladı (${inst.root})`);
    for (const doc of inst.docs.values()) sendDidOpen(inst, doc);
  } catch (e) {
    inst.client = null;
    const reason = startupFailure(inst, e);
    publishStatus(inst, reason.state, reason.message);
    log(inst, "error", `Başlatılamadı: ${reason.message}`);
  } finally {
    inst.starting = false;
  }
}

/** Başlatma sırasında sunucu kapandıysa (ör. rustup'ın boş `rust-analyzer` vekili) nedeni stderr'den çıkarır. */
export function startupFailure(inst: Pick<Instance, "def" | "stderr">, e: unknown): { state: ServerState; message: string } {
  const err = e instanceof Error ? e.message : String(e);
  const tail = inst.stderr.join(" ").trim();
  const text = tail || err;
  if (/unknown binary|not found|no such file|command not found|is not installed|cannot find/i.test(tail)) {
    return { state: "missing", message: `${inst.def.command} kurulu görünmüyor: ${text}` };
  }
  return { state: "error", message: text };
}

function onExit(inst: Instance, code: number | null) {
  inst.client = null;
  if (inst.stopping) return;
  // Başlatma sırasında kapanma: yeniden deneme döngüsüne sokma, hata `startInstance` içinde raporlanır
  if (inst.starting) return;
  const now = Date.now();
  inst.crashes.push(now);
  log(inst, "error", `Sunucu beklenmedik şekilde kapandı (çıkış kodu: ${code ?? "yok"})`);
  if (crashPolicy(inst.crashes, now) === "restart") {
    inst.restarts++;
    publishStatus(inst, "starting", "Yeniden başlatılıyor");
    setTimeout(() => void startInstance(inst), 1000);
  } else {
    publishStatus(inst, "crashed", "Sunucu tekrar tekrar çöktü; Yeniden başlat ile elle başlatın");
    log(inst, "error", "60 saniyede 3 çökme: otomatik yeniden başlatma durduruldu");
  }
}

async function stopInstance(inst: Instance) {
  inst.stopping = true;
  const client = inst.client;
  inst.client = null;
  inst.state = "stopped";
  for (const doc of inst.docs.values()) {
    if (doc.timer) clearTimeout(doc.timer);
    doc.timer = null;
    doc.pending = [];
  }
  await client?.shutdown().catch(() => {});
  clearDiagnostics(inst.key);
  if (monacoRef) for (const model of inst.docs.keys()) monacoRef.editor.setModelMarkers(model, inst.key, []);
}

function onDiagnostics(inst: Instance, p: { uri: string; diagnostics: any[] }) {
  const file = uriToPath(p.uri);
  const doc = [...inst.docs.values()].find((d) => d.uri === p.uri || uriToPath(d.uri) === file);
  if (doc && monacoRef) monacoRef.editor.setModelMarkers(doc.model, inst.key, toMarkers(monacoRef, p.diagnostics));
  setDiagnostics(
    inst.key,
    file,
    p.diagnostics.map((d) => ({
      line: d.range.start.line + 1,
      column: d.range.start.character + 1,
      endLine: d.range.end.line + 1,
      endColumn: d.range.end.character + 1,
      severity: (d.severity ?? 1) as 1 | 2 | 3 | 4,
      message: String(d.message ?? ""),
      source: d.source,
      code: d.code === undefined ? undefined : String(d.code),
    })),
  );
}

// ── Dışa açık API ─────────────────────────────────────────────────────────────

/** Editör modeli açıldığında çağrılır: uygun sunucuyu bulur/başlatır ve belgeyi bağlar. */
export async function onModelOpened(args: { monaco: M; model: Model; root: string; rel: string }): Promise<void> {
  const { monaco, model, root, rel } = args;
  monacoRef = monaco;
  if (!host) return;
  if (!tracked.has(model)) {
    tracked.set(model, { monaco, root, rel });
    model.onWillDispose(() => tracked.delete(model));
  }
  try {
    const pick = pickServerForFile(await getCandidates(), model.getLanguageId());
    if (!pick) return;
    const meta = lastCandidates.find((c) => c.extId === pick.extId && c.def.id === pick.def.id)!;
    const rootRel = await findRootRel(rel, pick.def.rootMarkers, (p) => exists(root, p));
    const absRoot = rootRel ? `${root}/${rootRel}` : root;
    const key = serverKey(pick.extId, pick.def.id, absRoot);
    let inst = instances.get(key);
    if (!inst) {
      inst = { key, extId: pick.extId, extName: meta.extName, author: meta.author, def: pick.def, root: absRoot, state: "stopped", docs: new Map(), client: null, crashes: [], restarts: 0, stopping: false, starting: false, stderr: [], denied: false };
      instances.set(key, inst);
    }
    ensureProviders(monaco, model.getLanguageId());
    ensureOpener(monaco);
    attachDoc(inst, model, `${root}/${rel}`);
    if (inst.state === "running") sendDidOpen(inst, inst.docs.get(model)!);
    else if (inst.state === "stopped" && !inst.denied) void startInstance(inst);
  } catch (e) {
    console.warn("LSP: model bağlanamadı", e);
  }
}

/** Dosya kaydedilince sunucuya bildirir (rust-analyzer kontrolü kayıtta çalıştırır). */
export function onModelSaved(model: Model): void {
  const inst = modelInstance.get(model);
  const doc = inst?.docs.get(model);
  if (inst && doc && inst.state === "running") {
    flush(inst, doc);
    inst.client?.transport.notify("textDocument/didSave", { textDocument: { uri: doc.uri } });
  }
}

const providerHost = {
  request(model: Model, method: string, params: any) {
    const inst = modelInstance.get(model);
    if (!inst || inst.state !== "running" || !inst.client) return null;
    const doc = inst.docs.get(model);
    if (doc) flush(inst, doc);
    return inst.client.transport.request(method, params, 15000);
  },
  capabilities: (model: Model) => modelInstance.get(model)?.client?.capabilities,
  uri: (model: Model) => modelInstance.get(model)?.docs.get(model)?.uri ?? pathToUri(model.uri.fsPath),
};

function ensureProviders(monaco: M, language: string) {
  if (providerLangs.has(language)) return;
  providerLangs.add(language);
  registerProviders(monaco, language, providerHost);
}

let openerRegistered = false;
function ensureOpener(monaco: M) {
  if (openerRegistered) return;
  openerRegistered = true;
  monaco.editor.registerEditorOpener({
    openCodeEditor(_source, resource, selectionOrPosition) {
      const pos = selectionOrPosition && "startLineNumber" in selectionOrPosition ? { l: selectionOrPosition.startLineNumber, c: selectionOrPosition.startColumn } : selectionOrPosition ? { l: selectionOrPosition.lineNumber, c: selectionOrPosition.column } : undefined;
      return host?.openFileAt(resource.fsPath, pos?.l, pos?.c) ?? false;
    },
  });
}

/** Henüz sunucuya bağlanmamış açık modelleri yeniden eşler (eklenti sonradan kurulduysa/etkinleştiyse). */
async function rescan(): Promise<void> {
  for (const [model, t] of [...tracked]) {
    if (!model.isDisposed() && !modelInstance.has(model)) await onModelOpened({ monaco: t.monaco, model, root: t.root, rel: t.rel });
  }
}

/** Etkin/devre dışı eklenti listesi değişince çağrılır: artık uygun olmayan sunucuları durdurur, yeni uygun olanları bağlar. */
export async function reconcile(): Promise<void> {
  const cands = await getCandidates();
  for (const inst of instances.values()) {
    const c = cands.find((x) => x.extId === inst.extId && x.def.id === inst.def.id);
    if (!c || !c.enabled || c.def.command !== inst.def.command || c.def.args.join(" ") !== inst.def.args.join(" ")) {
      await stopInstance(inst);
      removeServerStatus(inst.key);
      removePendingTrust(trustKey(inst.extId, inst.def.id, inst.def.command, inst.def.args));
      instances.delete(inst.key);
    }
  }
  await rescan();
}

async function restart(key: string) {
  const inst = instances.get(key);
  if (!inst) return;
  await stopInstance(inst);
  inst.crashes = [];
  inst.restarts = 0;
  inst.denied = false;
  inst.state = "stopped";
  await startInstance(inst);
}

async function retry(extId: string) {
  for (const inst of instances.values()) {
    if (inst.extId !== extId || inst.state === "running" || inst.starting) continue;
    inst.denied = false;
    inst.state = "stopped";
    await startInstance(inst);
  }
  await rescan();
}

async function grantTrust(id: string) {
  removePendingTrust(id);
  if (!host) return;
  const s = host.getSettings();
  const list = s.trusted_servers ?? [];
  if (!list.includes(id)) await host.saveSettings({ ...s, trusted_servers: [...list, id] });
  for (const inst of instances.values()) {
    if (trustKey(inst.extId, inst.def.id, inst.def.command, inst.def.args) === id && inst.state === "needs-trust") {
      inst.state = "stopped";
      await startInstance(inst);
    }
  }
}

function denyTrust(id: string) {
  removePendingTrust(id);
  for (const inst of instances.values()) {
    if (trustKey(inst.extId, inst.def.id, inst.def.command, inst.def.args) === id) {
      inst.denied = true;
      publishStatus(inst, "stopped", "Çalıştırma izni reddedildi");
    }
  }
}

async function installLibrary(entry: LibraryEntry): Promise<void> {
  await api.installLibraryExtension(entry.id, entry.version);
  const { syncExtensions } = await import("../extensions/register.ts");
  await syncExtensions(host?.getSettings().disabled_extensions ?? []);
  await reconcile();
}

/** Uygulama açılışında bir kez: erişim noktalarını bağlar ve panellerin kullandığı eylemleri etkinleştirir. */
export function initLspRegistry(h: LspHost): () => void {
  host = h;
  disposeReveal?.();
  disposeReveal = installRevealListener();
  setLspActions({
    restart: (key) => void restart(key),
    retry: (extId) => void retry(extId),
    grantTrust: (id) => void grantTrust(id),
    denyTrust,
    installLibrary,
  });
  return () => {
    disposeReveal?.();
    disposeReveal = null;
    for (const inst of instances.values()) void stopInstance(inst);
  };
}

