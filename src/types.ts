export type HomelabConfig = {
  ydevhub_url: string;
  ydevhub_key: string;
  ynetmon_url: string;
  ynetmon_key: string;
};

export type Note = {
  id: number;
  content: string;
  is_done: boolean;
  priority: string;
  date: string;
};

export type Task = {
  id: number;
  title: string;
  description?: string;
  status: string;
  priority: string;
  due_date?: string | null;
};

export type Knowledge = {
  id: number;
  service_tag: string;
  title: string;
  summary: string;
  linked_topics: string[];
  /** Yerel Bilgi Ağı kayıtlarından gelir; hub kayıtlarında yoktur. */
  agent?: string;
  device?: string;
  created_at?: string | number;
};

export type KnowledgeStorage = "local" | "hub" | "both";
export type KnowledgeRunMode = "off" | "app_open" | "always";

export type KnowledgeSettings = {
  storage: KnowledgeStorage;
  run_mode: KnowledgeRunMode;
  db_path?: string | null;
};

export type KnowledgeEntry = {
  id: number;
  service: string;
  title: string;
  summary: string;
  tags: string[];
  device: string;
  agent: string;
  created_at: string | number;
};

export type KnowledgeStatus = {
  db_path: string;
  entries: number;
  outbox: number;
  hub_configured: boolean;
  hub_url: string;
};

export type AgentKind = "agy" | "claude" | "codex";

export type ActiveAgentSession = {
  session_id: string;
  full_session_id: string;
  agent: AgentKind | string;
  title: string;
  cwd?: string | null;
  is_active: boolean;
  /** Oturum son 15 sn içinde yazıldı (canlı çalışıyor). is_active: son 5 dk. */
  is_working: boolean;
  model: string;
  last_tool: string;
  updated_ago_secs: number;
  subagent_count?: number;
};

export type SessionPrefs = {
  pinned: Record<string, boolean>;
  aliases: Record<string, string>;
};

export type SubagentInfo = {
  name: string;
  role: string;
  status: string;
};

export type FileHeatItem = {
  name: string;
  count: number;
};

export type RecentToolCall = {
  name: string;
  timestamp: string;
  detail: string;
};

/** Tek ajanın canlı telemetri görünümü; birden fazla ajan çalışırken sırayla gösterilir. */
export type AgentLiveView = {
  agent: AgentKind | string;
  /** Oturum kimliği: aynı türden birden fazla ajanı ayırt eder. */
  session_id?: string;
  title: string;
  model: string;
  state: "working" | "idle" | string;
  used_percentage: number;
  /** Bağlam penceresinde kullanılan / toplam token (limit bilinmiyorsa 0). */
  context_used?: number;
  context_limit?: number;
  session_cost: number;
  total_input_tokens: number;
  total_output_tokens: number;
  tools_per_minute: number;
  marquee_text: string;
  ticker_squares: string[];
  file_heat: FileHeatItem[];
  subagents: SubagentInfo[];
  recent_tools: RecentToolCall[];
};

export type AgentStatus = {
  model: string;
  used_percentage: number;
  context_used?: number;
  context_limit?: number;
  session_cost: number;
  total_input_tokens: number;
  total_output_tokens: number;
  mode: string;
  agent_state: string;
  active_sessions_count: number;
  quota_5h_percent: number;
  quota_weekly_percent: number;
  tools_per_minute: number;
  marquee_text: string;
  ticker_squares: string[];
  file_heat: FileHeatItem[];
  sessions: ActiveAgentSession[];
  subagents: SubagentInfo[];
  recent_tools: RecentToolCall[];
  /** Aynı anda çalışan ajanların görünümleri (boşsa üst düzey alanlar kullanılır). */
  agents: AgentLiveView[];
  /** Her ajan türünün en yeni oturum görünümü (Araç Akışı ajana göre gruplar). */
  flows?: AgentLiveView[];
};

export type NetworkData = {
  rx_bps: number;
  tx_bps: number;
  active_conns: number;
  devices: number;
  db_packets: number;
  status: "unconfigured" | "connecting" | "live" | "offline";
};

export type HubStatus = "unconfigured" | "loading" | "ok" | "error";

export type TerminalParams = {
  initCmd?: string;
  cwd?: string;
  kind?: "shell" | "agent" | "server";
  /** Sekme öne gelir ama klavye odağı çalınmaz (örn. ajan devriyle açılan oturum). Açılış zamanı (ms). */
  noFocusAt?: number;
};

