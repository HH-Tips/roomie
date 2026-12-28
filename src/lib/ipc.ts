import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import type {
  AcpStreamEvent,
  AgenticSmokeTestResult,
  ConfigOption,
  ContentBlock,
  CreateSessionResponse,
  CustomAdapterConfig,
  CustomProviderConfig,
  DrawerSettings,
  DrawerState,
  GitCwdStatus,
  HandoffPlan,
  HarnessDescriptor,
  HistoryItem,
  HistorySearchHit,
  ImageFileData,
  LocalDiscoveryCandidate,
  MascotDefinition,
  MascotDeleteRequest,
  MascotsOverview,
  McpDeleteRequest,
  McpSaveRequest,
  McpServerConfig,
  OpencodeFallbackStatus,
  OrchestratorConfig,
  OrchestratorEvent,
  OrchestratorMode,
  OrchestratorRunStatus,
  PathMatch,
  PermissionDecision,
  PermissionProfile,
  PermissionRuleEntry,
  PinnedFavorite,
  PromptSnippet,
  RecentCwdEntry,
  RuntimeInfo,
  SaveProviderResponse,
  SecretFinding,
  SkillDeleteRequest,
  SkillsOverview,
  SttConfig,
  TranscriptionResult,
  TurnUsage,
  UserQuestionRequest,
  UserQuestionResponse,
  WhisperDownloadProgress,
  WhisperEnvironmentStatus,
} from "@/types";

export const DEFAULT_ORCHESTRATOR_CONFIG: OrchestratorConfig = {
  enabled: false,
  orchestrator: { harnessId: "", modelId: "", reasoning: null },
  executor: { harnessId: "", modelId: "", reasoning: null },
  defaultMode: "plan",
  maxIterations: 5,
};

export const DEFAULT_DRAWER_SETTINGS: DrawerSettings = {
  autoHide: true,
  hoverDelayMs: 500,
  collapseHysteresisMs: 350,
  overlayHistory: true,
  theme: "dark",
  language: "en",
  windowMode: "drawer",
  hotkey: "Ctrl+Alt+Space",
  widthPercent: 65,
  heightPx: 540,
  pauseHover: false,
  permissionProfile: "ask",
  notificationsEnabled: true,
  autostartEnabled: false,
  closeToTray: true,
  screenCaptureEnabled: false,
  monospaceFont: "JetBrains Mono",
  adapterIdleTimeoutMins: 0,
  defaultCwd: "",
  terminalCommand: "",
  ideCommand: "",
  disabledHarnesses: [],
  harnessOrder: [],
  lastModels: {},
  lastConfigOptions: {},
  activeMascot: "default",
};

export const DEFAULT_DRAWER_STATE: DrawerState = {
  isOpen: true,
  isPinned: false,
  isFullscreenSuppressed: false,
  isNormalWindow: false,
  supportsAnchoredDrawer: false,
  status: "idle",
  pendingApprovals: 0,
  permissionProfile: "ask",
};

/**
 * Rileva se il frontend è in esecuzione dentro una webview Tauri.
 */
export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function requireTauri(): void {
  if (!isTauriRuntime()) {
    throw new Error(
      "Tauri desktop backend not connected: start roomie with `npm run tauri dev`.",
    );
  }
}

export function formatIpcError(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (
    typeof err === "object" &&
    err !== null &&
    "message" in err &&
    typeof (err as { message: unknown }).message === "string"
  ) {
    return (err as { message: string }).message;
  }
  return String(err);
}

/**
 * Unico punto di passaggio tipizzato tra React e il backend Rust.
 * Non chiamare API Tauri sparse direttamente nei componenti UI.
 */
export const ipc = {
  async getDrawerState(): Promise<DrawerState> {
    requireTauri();
    return invoke<DrawerState>("drawer_get_state");
  },

  async setDrawerOpen(open: boolean): Promise<DrawerState> {
    requireTauri();
    return invoke<DrawerState>("drawer_set_open", { open });
  },

  async setDrawerPinned(pinned: boolean): Promise<DrawerState> {
    requireTauri();
    return invoke<DrawerState>("drawer_set_pinned", { pinned });
  },

  async setPermissionProfile(profile: PermissionProfile): Promise<DrawerState> {
    requireTauri();
    return invoke<DrawerState>("drawer_set_permission_profile", { profile });
  },

  async setVerticalResize(active: boolean, heightPx: number): Promise<number | null> {
    requireTauri();
    return invoke<number | null>("drawer_set_vertical_resize", { active, heightPx });
  },

  async openExternalUrl(url: string): Promise<void> {
    if (!isTauriRuntime()) {
      window.open(url, "_blank", "noopener,noreferrer");
      return;
    }
    await invoke<void>("drawer_open_external_url", { url });
  },

  async openLocalPath(path: string, cwd?: string): Promise<void> {
    requireTauri();
    await invoke<void>("drawer_open_local_path", {
      path,
      cwd: cwd && cwd.trim() ? cwd.trim() : null,
    });
  },

  async loadHistory(): Promise<HistoryItem[]> {
    requireTauri();
    return invoke<HistoryItem[]>("drawer_load_history");
  },

  async saveHistory(items: HistoryItem[]): Promise<void> {
    requireTauri();
    await invoke<void>("drawer_save_history", { items });
  },

  async loadTempHistory(): Promise<HistoryItem[]> {
    if (!isTauriRuntime()) {
      return [];
    }
    return invoke<HistoryItem[]>("drawer_load_temp_history");
  },

  async saveTempHistory(items: HistoryItem[]): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke<void>("drawer_save_temp_history", { items });
  },

  async searchHistory(query: string): Promise<HistorySearchHit[]> {
    if (!isTauriRuntime()) {
      return [];
    }
    return invoke<HistorySearchHit[]>("drawer_search_history", { query });
  },

  async getSettings(): Promise<DrawerSettings> {
    requireTauri();
    return invoke<DrawerSettings>("settings_get");
  },

  async updateSettings(settings: DrawerSettings): Promise<DrawerSettings> {
    requireTauri();
    return invoke<DrawerSettings>("settings_update", { settings });
  },

  async getRuntimeInfo(): Promise<RuntimeInfo> {
    requireTauri();
    return invoke<RuntimeInfo>("settings_runtime_info");
  },

  async listMcpServers(): Promise<McpServerConfig[]> {
    requireTauri();
    return invoke<McpServerConfig[]>("mcp_list");
  },

  async saveMcpServer(server: McpServerConfig): Promise<McpServerConfig[]> {
    requireTauri();
    return invoke<McpServerConfig[]>("mcp_save", { server });
  },

  async setMcpServerEnabled(
    id: string,
    enabled: boolean,
  ): Promise<McpServerConfig[]> {
    requireTauri();
    return invoke<McpServerConfig[]>("mcp_set_enabled", { id, enabled });
  },

  async deleteMcpServer(id: string): Promise<McpServerConfig[]> {
    requireTauri();
    return invoke<McpServerConfig[]>("mcp_delete", { id });
  },

  async listSkills(): Promise<SkillsOverview> {
    requireTauri();
    return invoke<SkillsOverview>("skills_list");
  },

  async setSkillEnabled(id: string, enabled: boolean): Promise<SkillsOverview> {
    requireTauri();
    return invoke<SkillsOverview>("skills_set_enabled", { id, enabled });
  },

  async addSkillDir(dir: string): Promise<SkillsOverview> {
    requireTauri();
    return invoke<SkillsOverview>("skills_add_dir", { dir });
  },

  async removeSkillDir(dir: string): Promise<SkillsOverview> {
    requireTauri();
    return invoke<SkillsOverview>("skills_remove_dir", { dir });
  },

  async deleteSkill(id: string): Promise<SkillsOverview> {
    requireTauri();
    return invoke<SkillsOverview>("skills_delete", { id });
  },

  async resolveSkillDeleteRequest(
    requestId: string,
    confirmed: boolean,
  ): Promise<boolean> {
    requireTauri();
    return invoke<boolean>("skills_resolve_delete_request", {
      requestId,
      confirmed,
    });
  },

  async listHarnesses(): Promise<HarnessDescriptor[]> {
    requireTauri();
    return invoke<HarnessDescriptor[]>("acp_list_harnesses");
  },

  async initializeHarness(
    harnessId: string,
    cwd: string,
  ): Promise<HarnessDescriptor> {
    requireTauri();
    return invoke<HarnessDescriptor>("acp_initialize_harness", {
      harnessId,
      cwd,
    });
  },

  async closeSession(sessionId: string): Promise<void> {
    requireTauri();
    return invoke<void>("acp_close_session", { sessionId });
  },

  async createAcpSession(
    harnessId: string,
    cwd: string,
    chatId?: string,
  ): Promise<CreateSessionResponse> {
    requireTauri();
    return invoke<CreateSessionResponse>("acp_create_session", {
      harnessId,
      cwd,
      chatId,
    });
  },

  async resumeAcpSession(
    harnessId: string,
    sessionId: string,
    cwd: string,
    chatId?: string,
  ): Promise<CreateSessionResponse> {
    requireTauri();
    return invoke<CreateSessionResponse>("acp_resume_session", {
      harnessId,
      sessionId,
      cwd,
      chatId,
    });
  },

  async forkAcpSession(
    harnessId: string,
    sessionId: string,
    cwd: string,
    chatId?: string,
  ): Promise<CreateSessionResponse> {
    requireTauri();
    return invoke<CreateSessionResponse>("acp_fork_session", {
      harnessId,
      sessionId,
      cwd,
      chatId,
    });
  },

  async setChatScreenCapture(chatId: string, enabled: boolean): Promise<void> {
    requireTauri();
    await invoke("acp_set_chat_screen_capture", { chatId, enabled });
  },

  async sendAcpPrompt(
    harnessId: string,
    sessionId: string,
    prompt: ContentBlock[],
  ): Promise<{ text: string; stopReason: string; usage?: TurnUsage }> {
    requireTauri();
    return invoke<{ text: string; stopReason: string; usage?: TurnUsage }>(
      "acp_send_prompt",
      {
        harnessId,
        sessionId,
        prompt,
      },
    );
  },

  async setAcpConfigOption(
    harnessId: string,
    sessionId: string,
    configId: string,
    value: string,
  ): Promise<void> {
    requireTauri();
    await invoke("acp_set_config_option", {
      harnessId,
      sessionId,
      configId,
      value,
    });
  },

  async cancelAcpPrompt(harnessId: string, sessionId: string): Promise<void> {
    requireTauri();
    return invoke<void>("acp_cancel_prompt", { harnessId, sessionId });
  },

  async resolvePermission(
    harnessId: string,
    requestId: string,
    decision: PermissionDecision,
  ): Promise<void> {
    requireTauri();
    return invoke<void>("acp_resolve_permission", {
      harnessId,
      requestId,
      decision,
    });
  },

  async resolveUserQuestion(
    requestId: string,
    response: UserQuestionResponse,
  ): Promise<void> {
    requireTauri();
    return invoke<void>("acp_resolve_user_question", {
      requestId,
      response,
    });
  },

  async launchTerminalAuth(harnessId: string, cwd?: string): Promise<string> {
    requireTauri();
    return invoke<string>("acp_launch_terminal_auth", {
      harnessId,
      cwd: cwd && cwd.trim() ? cwd.trim() : null,
    });
  },

  async listCustomAdapters(): Promise<CustomAdapterConfig[]> {
    if (!isTauriRuntime()) return [];
    return invoke<CustomAdapterConfig[]>("custom_adapters_list");
  },

  async saveCustomAdapter(
    adapter: CustomAdapterConfig,
  ): Promise<CustomAdapterConfig[]> {
    requireTauri();
    return invoke<CustomAdapterConfig[]>("custom_adapters_save", { adapter });
  },

  async deleteCustomAdapter(id: string): Promise<CustomAdapterConfig[]> {
    requireTauri();
    return invoke<CustomAdapterConfig[]>("custom_adapters_delete", { id });
  },

  async listFavorites(): Promise<PinnedFavorite[]> {
    if (!isTauriRuntime()) return [];
    return invoke<PinnedFavorite[]>("favorites_list");
  },

  async saveFavorite(favorite: PinnedFavorite): Promise<PinnedFavorite[]> {
    requireTauri();
    return invoke<PinnedFavorite[]>("favorites_save", { favorite });
  },

  async deleteFavorite(id: string): Promise<PinnedFavorite[]> {
    requireTauri();
    return invoke<PinnedFavorite[]>("favorites_delete", { id });
  },

  async listSnippets(): Promise<PromptSnippet[]> {
    if (!isTauriRuntime()) return [];
    return invoke<PromptSnippet[]>("snippets_list");
  },

  async saveSnippet(snippet: PromptSnippet): Promise<PromptSnippet[]> {
    requireTauri();
    return invoke<PromptSnippet[]>("snippets_save", { snippet });
  },

  async deleteSnippet(id: string): Promise<PromptSnippet[]> {
    requireTauri();
    return invoke<PromptSnippet[]>("snippets_delete", { id });
  },

  async listPermissionRules(): Promise<PermissionRuleEntry[]> {
    if (!isTauriRuntime()) return [];
    return invoke<PermissionRuleEntry[]>("permissions_list_rules");
  },

  async deletePermissionRule(
    harnessId: string,
    toolKind: string,
  ): Promise<PermissionRuleEntry[]> {
    requireTauri();
    return invoke<PermissionRuleEntry[]>("permissions_delete_rule", {
      harnessId,
      toolKind,
    });
  },

  async clearPermissionRules(): Promise<PermissionRuleEntry[]> {
    requireTauri();
    return invoke<PermissionRuleEntry[]>("permissions_clear_rules");
  },

  async listProviders(): Promise<CustomProviderConfig[]> {
    requireTauri();
    return invoke<CustomProviderConfig[]>("providers_list");
  },

  async saveProvider(
    provider: CustomProviderConfig,
    apiKey: string,
    autoFetchModels = true,
  ): Promise<SaveProviderResponse> {
    requireTauri();
    return invoke<SaveProviderResponse>("providers_save", {
      provider,
      apiKey: apiKey.trim() ? apiKey.trim() : null,
      autoFetchModels,
    });
  },

  async refreshProviderModels(
    providerId: string,
  ): Promise<SaveProviderResponse> {
    requireTauri();
    return invoke<SaveProviderResponse>("providers_refresh_models", {
      providerId,
    });
  },

  async setProviderModelsEnabled(
    providerId: string,
    modelIds: string[],
    enabled: boolean,
  ): Promise<CustomProviderConfig[]> {
    requireTauri();
    return invoke<CustomProviderConfig[]>("providers_set_models_enabled", {
      providerId,
      modelIds,
      enabled,
    });
  },

  async deleteProvider(
    providerId: string,
    secretRef: string,
  ): Promise<CustomProviderConfig[]> {
    requireTauri();
    return invoke<CustomProviderConfig[]>("providers_delete", {
      providerId,
      secretRef,
    });
  },

  async discoverLocalProviders(): Promise<LocalDiscoveryCandidate[]> {
    requireTauri();
    return invoke<LocalDiscoveryCandidate[]>("providers_discover_local");
  },

  async getOpencodeFallbackStatus(): Promise<OpencodeFallbackStatus> {
    if (!isTauriRuntime()) {
      return { active: false, configPath: "", managedProviderIds: [] };
    }
    return invoke<OpencodeFallbackStatus>("providers_opencode_fallback_status");
  },

  async applyOpencodeFallback(): Promise<OpencodeFallbackStatus> {
    requireTauri();
    return invoke<OpencodeFallbackStatus>("providers_apply_opencode_fallback");
  },

  async removeOpencodeFallback(): Promise<OpencodeFallbackStatus> {
    requireTauri();
    return invoke<OpencodeFallbackStatus>("providers_remove_opencode_fallback");
  },

  async testProviderAgentic(
    providerId: string,
    modelId?: string,
  ): Promise<AgenticSmokeTestResult> {
    requireTauri();
    return invoke<AgenticSmokeTestResult>("providers_test_agentic", {
      providerId,
      modelId: modelId && modelId.trim() ? modelId.trim() : null,
    });
  },

  async getGitStatus(cwd: string): Promise<GitCwdStatus | null> {
    if (!isTauriRuntime() || !cwd.trim()) return null;
    return invoke<GitCwdStatus | null>("context_git_status", { cwd });
  },

  async getDefaultCwd(): Promise<string> {
    requireTauri();
    return invoke<string>("context_default_cwd");
  },

  async createTempCwd(): Promise<string> {
    if (!isTauriRuntime()) {
      return "/tmp/roomie-temp/chat-preview";
    }
    return invoke<string>("context_create_temp_cwd");
  },

  async cleanupTempCwd(path: string): Promise<void> {
    if (!isTauriRuntime() || !path.trim()) return;
    await invoke<void>("context_cleanup_temp_cwd", { path });
  },

  async untrackTempCwd(path: string): Promise<void> {
    if (!isTauriRuntime() || !path.trim()) return;
    await invoke<void>("context_untrack_temp_cwd", { path });
  },

  async checkTempCwdsExist(paths: string[]): Promise<string[]> {
    if (!isTauriRuntime() || paths.length === 0) return paths;
    return invoke<string[]>("context_check_temp_cwds_exist", { paths });
  },

  async pickDirectory(
    initialDir?: string,
    title?: string,
  ): Promise<string | null> {
    requireTauri();
    return invoke<string | null>("context_pick_directory", {
      initialDir: initialDir ?? null,
      title: title ?? null,
    });
  },

  async captureRegion(): Promise<ImageFileData> {
    requireTauri();
    return invoke<ImageFileData>("context_capture_region");
  },

  async listRecentCwds(): Promise<RecentCwdEntry[]> {
    if (!isTauriRuntime()) return [];
    return invoke<RecentCwdEntry[]>("context_list_recent_cwds");
  },

  async recordRecentCwd(path: string): Promise<RecentCwdEntry[]> {
    if (!isTauriRuntime()) return [];
    return invoke<RecentCwdEntry[]>("context_record_recent_cwd", { path });
  },

  async setCwdPinned(path: string, pinned: boolean): Promise<RecentCwdEntry[]> {
    if (!isTauriRuntime()) return [];
    return invoke<RecentCwdEntry[]>("context_set_cwd_pinned", { path, pinned });
  },

  async removeRecentCwd(path: string): Promise<RecentCwdEntry[]> {
    if (!isTauriRuntime()) return [];
    return invoke<RecentCwdEntry[]>("context_remove_recent_cwd", { path });
  },

  async searchPaths(cwd: string, query: string): Promise<PathMatch[]> {
    requireTauri();
    return invoke<PathMatch[]>("context_search_paths", { cwd, query });
  },

  async resolveFileInCwd(
    cwd: string,
    nameOrPath: string,
    sizeBytes?: number,
  ): Promise<PathMatch | null> {
    requireTauri();
    return invoke<PathMatch | null>("context_resolve_file_in_cwd", {
      cwd,
      nameOrPath,
      sizeBytes: sizeBytes ?? null,
    });
  },

  async readImageFile(path: string): Promise<ImageFileData> {
    requireTauri();
    return invoke<ImageFileData>("context_read_image_file", { path });
  },

  async scanSecrets(text: string): Promise<SecretFinding[]> {
    requireTauri();
    return invoke<SecretFinding[]>("context_scan_secrets", { text });
  },

  async previewHandoff(
    harnessId: string,
    sessionId: string,
    cwd: string,
  ): Promise<HandoffPlan> {
    requireTauri();
    return invoke<HandoffPlan>("handoff_preview", {
      harnessId,
      sessionId,
      cwd,
    });
  },

  async openInTerminal(
    harnessId: string,
    sessionId: string,
    cwd: string,
  ): Promise<HandoffPlan> {
    requireTauri();
    return invoke<HandoffPlan>("handoff_open_terminal", {
      harnessId,
      sessionId,
      cwd,
    });
  },

  async openInIde(
    cwd: string,
    file?: string,
    line?: number,
    sessionId?: string,
  ): Promise<void> {
    requireTauri();
    return invoke<void>("handoff_open_ide", { cwd, file, line, sessionId });
  },

  async onDrawerStateChanged(
    handler: (state: DrawerState) => void,
  ): Promise<UnlistenFn> {
    if (!isTauriRuntime()) {
      return () => undefined;
    }
    return listen<DrawerState>("roomie://drawer-state", (event) => {
      handler(event.payload);
    });
  },

  async onAcpStream(
    handler: (event: AcpStreamEvent) => void,
  ): Promise<UnlistenFn> {
    if (!isTauriRuntime()) {
      return () => undefined;
    }
    return listen<AcpStreamEvent>("roomie://acp-stream", (event) => {
      handler(event.payload);
    });
  },

  async onSkillDeleteRequest(
    handler: (request: SkillDeleteRequest) => void,
  ): Promise<UnlistenFn> {
    if (!isTauriRuntime()) {
      return () => undefined;
    }
    return listen<SkillDeleteRequest>(
      "roomie://skill-delete-request",
      (event) => {
        handler(event.payload);
      },
    );
  },

  async onUserQuestionRequest(
    handler: (request: UserQuestionRequest) => void,
  ): Promise<UnlistenFn> {
    if (!isTauriRuntime()) {
      return () => undefined;
    }
    return listen<UserQuestionRequest>(
      "roomie://ask-user-question",
      (event) => {
        handler(event.payload);
      },
    );
  },

  async onSkillsUpdated(
    handler: (overview: SkillsOverview) => void,
  ): Promise<UnlistenFn> {
    if (!isTauriRuntime()) {
      return () => undefined;
    }
    return listen<SkillsOverview>("roomie://skills-updated", (event) => {
      handler(event.payload);
    });
  },

  async onMcpServersUpdated(
    handler: (servers: McpServerConfig[]) => void,
  ): Promise<UnlistenFn> {
    if (!isTauriRuntime()) {
      return () => undefined;
    }
    return listen<McpServerConfig[]>(
      "roomie://mcp-servers-updated",
      (event) => {
        handler(event.payload);
      },
    );
  },

  async resolveMcpDeleteRequest(
    requestId: string,
    confirmed: boolean,
  ): Promise<boolean> {
    if (!isTauriRuntime()) {
      return false;
    }
    return invoke<boolean>("mcp_resolve_delete_request", {
      requestId,
      confirmed,
    });
  },

  async onMcpDeleteRequest(
    handler: (request: McpDeleteRequest) => void,
  ): Promise<UnlistenFn> {
    if (!isTauriRuntime()) {
      return () => undefined;
    }
    return listen<McpDeleteRequest>("roomie://mcp-delete-request", (event) => {
      handler(event.payload);
    });
  },

  async resolveMcpSaveRequest(
    requestId: string,
    confirmed: boolean,
  ): Promise<boolean> {
    if (!isTauriRuntime()) {
      return false;
    }
    return invoke<boolean>("mcp_resolve_save_request", {
      requestId,
      confirmed,
    });
  },

  async onMcpSaveRequest(
    handler: (request: McpSaveRequest) => void,
  ): Promise<UnlistenFn> {
    if (!isTauriRuntime()) {
      return () => undefined;
    }
    return listen<McpSaveRequest>("roomie://mcp-save-request", (event) => {
      handler(event.payload);
    });
  },

  async listMascots(): Promise<MascotsOverview> {
    if (!isTauriRuntime()) {
      return { mascotsDir: "", activeId: "default", mascots: [] };
    }
    return invoke<MascotsOverview>("mascots_list");
  },

  async getMascot(id: string): Promise<MascotDefinition> {
    requireTauri();
    return invoke<MascotDefinition>("mascots_get", { id });
  },

  async saveMascot(mascot: MascotDefinition): Promise<MascotsOverview> {
    requireTauri();
    return invoke<MascotsOverview>("mascots_save", { mascot });
  },

  async readMascotModelGlb(id: string): Promise<ArrayBuffer> {
    requireTauri();
    const raw = await invoke<ArrayBuffer | Uint8Array | number[]>(
      "mascots_read_model_glb",
      { id },
    );
    if (raw instanceof ArrayBuffer) {
      return raw;
    }
    if (raw instanceof Uint8Array) {
      return raw.buffer.slice(
        raw.byteOffset,
        raw.byteOffset + raw.byteLength,
      ) as ArrayBuffer;
    }
    return new Uint8Array(raw).buffer;
  },

  async setActiveMascot(id: string): Promise<MascotsOverview> {
    requireTauri();
    return invoke<MascotsOverview>("mascots_set_active", { id });
  },

  async deleteMascot(id: string): Promise<MascotsOverview> {
    requireTauri();
    return invoke<MascotsOverview>("mascots_delete", { id });
  },

  async resolveMascotDeleteRequest(
    requestId: string,
    confirmed: boolean,
  ): Promise<boolean> {
    if (!isTauriRuntime()) {
      return false;
    }
    return invoke<boolean>("mascots_resolve_delete_request", {
      requestId,
      confirmed,
    });
  },

  async onMascotDeleteRequest(
    handler: (request: MascotDeleteRequest) => void,
  ): Promise<UnlistenFn> {
    if (!isTauriRuntime()) {
      return () => undefined;
    }
    return listen<MascotDeleteRequest>(
      "roomie://mascot-delete-request",
      (event) => {
        handler(event.payload);
      },
    );
  },

  async onMascotsUpdated(
    handler: (overview: MascotsOverview) => void,
  ): Promise<UnlistenFn> {
    if (!isTauriRuntime()) {
      return () => undefined;
    }
    return listen<MascotsOverview>("roomie://mascots-updated", (event) => {
      handler(event.payload);
    });
  },

  async onDragDropEvent(
    handler: Parameters<ReturnType<typeof getCurrentWebview>["onDragDropEvent"]>[0],
  ): Promise<UnlistenFn> {
    if (!isTauriRuntime()) {
      return () => undefined;
    }
    return getCurrentWebview().onDragDropEvent(handler);
  },

  async getSttConfig(): Promise<SttConfig> {
    if (!isTauriRuntime()) {
      return {
        backend: "local_whisper",
        whisperBinary: "whisper-cli",
        model: "base",
        language: "auto",
        computeDevice: "cpu_ram",
        threads: 4,
      };
    }
    return invoke<SttConfig>("stt_get_config");
  },

  async updateSttConfig(config: SttConfig): Promise<SttConfig> {
    requireTauri();
    return invoke<SttConfig>("stt_update_config", { config });
  },

  async setSttApiKey(secret: string): Promise<void> {
    requireTauri();
    await invoke<void>("stt_set_api_key", { secret });
  },

  async hasSttApiKey(): Promise<boolean> {
    if (!isTauriRuntime()) {
      return false;
    }
    return invoke<boolean>("stt_has_api_key");
  },

  async deleteSttApiKey(): Promise<void> {
    requireTauri();
    await invoke<void>("stt_delete_api_key");
  },

  async sttStartRecording(): Promise<void> {
    requireTauri();
    await invoke<void>("stt_start_recording");
  },

  async sttStopAndTranscribe(): Promise<TranscriptionResult> {
    requireTauri();
    return invoke<TranscriptionResult>("stt_stop_and_transcribe");
  },

  async sttCancelRecording(): Promise<void> {
    if (!isTauriRuntime()) {
      return;
    }
    await invoke<void>("stt_cancel_recording");
  },

  async getWhisperStatus(): Promise<WhisperEnvironmentStatus> {
    requireTauri();
    return invoke<WhisperEnvironmentStatus>("stt_whisper_status");
  },

  async downloadWhisperBinary(
    preferGpu = false,
  ): Promise<WhisperEnvironmentStatus> {
    requireTauri();
    return invoke<WhisperEnvironmentStatus>("stt_download_whisper_binary", {
      preferGpu,
    });
  },

  async downloadWhisperModel(
    modelId: string,
  ): Promise<WhisperEnvironmentStatus> {
    requireTauri();
    return invoke<WhisperEnvironmentStatus>("stt_download_whisper_model", {
      modelId,
    });
  },

  async deleteWhisperModel(modelId: string): Promise<WhisperEnvironmentStatus> {
    requireTauri();
    return invoke<WhisperEnvironmentStatus>("stt_delete_whisper_model", {
      modelId,
    });
  },

  async cancelWhisperDownload(): Promise<void> {
    if (!isTauriRuntime()) {
      return;
    }
    await invoke<void>("stt_cancel_whisper_download");
  },

  async onSttDownloadProgress(
    handler: (progress: WhisperDownloadProgress) => void,
  ): Promise<UnlistenFn> {
    if (!isTauriRuntime()) {
      return () => undefined;
    }
    return listen<WhisperDownloadProgress>(
      "roomie://stt-download-progress",
      (event) => {
        handler(event.payload);
      },
    );
  },

  async onFocusComposer(handler: () => void): Promise<UnlistenFn> {
    if (!isTauriRuntime()) {
      return () => undefined;
    }
    return listen<void>("roomie://focus-composer", () => {
      handler();
    });
  },

  async onOpenSettings(handler: () => void): Promise<UnlistenFn> {
    if (!isTauriRuntime()) {
      return () => undefined;
    }
    return listen<void>("roomie://open-settings", () => {
      handler();
    });
  },

  async onOpenSession(
    handler: (targetId: string) => void,
  ): Promise<UnlistenFn> {
    if (!isTauriRuntime()) {
      return () => undefined;
    }
    return listen<string>("roomie://open-session", (event) => {
      handler(event.payload);
    });
  },

  async onSettingsUpdated(
    handler: (settings: DrawerSettings) => void,
  ): Promise<UnlistenFn> {
    if (!isTauriRuntime()) {
      return () => undefined;
    }
    return listen<DrawerSettings>("roomie://settings-updated", (event) => {
      handler(event.payload);
    });
  },

  async onPermissionRulesUpdated(
    handler: (rules: PermissionRuleEntry[]) => void,
  ): Promise<UnlistenFn> {
    if (!isTauriRuntime()) {
      return () => undefined;
    }
    return listen<PermissionRuleEntry[]>(
      "roomie://permission-rules-updated",
      (event) => {
        handler(event.payload);
      },
    );
  },

  async onAdaptersRestarted(handler: () => void): Promise<UnlistenFn> {
    if (!isTauriRuntime()) {
      return () => undefined;
    }
    return listen<void>("roomie://adapters-restarted", () => {
      handler();
    });
  },

  async getOrchestratorConfig(): Promise<OrchestratorConfig> {
    if (!isTauriRuntime()) {
      return { ...DEFAULT_ORCHESTRATOR_CONFIG };
    }
    return invoke<OrchestratorConfig>("orchestrator_get_config");
  },

  async updateOrchestratorConfig(
    config: OrchestratorConfig,
  ): Promise<OrchestratorConfig> {
    requireTauri();
    return invoke<OrchestratorConfig>("orchestrator_update_config", { config });
  },

  async probeHarnessConfigOptions(
    harnessId: string,
    cwd: string,
    modelId?: string | null,
    forceRefresh?: boolean,
  ): Promise<ConfigOption[]> {
    requireTauri();
    return invoke<ConfigOption[]>("orchestrator_probe_harness_options", {
      harnessId,
      cwd,
      modelId: modelId ?? null,
      forceRefresh: Boolean(forceRefresh),
    });
  },

  async sendOrchestratorPrompt(params: {
    threadId: string;
    cwd: string;
    mode: OrchestratorMode;
    prompt: ContentBlock[];
    orchestratorSessionId?: string | null;
    executorSessionId?: string | null;
  }): Promise<OrchestratorRunStatus> {
    requireTauri();
    return invoke<OrchestratorRunStatus>("orchestrator_send_prompt", {
      threadId: params.threadId,
      cwd: params.cwd,
      mode: params.mode,
      prompt: params.prompt,
      orchestratorSessionId: params.orchestratorSessionId ?? null,
      executorSessionId: params.executorSessionId ?? null,
    });
  },

  async approveOrchestratorPlan(
    threadId: string,
    planId: string,
  ): Promise<OrchestratorRunStatus> {
    requireTauri();
    return invoke<OrchestratorRunStatus>("orchestrator_approve_plan", {
      threadId,
      planId,
    });
  },

  async rejectOrchestratorPlan(
    threadId: string,
    planId: string,
  ): Promise<boolean> {
    requireTauri();
    return invoke<boolean>("orchestrator_reject_plan", {
      threadId,
      planId,
    });
  },

  async cancelOrchestrator(threadId: string): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke<void>("orchestrator_cancel", { threadId });
  },

  async listenOrchestratorEvents(
    handler: (event: OrchestratorEvent) => void,
  ): Promise<UnlistenFn> {
    if (!isTauriRuntime()) {
      return () => undefined;
    }
    return listen<OrchestratorEvent>("roomie://orchestrator-event", (event) => {
      handler(event.payload);
    });
  },
};