export type AgentMarkdownFile = {
  path: string;
  name: string;
  agent: string;
  session_id: string;
  full_session_id: string;
  modified_ago_secs: number;
  size_bytes: number;
};

export type MarkdownParams = {
  path: string;
  agent?: string;
  content?: string;
};

export type ConnectionType = "ydevhub" | "ynetmon" | "projects-root";

export type Connection = {
  id: string;
  name: string;
  type: ConnectionType;
  url?: string;
  key?: string;
  path?: string;
};

export type CommandItem = { id: string; title: string; cmd: string };

export type TerminalPreset = {
  id: string;
  title: string;
  description: string;
  initCmd?: string;
  kind: "shell" | "agent" | "server";
};

export type NotificationSettings = {
  enabled: boolean;
  sound_enabled: boolean;
  sound_preset?: "notify" | "notify2";
  agent_done: boolean;
  quota_low: boolean;
  service_down: boolean;
  app_update: boolean;
  quota_threshold: number;
};

export type InstalledPlugin = {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  width: number;
  entry: string;
  permissions: string[];
};

export type PluginParams = {
  pluginId: string;
  name: string;
  permissions: string[];
};

export type ThemeBackground = {
  /** Tema klasörü (veya override'da `_user`) içindeki görsel dosya adı. */
  image?: string | null;
  fit?: "cover" | "contain" | "fill" | "tile" | null;
  blur?: number | null;
  dim?: number | null;
};

export type ThemeOpacity = {
  surface?: number | null;
  terminal?: number | null;
};

export type ThemeTerminalOptions = {
  font_size?: number | null;
  cursor_style?: "block" | "underline" | "bar" | null;
};

export type ThemeManifest = {
  id: string;
  name: string;
  description: string;
  author: string;
  builtin: boolean;
  /** Klasör temasında `themes/` altındaki klasör adı (id'den farklı olabilir). */
  dir?: string | null;
  /** Editör sözdizimi renkleri: varsayılan VS Code Dark+/Light+; buradaki anahtarlar (string, comment, keyword, function, type, variable, number …) üzerine yazar. */
  editor?: { tokens?: Record<string, string> } | null;
  vars: Record<string, string>;
  terminal?: Record<string, string> | null;
  background?: ThemeBackground | null;
  opacity?: ThemeOpacity | null;
  terminal_options?: ThemeTerminalOptions | null;
};

/** Kullanıcının seçili temanın üstüne bindirdiği alan-alan ayarlar. `image: null` = görseli kaldır. */
export type ThemeOverrides = {
  background?: ThemeBackground;
  opacity?: ThemeOpacity;
  terminal?: Record<string, string>;
  terminal_options?: ThemeTerminalOptions;
};

export type WindowControlsStyle = "mac" | "windows";

export type AppSettings = {
  /** Arayüz dili; yoksa sistem dilinden seçilir. */
  language?: "tr" | "en";
  window_controls?: WindowControlsStyle;
  notifications: NotificationSettings;
  connections: Connection[];
  disabled_modules: string[];
  quick_actions: CommandItem[];
  terminal_presets: TerminalPreset[];
  theme_id?: string;
  theme_overrides?: ThemeOverrides;
  /** Explorer'da son açılan klasörler (en yeni başta). */
  recent_folders?: string[];
  /** Kullanıcının çalıştırmasına izin verdiği dil sunucuları (`trustKey` değerleri). */
  trusted_servers?: string[];
  /** Devre dışı bırakılan eklenti kimlikleri. */
  disabled_extensions?: string[];
  /** Ajan devrinde hedef belirtilmezse açılacak ajan; "" = yok. */
  handoff_default_agent?: "" | "claude" | "agy" | "codex";
  /** Oturumlar sekmesinde ajan başına listelenen en fazla oturum (5-500, varsayılan 30). */
  sessions_per_agent?: number;
  /** Değiştirilen kısayollar: komut kimliği → `CmdOrCtrl+Shift+K`; "" = kapalı. Listede olmayan komut varsayılanı kullanır. */
  keybindings?: Record<string, string>;
};

/** Editör: `list_dir` girdisi. */
export type FsEntry = { name: string; is_dir: boolean; size: number };
export type FileContent = { content: string; mtime_ms: number };

/** Deklaratif eklenti (Rust `list_extensions`); `contributes` ham JSON'dur. */
export type ExtensionInfo = {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  min_app_version?: string | null;
  contributes: unknown;
  error?: string | null;
};

/** `lsp_probe` sonucu: dil sunucusu / önkoşul ikilisi makinede bulundu mu. */
export type ProbeResult = { found: boolean; path?: string | null; version?: string | null };

export type UpdateCheckResult = {
  current_version: string;
  latest_version: string;
  has_update: boolean;
  release_name: string;
  release_notes: string;
  html_url: string;
  asset_name: string;
  asset_url: string;
};

export type AgentCliInfo = {
  id: string;
  name: string;
  binary: string;
  npm_package?: string | null;
  is_installed: boolean;
  version?: string | null;
  path?: string | null;
  description: string;
  install_cmd: string;
  bypass_cmd?: string | null;
};

export type AgentEnvironmentStatus = {
  node_installed: boolean;
  node_version?: string | null;
  npm_installed: boolean;
  npm_version?: string | null;
  agents: AgentCliInfo[];
};

export type AgentInstallResult = {
  success: boolean;
  agent_id: string;
  message: string;
  output: string;
};

export type AgentUsageTotals = {
  agent: string;
  input_tokens: number;
  output_tokens: number;
  cache_tokens: number;
  cost_usd: number;
  estimated: boolean;
};

export type DailyUsagePoint = {
  date: string;
  agy_tokens: number;
  claude_tokens: number;
  codex_tokens: number;
  agy_cost: number;
  claude_cost: number;
  codex_cost: number;
};

export type UsageWindowSummary = {
  days: number;
  total_input_tokens: number;
  total_output_tokens: number;
  total_cache_tokens: number;
  total_cost_usd: number;
  by_agent: AgentUsageTotals[];
  daily: DailyUsagePoint[];
};

export type UsageAnalytics = {
  windows: {
    d1: UsageWindowSummary;
    d7: UsageWindowSummary;
    d30: UsageWindowSummary;
  };
  agy_quota_configured: boolean;
  codex_quota_5h_remaining: number | null;
  codex_quota_weekly_remaining: number | null;
  /** Eski sürümlerden gelen uzak snapshot'larda bulunmayabilir. */
  claude_quota_configured?: boolean;
  claude_quota_5h_remaining?: number | null;
  claude_quota_weekly_remaining?: number | null;
};

export type SyncStatusInfo = {
  connected: boolean;
  login: string;
  gist_id?: string | null;
  device_id: string;
  device_name: string;
  has_sync_key: boolean;
};

export type DeviceFlowStart = {
  device_code: string;
  user_code: string;
  verification_uri: string;
  expires_in: number;
  interval: number;
};

export type DeviceFlowPollResult = {
  status: "pending" | "slow_down" | "authorized";
  interval?: number | null;
  login?: string | null;
};

export type SyncPullResult = {
  changed: boolean;
  payload_json?: string | null;
  gist_id?: string | null;
};

export type SyncPushResult = {
  gist_id: string;
};

export type RemoteSessionSummary = {
  session_id: string;
  masked_id: string;
  agent: string;
  title: string;
  model: string;
  updated_at: number;
  device_id: string;
  device_name: string;
};

export type DeviceTelemetrySnapshot = {
  device_id: string;
  device_name: string;
  updated_at: number;
  usage: UsageAnalytics;
  recent_sessions: RemoteSessionSummary[];
};

export type SyncPreferences = {
  sync_layout: boolean;
};

export type AgentSetupId = "claude" | "codex" | "agy";

export type AgentSetupStatus = {
  id: AgentSetupId;
  cli_found: boolean;
  rules_path: string;
  rules_installed: boolean;
  mcp_installed: boolean;
  note?: string | null;
};

export type AgentPreview = {
  id: AgentSetupId;
  rules_path: string;
  rules_action: "add" | "update" | "none";
  mcp_target: string;
  mcp_action: "add" | "update" | "none" | "error";
  mcp_snippet: string;
  error?: string | null;
};

export type AgentApplyResult = {
  id: AgentSetupId;
  ok: boolean;
  message: string;
};

/** `~/.config/ydevdesk/commands/*.json` içinden gelen kullanıcı komutu (komut paleti). */
export type UserCommand = {
  id: string;
  title: string;
  subtitle: string;
  keywords: string[];
  group: string;
  command: string;
  new_terminal: boolean;
};
