import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
} from "react";
import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  BookmarkPlus,
  Bug,
  ChevronUp,
  Command,
  Compass,
  Crop,
  ExternalLink,
  FolderOpen,
  GitCompare,
  ListChecks,
  ListPlus,
  Loader2,
  MessageSquare,
  MessageSquareDashed,
  Mic,
  Monitor,
  MonitorOff,
  PanelLeft,
  Pencil,
  Pin,
  Plug,
  Plus,
  Reply,
  RotateCcw,
  Settings,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Square,
  Star,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import {
  BitMascot,
  resolveBitMascotState,
  type BitMascotEmotion,
} from "@/components/BitMascot";
import { CollapsedHandle } from "@/components/CollapsedHandle";
import { ContextMenu } from "@/components/ContextMenu";
import { CustomSelect } from "@/components/CustomSelect";
import {
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  WorkspaceSidebar,
} from "@/components/WorkspaceSidebar";
import { AttachmentFileIcon } from "@/components/MessageAttachments";
import { MessageItem } from "@/components/MessageItem";
import type { SettingsPanelHandle } from "@/components/SettingsPanel";
import { TooltipOverlay } from "@/components/TooltipOverlay";
import { useAcpSessions } from "@/hooks/useAcpSessions";
import { useContextMenu } from "@/hooks/useContextMenu";
import {
  applyTheme,
  clampWidthPercent,
  MAX_WIDTH_PERCENT,
  mergeBackendDrawerState,
  MIN_DRAWER_WIDTH_PX,
  useDrawerLifecycle,
} from "@/hooks/useDrawerLifecycle";
import {
  createImageThumbnailDataUrl,
  getAttachmentFallbackSummary,
  inferMimeTypeFromName,
  buildMonoFontStack,
  checkModelSupportsImages,
  isImageFileName,
  resolveMessageDisplay,
} from "@/lib/attachments";
import {
  handleListBackspace,
  handleListIndent,
  handleListNewline,
  handleListSpaceShortcut,
  type ComposerEditResult,
} from "@/lib/composerList";
import {
  areSidebarHistorySnapshotsEqual,
  createEmptySession,
  findLastStreamingIndex,
  nowTime,
  sanitizeHistoryForPersistence,
  sanitizeTempHistoryForPersistence,
  sortHarnessesByOrder,
} from "@/lib/history";
import {
  formatMessage,
  getTranslations,
  I18nProvider,
} from "@/lib/i18n";
import {
  DEFAULT_DRAWER_SETTINGS,
  DEFAULT_DRAWER_STATE,
  DEFAULT_ORCHESTRATOR_CONFIG,
  formatIpcError,
  ipc,
  isTauriRuntime,
} from "@/lib/ipc";
import {
  buildOrchestratorDescriptor,
  buildOrchestratorModeOptions,
  formatOrchestratorPairLabel,
  isOrchestratorConfigured,
} from "@/lib/orchestrator";
import {
  downloadMarkdownFile,
  exportThreadToMarkdown,
  suggestMarkdownFilename,
} from "@/lib/exportMarkdown";
import { redactSecrets, scanSecretsLocal } from "@/lib/security";
import { DrawerSurfaceContext } from "@/lib/drawerSurface";
import type { PaletteItem } from "@/components/CommandPaletteModal";
import type {
  AttachedFileItem,
  ChatMessage,
  CustomAdapterConfig,
  CustomProviderConfig,
  MascotDefinition,
  MascotDeleteRequest,
  MascotsOverview,
  OrchestratorConfig,
  McpDeleteRequest,
  McpSaveRequest,
  DrawerActivityStatus,
  DrawerSettings,
  DrawerState,
  DrawerTab,
  GitCwdStatus,
  HandoffPlan,
  HarnessDescriptor,
  HistoryItem,
  HistorySearchHit,
  Language,
  McpServerConfig,
  OpencodeFallbackStatus,
  PathMatch,
  PermissionProfile,
  PermissionRuleEntry,
  PinnedFavorite,
  PromptSnippet,
  RecentCwdEntry,
  ReplyQuote,
  SaveProviderResponse,
  SecretFinding,
  SkillDeleteRequest,
  SttConfig,
  SkillsOverview,
} from "@/types";
import { ORCHESTRATOR_HARNESS_ID } from "@/types";

const SettingsPanel = lazy(() =>
  import("@/components/SettingsPanel").then((m) => ({
    default: m.SettingsPanel,
  })),
);
const HandoffModal = lazy(() =>
  import("@/components/HandoffModal").then((m) => ({
    default: m.HandoffModal,
  })),
);
const SkillDeleteModal = lazy(() =>
  import("@/components/SkillDeleteModal").then((m) => ({
    default: m.SkillDeleteModal,
  })),
);
const McpDeleteModal = lazy(() =>
  import("@/components/McpDeleteModal").then((m) => ({
    default: m.McpDeleteModal,
  })),
);
const McpSaveModal = lazy(() =>
  import("@/components/McpSaveModal").then((m) => ({
    default: m.McpSaveModal,
  })),
);
const MascotDeleteModal = lazy(() =>
  import("@/components/MascotDeleteModal").then((m) => ({
    default: m.MascotDeleteModal,
  })),
);
const CommandPaletteModal = lazy(() =>
  import("@/components/CommandPaletteModal").then((m) => ({
    default: m.CommandPaletteModal,
  })),
);
const OrchestratorConfigModal = lazy(() =>
  import("@/components/OrchestratorConfigModal").then((m) => ({
    default: m.OrchestratorConfigModal,
  })),
);

const PERMISSION_LABEL: Record<PermissionProfile, string> = {
  ask: "Ask",
  auto_edit: "Auto-Edit",
  full_auto: "Full-Auto",
};

export function App() {
  const tauriConnected = isTauriRuntime();
  const [drawerState, setDrawerState] = useState<DrawerState>(DEFAULT_DRAWER_STATE);
  const drawerStateRef = useRef<DrawerState>(drawerState);
  drawerStateRef.current = drawerState;
  const [settings, setSettings] = useState<DrawerSettings>(DEFAULT_DRAWER_SETTINGS);
  const [orchestratorConfig, setOrchestratorConfig] = useState<OrchestratorConfig>(
    DEFAULT_ORCHESTRATOR_CONFIG,
  );
  const orchestratorConfigRef = useRef<OrchestratorConfig>(orchestratorConfig);
  orchestratorConfigRef.current = orchestratorConfig;
  const [orchestratorModalOpen, setOrchestratorModalOpen] = useState(false);
  const language: Language = settings.language === "it" ? "it" : "en";
  const t = getTranslations(language);
  const languageRef = useRef<Language>(language);
  const [opencodeDbPath, setOpencodeDbPath] = useState("");
  const [harnesses, setHarnesses] = useState<HarnessDescriptor[]>([]);
  const [customAdapters, setCustomAdapters] = useState<CustomAdapterConfig[]>([]);
  const [providers, setProviders] = useState<CustomProviderConfig[]>([]);
  const [opencodeFallbackStatus, setOpencodeFallbackStatus] =
    useState<OpencodeFallbackStatus>({
      active: false,
      configPath: "",
      managedProviderIds: [],
    });
  const [fallbackBannerDismissed, setFallbackBannerDismissed] = useState(false);
  const [recentCwds, setRecentCwds] = useState<RecentCwdEntry[]>([]);
  const [favorites, setFavorites] = useState<PinnedFavorite[]>([]);
  const [snippets, setSnippets] = useState<PromptSnippet[]>([]);
  const [permissionRules, setPermissionRules] = useState<PermissionRuleEntry[]>([]);
  const [gitStatus, setGitStatus] = useState<GitCwdStatus | null>(null);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [isCapturingRegion, setIsCapturingRegion] = useState(false);
  const [pendingImageGuard, setPendingImageGuard] = useState(false);
  const [waitingChatAuthHarness, setWaitingChatAuthHarness] = useState<{
    id: string;
    cwd?: string;
    startedAt: number;
  } | null>(null);
  const pttPressStartRef = useRef<number | null>(null);
  const pttSuppressNextClickRef = useRef(false);
  const drawerOpenRef = useRef(false);
  const [pendingSecretGuard, setPendingSecretGuard] = useState<{
    textFindings: SecretFinding[];
    attachmentFindings: Array<{ id: string; name: string; findings: SecretFinding[] }>;
  } | null>(null);
  const [mcpServers, setMcpServers] = useState<McpServerConfig[]>([]);
  const [skillsOverview, setSkillsOverview] = useState<SkillsOverview>({
    skillsDir: "",
    extraDirs: [],
    skills: [],
  });
  const [mascotsOverview, setMascotsOverview] = useState<MascotsOverview>({
    mascotsDir: "",
    activeId: "default",
    mascots: [],
  });
  const [pendingSkillDeletes, setPendingSkillDeletes] = useState<SkillDeleteRequest[]>([]);
  const [resolvingSkillDelete, setResolvingSkillDelete] = useState(false);
  const [pendingMcpDeletes, setPendingMcpDeletes] = useState<McpDeleteRequest[]>([]);
  const [resolvingMcpDelete, setResolvingMcpDelete] = useState(false);
  const [pendingMcpSaves, setPendingMcpSaves] = useState<McpSaveRequest[]>([]);
  const [resolvingMcpSave, setResolvingMcpSave] = useState(false);
  const [pendingMascotDeletes, setPendingMascotDeletes] = useState<MascotDeleteRequest[]>([]);
  const [resolvingMascotDelete, setResolvingMascotDelete] = useState(false);
  const [sttConfig, setSttConfig] = useState<SttConfig>({
    backend: "local_whisper",
    whisperBinary: "whisper-cli",
    model: "base",
    language: "auto",
    computeDevice: "cpu_ram",
    threads: 4,
  });
  const [sttHasApiKey, setSttHasApiKey] = useState(false);
  const [pttState, setPttState] = useState<"idle" | "recording" | "transcribing">("idle");
  const [activeTab, setActiveTab] = useState<DrawerTab>("chat");
  const settingsPanelRef = useRef<SettingsPanelHandle>(null);
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== "undefined" ? window.innerWidth : 1024,
  );
  const isCompactViewport = viewportWidth < 860;
  const userCollapsedSidebarRef = useRef(false);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth >= 860 : true,
  );
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    if (typeof window === "undefined") return SIDEBAR_DEFAULT_WIDTH;
    try {
      const raw = Number(window.localStorage.getItem("roomie.sidebarWidth"));
      if (Number.isFinite(raw) && raw >= SIDEBAR_MIN_WIDTH && raw <= SIDEBAR_MAX_WIDTH) {
        return Math.round(raw);
      }
    } catch {
      // Ignore storage access errors
    }
    return SIDEBAR_DEFAULT_WIDTH;
  });
  const [isResizingSidebar, setIsResizingSidebar] = useState(false);

  useEffect(() => {
    try {
      window.localStorage.setItem("roomie.sidebarWidth", String(Math.round(sidebarWidth)));
    } catch {
      // Ignore storage access errors
    }
  }, [sidebarWidth]);
  const [searchFocusTick, setSearchFocusTick] = useState(0);
  const [sidebarHistoryView, setSidebarHistoryView] = useState<"saved" | "temporary">("saved");
  const lastSavedTempJsonRef = useRef<string | null>(null);
  const [historyQuery, setHistoryQuery] = useState("");
  const [historySearchHits, setHistorySearchHits] = useState<
    Record<string, HistorySearchHit> | undefined
  >(undefined);
  const [visibleMsgCountByThread, setVisibleMsgCountByThread] = useState<
    Record<string, number>
  >({});
  const visibleMsgCountByThreadRef = useRef(visibleMsgCountByThread);
  visibleMsgCountByThreadRef.current = visibleMsgCountByThread;
  const scrollRafRef = useRef<number | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>(() => [
    createEmptySession("opencode", ""),
  ]);
  const [activeHistoryId, setActiveHistoryId] = useState<string>(() => history[0].id);

  const [composerText, setComposerText] = useState("");
  const [attachments, setAttachments] = useState<AttachedFileItem[]>([]);
  const [handoffState, setHandoffState] = useState<{
    plan: HandoffPlan;
    hasLiveSession: boolean;
  } | null>(null);
  const [pathSuggestions, setPathSuggestions] = useState<PathMatch[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [replyTarget, setReplyTarget] = useState<ReplyQuote | null>(null);
  const [autocompleteIndex, setAutocompleteIndex] = useState(0);
  const [autocompleteDismissed, setAutocompleteDismissed] = useState(false);
  const autocompleteListRef = useRef<HTMLDivElement | null>(null);
  const autocompleteScrollNeededRef = useRef(false);
  const [cwdCopied, setCwdCopied] = useState(false);
  const [isPickingCwd, setIsPickingCwd] = useState(false);
  const isPickingCwdRef = useRef(false);
  const cwdCopyTimerRef = useRef<number | null>(null);

  const [showScrollToBottom, setShowScrollToBottom] = useState(false);

  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const feedRef = useRef<HTMLDivElement | null>(null);
  const isPinnedToBottomRef = useRef(true);
  const lastFeedScrollTopRef = useRef(0);
  const scrollStateByThreadRef = useRef<
    Record<string, { scrollTop: number; pinnedToBottom: boolean }>
  >({});
  const pendingPrependAdjustRef = useRef<{
    prevScrollHeight: number;
    prevScrollTop: number;
  } | null>(null);
  const pendingJumpTargetRef = useRef<string | null>(null);
  const jumpHighlightTimerRef = useRef<number | null>(null);
  const drawerShellRef = useRef<HTMLDivElement | null>(null);
  const latestSettingsRef = useRef<DrawerSettings>(settings);
  const historyHydratedRef = useRef(false);
  const historyRef = useRef<HistoryItem[]>(history);
  const harnessesRef = useRef<HarnessDescriptor[]>(harnesses);
  const defaultCwdRef = useRef<string>("");
  const activeCwdRef = useRef<string>("");
  const activeIdRef = useRef<string>("");

  const flashNotice = useCallback((msg: string) => {
    setStatusNotice(msg);
    window.setTimeout(() => {
      setStatusNotice((curr) => (curr === msg ? null : curr));
    }, 3800);
  }, []);

  const orderedHarnesses = useMemo(
    () => sortHarnessesByOrder(harnesses, settings.harnessOrder),
    [harnesses, settings.harnessOrder],
  );

  const orchestratorDescriptor = useMemo(
    () =>
      buildOrchestratorDescriptor(
        orchestratorConfig,
        orderedHarnesses,
        t.orchestrator.name,
      ),
    [orchestratorConfig, orderedHarnesses, t.orchestrator.name],
  );

  const sidebarHarnesses = useMemo(() => {
    const enabled = orderedHarnesses.filter(
      (h) => !(settings.disabledHarnesses ?? []).includes(h.id),
    );
    return orchestratorConfig.enabled
      ? [...enabled, orchestratorDescriptor]
      : enabled;
  }, [
    orderedHarnesses,
    settings.disabledHarnesses,
    orchestratorConfig.enabled,
    orchestratorDescriptor,
  ]);

  const handleUpdateOrchestratorConfig = useCallback(
    async (next: OrchestratorConfig) => {
      const saved = tauriConnected
        ? await ipc.updateOrchestratorConfig(next)
        : next;
      orchestratorConfigRef.current = saved;
      setOrchestratorConfig(saved);
      const nextPair = formatOrchestratorPairLabel(saved);
      const tr = getTranslations(languageRef.current);
      setHistory((prev) =>
        prev.map((item) =>
          item.harnessId === ORCHESTRATOR_HARNESS_ID
            ? {
                ...item,
                modelId: nextPair,
                configOptions:
                  item.configOptions && item.configOptions.length > 0
                    ? item.configOptions
                    : buildOrchestratorModeOptions(
                        item.orchestratorMode ?? saved.defaultMode ?? "plan",
                        {
                          modeLabel: tr.orchestrator.modeLabel,
                          planLabel: tr.orchestrator.modePlan,
                          buildLabel: tr.orchestrator.modeBuild,
                        },
                      ),
              }
            : item,
        ),
      );
      flashNotice(tr.orchestrator.savedNotice);
    },
    [tauriConnected, flashNotice],
  );

  const activeThread =
    history.find((item) => item.id === activeHistoryId) ?? history[0];
  const activeHarness =
    activeThread.harnessId === ORCHESTRATOR_HARNESS_ID
      ? orchestratorDescriptor
      : harnesses.find((h) => h.id === activeThread.harnessId);

  const pendingApprovalsCount = history.reduce(
    (sum, s) =>
      sum +
      s.messages.filter((m) => m.permissionRequest && !m.permissionRequest.resolved)
        .length,
    0,
  );

  const slashQuery = composerText.startsWith("/") ? composerText.trim().toLowerCase() : "";
  const slashMatches =
    slashQuery.length > 0 && !composerText.includes(" ")
      ? (activeThread.availableCommands ?? []).filter((c) =>
          c.name.toLowerCase().startsWith(slashQuery),
        )
      : [];
  const snippetMatches =
    slashQuery.length > 0 && !composerText.includes(" ")
      ? snippets.filter(
          (s) =>
            s.trigger.toLowerCase().startsWith(slashQuery) ||
            s.title.toLowerCase().includes(slashQuery.slice(1)),
        )
      : [];
  const activeAutocompleteKind: "slash" | "path" | null =
    autocompleteDismissed
      ? null
      : slashMatches.length > 0 || snippetMatches.length > 0
        ? "slash"
        : pathSuggestions.length > 0
          ? "path"
          : null;
  const unreadChatsCount = useMemo(
    () =>
      history.filter(
        (s) => s.unread && s.id !== activeThread.id && s.messages.length > 0,
      ).length,
    [history, activeThread.id],
  );

  const startReplyToMessage = useCallback(
    (message: ChatMessage, quoteText?: string) => {
      const display = resolveMessageDisplay(message);
      const fallback = getAttachmentFallbackSummary(
        display.attachments,
        getTranslations(languageRef.current).app.attachmentsAriaLabel,
      );
      const source = (quoteText ?? (display.text || fallback)).trim();
      if (!source) return;
      const excerpt =
        source.length > 260 ? `${source.slice(0, 260).trimEnd()}…` : source;
      setReplyTarget({
        messageId: message.id,
        role: message.role,
        excerpt,
      });
      setActiveTab("chat");
      window.setTimeout(() => inputRef.current?.focus(), 20);
    },
    [],
  );

  const { contextMenu, closeContextMenu } = useContextMenu({
    drawerState,
    drawerStateRef,
    languageRef,
    historyRef,
    inputRef,
    feedRef,
    setActiveTab,
    setComposerText,
    startReplyToMessage,
  });

  const {
    resizeSide,
    isDrawerSettledOpen,
    isDrawerAnimating,
    isDrawerClosed,
    contentSuspended,
    hasSettledOpenOnce,
    requestComposerFocus,
    handleOpen,
    handleCollapse,
    handleTogglePin,
    handleCyclePermission,
    handleHandleMouseEnter,
    handleHandleMouseMove,
    handleHandleMouseLeave,
    handleDrawerMouseEnter,
    handleDrawerMouseLeave,
    handleResizeStart,
    handleResizeMove,
    handleResizeEnd,
  } = useDrawerLifecycle({
    tauriConnected,
    drawerState,
    setDrawerState,
    settings,
    setSettings,
    latestSettingsRef,
    drawerShellRef,
    inputRef,
    isCompactViewport,
    sidebarOpen,
    setSidebarOpen,
    pttState,
    isResizingSidebar,
    isDragging,
    isPickingCwdRef,
    hasHandoff: Boolean(handoffState),
    onBeforeCollapse: closeContextMenu,
  });

  const {
    isPreconnecting,
    queuedPromptsByThread,
    removeQueuedPrompt,
    clearQueuedPrompts,
    takeQueuedPromptForEdit,
    opencodeBootstrapCheck,
    setOpencodeBootstrapCheck,
    recentCompletedByThread,
    recentErrorByThread,
    activeEmotionByThread,
    completedTimerRef,
    reconnectAttemptsRef,
    acpSessionIdsRef,
    liveToThreadRef,
    preconnectAttemptedRef,
    handleNewChat,
    handleNewTemporaryChat,
    handleSaveTemporarySession,
    handleClearTemporarySessions,
    pruneMissingTempSessions,
    handleSelectSession,
    handleSelectHarness,
    handlePreconnectSession,
    handleCloseSession,
    handleRenameSession,
    handleTogglePinSession,
    handleForkSession,
    handleConfigOptionChange,
    handleResolvePermission,
    handleResolveUserQuestion,
    handleInitializeHarness,
    reconnectThread,
    syncOpencodeAfterProviderChange,
    handleCancelActivePrompt,
    handleApproveOrchestratorPlan,
    handleRejectOrchestratorPlan,
    submitPrompt,
  } = useAcpSessions({
    tauriConnected,
    historyHydratedRef,
    historyRef,
    harnessesRef,
    latestSettingsRef,
    orchestratorConfig,
    orchestratorConfigRef,
    onUpdateOrchestratorConfig: handleUpdateOrchestratorConfig,
    onOpenOrchestratorConfig: () => setOrchestratorModalOpen(true),
    languageRef,
    defaultCwdRef,
    settings,
    setSettings,
    setDrawerState,
    setHarnesses,
    history,
    setHistory,
    activeHistoryId,
    setActiveHistoryId,
    activeThread,
    activeHarness,
    orderedHarnesses,
    composerText,
    setComposerText,
    attachments,
    setAttachments,
    replyTarget,
    setReplyTarget,
    setPathSuggestions,
    isCompactViewport,
    setSidebarOpen,
    setActiveTab,
    inputRef,
    isPinnedToBottomRef,
    setShowScrollToBottom,
    scrollStateByThreadRef,
    setVisibleMsgCountByThread,
    setStatusNotice,
    flashNotice,
    drawerOpenRef,
  });

  const requestComposerFocusRef = useRef(requestComposerFocus);
  requestComposerFocusRef.current = requestComposerFocus;
  const drawerSurfaceValue = useMemo(
    () => ({ suspended: contentSuspended, paused: isDrawerAnimating }),
    [contentSuspended, isDrawerAnimating],
  );

  useEffect(() => {
    drawerOpenRef.current = isDrawerSettledOpen;
    if (isDrawerSettledOpen && activeThread.unread) {
      setHistory((prev) =>
        prev.map((h) => (h.id === activeThread.id && h.unread ? { ...h, unread: false } : h)),
      );
    }
  }, [isDrawerSettledOpen, activeThread.id, activeThread.unread]);

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.style.setProperty(
        "--font-mono",
        buildMonoFontStack(settings.monospaceFont),
      );
    }
  }, [settings.monospaceFont]);

  useEffect(() => {
    if (!waitingChatAuthHarness || !tauriConnected) return;
    let active = true;
    const poll = () => {
      if (!active) return;
      if (Date.now() - waitingChatAuthHarness.startedAt > 120_000) {
        setWaitingChatAuthHarness(null);
        return;
      }
      void ipc
        .initializeHarness(
          waitingChatAuthHarness.id,
          waitingChatAuthHarness.cwd || settings.defaultCwd || "",
        )
        .then((updatedDesc) => {
          if (!active) return;
          setHarnesses((prev) =>
            prev.map((h) => (h.id === updatedDesc.id ? updatedDesc : h)),
          );
          if (updatedDesc.state === "connected") {
            setWaitingChatAuthHarness(null);
          }
        })
        .catch(() => undefined);
    };
    const intervalId = window.setInterval(poll, 4000);
    const onFocus = () => poll();
    window.addEventListener("focus", onFocus);
    return () => {
      active = false;
      window.clearInterval(intervalId);
      window.removeEventListener("focus", onFocus);
    };
  }, [waitingChatAuthHarness, tauriConnected, settings.defaultCwd]);

  const activeLiveSessionId = acpSessionIdsRef.current[activeThread.id];

  useEffect(() => {
    setAutocompleteIndex(0);
    setAutocompleteDismissed(false);
    setPendingSecretGuard(null);
    if (autocompleteListRef.current) {
      autocompleteListRef.current.scrollTop = 0;
    }
  }, [composerText]);

  useEffect(() => {
    setPendingSecretGuard(null);
    setPendingImageGuard(false);
  }, [attachments]);

  const runSecretGuardAndSubmit = (overrideAttachments?: typeof attachments) => {
    const targetAttachments = overrideAttachments ?? attachments;
    const textFindings = scanSecretsLocal(composerText);
    const attachmentFindings: Array<{
      id: string;
      name: string;
      findings: SecretFinding[];
    }> = [];
    for (const file of targetAttachments) {
      if (file.kind === "file" && file.textContent) {
        const found = scanSecretsLocal(file.textContent);
        if (found.length > 0) {
          attachmentFindings.push({
            id: file.id,
            name: file.name,
            findings: found,
          });
        }
      }
    }

    if (textFindings.length > 0 || attachmentFindings.length > 0) {
      setPendingSecretGuard({ textFindings, attachmentFindings });
      return;
    }

    setPendingSecretGuard(null);
    submitPrompt(
      overrideAttachments ? { attachments: overrideAttachments } : undefined,
    );
  };

  const handleComposerSubmit = (e: FormEvent) => {
    e.preventDefault();

    const hasImages = attachments.some((a) => a.kind === "image");
    const selectedModelId =
      activeThread.configOptions?.find((o) => o.category === "model" || o.id === "model")
        ?.currentValue ?? activeThread.modelId;
    if (hasImages && !checkModelSupportsImages(activeHarness, selectedModelId, providers)) {
      setPendingImageGuard(true);
      return;
    }

    setPendingImageGuard(false);
    runSecretGuardAndSubmit();
  };

  const handleRedactAndSend = () => {
    if (!pendingSecretGuard) return;
    const redactedText =
      pendingSecretGuard.textFindings.length > 0
        ? redactSecrets(composerText, pendingSecretGuard.textFindings)
        : composerText;
    const mapById = new Map(
      pendingSecretGuard.attachmentFindings.map((a) => [a.id, a.findings]),
    );
    const redactedAttachments =
      mapById.size > 0
        ? attachments.map((file) => {
            const found = mapById.get(file.id);
            if (!found || !file.textContent) return file;
            return {
              ...file,
              textContent: redactSecrets(file.textContent, found),
            };
          })
        : attachments;
    setPendingSecretGuard(null);
    submitPrompt({ text: redactedText, attachments: redactedAttachments });
  };

  const handleCaptureRegion = async () => {
    if (!tauriConnected || isCapturingRegion) return;
    isPickingCwdRef.current = true;
    setIsCapturingRegion(true);
    try {
      const img = await ipc.captureRegion();
      const thumbnailDataUrl = await createImageThumbnailDataUrl(img.dataUrl);
      const id = `region-${Date.now()}`;
      setAttachments((prev) => [
        ...prev,
        {
          id,
          name: img.name,
          kind: "image",
          mimeType: img.mimeType,
          sizeBytes: img.sizeBytes,
          dataUrl: img.dataUrl,
          thumbnailDataUrl,
        },
      ]);
      flashNotice(t.app.captureRegionAttachedNotice);
      window.setTimeout(() => inputRef.current?.focus(), 40);
    } catch (err) {
      flashNotice(formatIpcError(err));
    } finally {
      isPickingCwdRef.current = false;
      setIsCapturingRegion(false);
    }
  };

  useEffect(() => {
    if (!activeAutocompleteKind || !autocompleteScrollNeededRef.current) return;
    autocompleteScrollNeededRef.current = false;
    const listEl = autocompleteListRef.current;
    const activeEl = listEl?.querySelector<HTMLElement>(
      ".autocomplete-item.is-active",
    );
    if (!listEl || !activeEl) return;
    const listRect = listEl.getBoundingClientRect();
    const itemRect = activeEl.getBoundingClientRect();
    if (itemRect.top < listRect.top) {
      listEl.scrollTop -= listRect.top - itemRect.top + 4;
    } else if (itemRect.bottom > listRect.bottom) {
      listEl.scrollTop += itemRect.bottom - listRect.bottom + 4;
    }
  }, [autocompleteIndex, activeAutocompleteKind]);

  useEffect(() => {
    return () => {
      if (cwdCopyTimerRef.current !== null) {
        window.clearTimeout(cwdCopyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    latestSettingsRef.current = settings;
    if (settings.defaultCwd) {
      defaultCwdRef.current = settings.defaultCwd;
    }
  }, [settings]);

  useEffect(() => {
    activeCwdRef.current = activeThread.cwd || settings.defaultCwd || "";
    activeIdRef.current = activeThread.id;
  }, [activeThread.id, activeThread.cwd, settings.defaultCwd]);

  useEffect(() => {
    const cwd = activeThread.cwd || settings.defaultCwd || "";
    if (!tauriConnected || !cwd) {
      setGitStatus(null);
      return;
    }
    let cancelled = false;
    void ipc
      .getGitStatus(cwd)
      .then((status) => {
        if (!cancelled) setGitStatus(status);
      })
      .catch(() => {
        if (!cancelled) setGitStatus(null);
      });
    return () => {
      cancelled = true;
    };
  }, [tauriConnected, activeThread.cwd, settings.defaultCwd, activeThread.isRunning]);

  useEffect(() => {
    historyRef.current = history;
  }, [history]);

  useEffect(() => {
    harnessesRef.current = harnesses;
  }, [harnesses]);

  useEffect(() => {
    applyTheme(settings.theme);
    if (settings.theme !== "system" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const handleChange = () => applyTheme("system");
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", handleChange);
      return () => mq.removeEventListener("change", handleChange);
    }
    return undefined;
  }, [settings.theme]);

  useEffect(() => {
    languageRef.current = language;
    document.documentElement.lang = language;
  }, [language]);

  useEffect(() => {
    if (!tauriConnected || !historyHydratedRef.current) return;
    const isAnyStreaming = history.some((h) => h.isRunning);
    const delayMs = isAnyStreaming ? 5000 : 350;
    const timer = window.setTimeout(() => {
      void ipc
        .saveHistory(sanitizeHistoryForPersistence(history))
        .catch(() => undefined);
      const tempSnapshot = sanitizeTempHistoryForPersistence(history);
      const tempJson = JSON.stringify(tempSnapshot);
      if (tempJson !== lastSavedTempJsonRef.current) {
        lastSavedTempJsonRef.current = tempJson;
        void ipc.saveTempHistory(tempSnapshot).catch(() => undefined);
      }
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [history, tauriConnected]);

  useEffect(() => {
    if (!tauriConnected || !historyHydratedRef.current) return;
    if (isDrawerSettledOpen || sidebarHistoryView === "temporary") {
      void pruneMissingTempSessions();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tauriConnected, isDrawerSettledOpen, sidebarHistoryView]);

  useEffect(() => {
    if (!tauriConnected) {
      document.body.classList.add("preview-stage");
      return () => {
        document.body.classList.remove("preview-stage");
      };
    }

    let mounted = true;
    let unlistenDrawer: (() => void) | undefined;
    let unlistenSkillDelete: (() => void) | undefined;
    let unlistenUserQuestion: (() => void) | undefined;
    let unlistenSkillsUpdated: (() => void) | undefined;
    let unlistenMcpUpdated: (() => void) | undefined;
    let unlistenMcpDelete: (() => void) | undefined;
    let unlistenMcpSave: (() => void) | undefined;
    let unlistenMascotsUpdated: (() => void) | undefined;
    let unlistenMascotDelete: (() => void) | undefined;
    let unlistenFocusComposer: (() => void) | undefined;
    let unlistenOpenSettings: (() => void) | undefined;
    let unlistenOpenSession: (() => void) | undefined;
    let unlistenPermissionRules: (() => void) | undefined;
    let unlistenSettingsUpdated: (() => void) | undefined;

    Promise.all([
      ipc.getDrawerState(),
      ipc.getSettings(),
      ipc.getRuntimeInfo(),
      ipc.listHarnesses(),
      ipc.listCustomAdapters().catch(() => []),
      ipc.listFavorites().catch(() => []),
      ipc.listSnippets().catch(() => []),
      ipc.listPermissionRules().catch(() => []),
      ipc.listProviders().catch(() => []),
      ipc.getOpencodeFallbackStatus().catch(() => ({
        active: false,
        configPath: "",
        managedProviderIds: [],
      })),
      ipc.listRecentCwds().catch(() => []),
      ipc.listMcpServers().catch(() => []),
      ipc.listSkills().catch(() => ({
        skillsDir: "",
        extraDirs: [],
        skills: [],
      })),
      ipc.listMascots().catch(() => ({
        mascotsDir: "",
        activeId: "default",
        mascots: [],
      })),
      ipc.loadHistory().catch(() => []),
      ipc.loadTempHistory().catch(() => []),
      ipc.getSttConfig().catch(() => null),
      ipc.hasSttApiKey().catch(() => false),
      ipc.getOrchestratorConfig().catch(() => DEFAULT_ORCHESTRATOR_CONFIG),
    ])
      .then(
        ([
          state,
          loadedSettings,
          runtimeInfo,
          loadedHarnesses,
          loadedCustomAdapters,
          loadedFavorites,
          loadedSnippets,
          loadedPermissionRules,
          loadedProviders,
          loadedFallbackStatus,
          loadedRecentCwds,
          loadedMcpServers,
          loadedSkills,
          loadedMascots,
          loadedHistory,
          loadedTempHistory,
          loadedSttConfig,
          loadedSttHasKey,
          loadedOrchestratorConfig,
        ]) => {
          if (!mounted) return;
          if (loadedOrchestratorConfig) {
            orchestratorConfigRef.current = loadedOrchestratorConfig;
            setOrchestratorConfig(loadedOrchestratorConfig);
          }
          if (loadedSttConfig) {
            setSttConfig(loadedSttConfig);
          }
          setSttHasApiKey(Boolean(loadedSttHasKey));
          const clampedSettings: DrawerSettings = {
            ...loadedSettings,
            lastModels: loadedSettings.lastModels ?? {},
            lastConfigOptions: loadedSettings.lastConfigOptions ?? {},
            widthPercent: clampWidthPercent(loadedSettings.widthPercent),
          };
          setDrawerState(state);
          setSettings(clampedSettings);
          latestSettingsRef.current = clampedSettings;
          setOpencodeDbPath(runtimeInfo.opencodeDbPath);
          setHarnesses(loadedHarnesses);
          setCustomAdapters(loadedCustomAdapters);
          setFavorites(loadedFavorites);
          setSnippets(loadedSnippets);
          setPermissionRules(loadedPermissionRules);
          setProviders(loadedProviders);
          setOpencodeFallbackStatus(loadedFallbackStatus);
          setRecentCwds(loadedRecentCwds);
          setMcpServers(loadedMcpServers);
          setSkillsOverview(loadedSkills);
          setMascotsOverview(loadedMascots);

          const defaultCwd = loadedSettings.defaultCwd || runtimeInfo.defaultCwd;
          defaultCwdRef.current = defaultCwd;
          if (defaultCwd) {
            void ipc
              .recordRecentCwd(defaultCwd)
              .then((rows) => {
                if (mounted && rows.length > 0) setRecentCwds(rows);
              })
              .catch(() => undefined);
          }
          const disabledSet = new Set(loadedSettings.disabledHarnesses ?? []);
          const orderedLoadedHarnesses = sortHarnessesByOrder(
            loadedHarnesses,
            loadedSettings.harnessOrder,
          );
          const preferred =
            orderedLoadedHarnesses.find(
              (h) => h.available && !disabledSet.has(h.id),
            ) ??
            orderedLoadedHarnesses.find((h) => !disabledSet.has(h.id)) ??
            orderedLoadedHarnesses[0];

          // Collega automaticamente in background tutti gli harness abilitati e disponibili.
          for (const h of loadedHarnesses) {
            if (h.available && !disabledSet.has(h.id) && h.state === "stopped") {
              void ipc
                .initializeHarness(h.id, defaultCwd)
                .then((updatedDesc) => {
                  if (!mounted) return;
                  reconnectAttemptsRef.current[updatedDesc.id] = 0;
                  setHarnesses((prev) =>
                    prev.map((curr) =>
                      curr.id === updatedDesc.id ? updatedDesc : curr,
                    ),
                  );
                })
                .catch(() => {
                  // Non blocca gli altri harness o la UI se un singolo adapter fallisce.
                });
            }
          }

          const validLoadedHistory = Array.isArray(loadedHistory)
            ? loadedHistory.filter(
                (item): item is HistoryItem =>
                  Boolean(item) &&
                  typeof item.id === "string" &&
                  Array.isArray(item.messages) &&
                  item.messages.length > 0,
              )
            : [];
          const validLoadedTempHistory = Array.isArray(loadedTempHistory)
            ? loadedTempHistory.filter(
                (item): item is HistoryItem =>
                  Boolean(item) &&
                  typeof item.id === "string" &&
                  Boolean(item.temporary) &&
                  Array.isArray(item.messages) &&
                  item.messages.length > 0,
              )
            : [];
          const restoredTemp = sanitizeTempHistoryForPersistence(validLoadedTempHistory);
          lastSavedTempJsonRef.current = JSON.stringify(restoredTemp);

          if (validLoadedHistory.length > 0) {
            const restored = sanitizeHistoryForPersistence(validLoadedHistory);
            const restoredIds = new Set(restored.map((item) => item.id));
            const uniqueTemp = restoredTemp.filter((item) => !restoredIds.has(item.id));
            setHistory([...restored, ...uniqueTemp]);
            setActiveHistoryId(restored[0].id);
          } else {
            setHistory((prev) => {
              const initial = prev.map((item, idx) =>
                idx === 0 && item.messages.length === 0
                  ? (() => {
                      const nextHarnessId = preferred ? preferred.id : item.harnessId;
                      return {
                        ...item,
                        cwd: item.cwd || defaultCwd,
                        harnessId: nextHarnessId,
                        modelId:
                          clampedSettings.lastModels?.[nextHarnessId] ??
                          item.modelId,
                        meta: formatMessage(
                          getTranslations(languageRef.current).app.newSessionMeta,
                          { harness: nextHarnessId },
                        ),
                      };
                    })()
                  : item,
              );
              return restoredTemp.length > 0 ? [...initial, ...restoredTemp] : initial;
            });
          }
          historyHydratedRef.current = true;
        },
      )
      .catch((err) => {
        if (mounted) {
          setStatusNotice(formatIpcError(err));
        }
      });

    ipc
      .onDrawerStateChanged((nextState) => {
        if (mounted) {
          setDrawerState((prev) => mergeBackendDrawerState(prev, nextState));
        }
      })
      .then((fn) => {
        if (!mounted) {
          fn();
        } else {
          unlistenDrawer = fn;
        }
      })
      .catch(() => undefined);

    ipc
      .onSkillDeleteRequest((request) => {
        if (!mounted) return;
        setPendingSkillDeletes((prev) =>
          prev.some((r) => r.requestId === request.requestId)
            ? prev
            : [...prev, request],
        );
      })
      .then((fn) => {
        if (!mounted) {
          fn();
        } else {
          unlistenSkillDelete = fn;
        }
      })
      .catch(() => undefined);

    ipc
      .onUserQuestionRequest((request) => {
        if (!mounted) return;
        setHistory((prev) => {
          const targetChatId =
            (request.chatId && prev.some((item) => item.id === request.chatId)
              ? request.chatId
              : prev.find((item) => item.isRunning)?.id) ??
            activeIdRef.current ??
            prev[0]?.id;
          if (!targetChatId) return prev;
          return prev.map((item) => {
            if (item.id !== targetChatId) return item;
            const streamIdx = [...item.messages]
              .reverse()
              .findIndex((m) => m.role === "assistant" && m.streaming);
            const resolvedStreamIdx =
              streamIdx === -1 ? -1 : item.messages.length - 1 - streamIdx;
            if (resolvedStreamIdx !== -1) {
              const messages = item.messages.map((m, idx) =>
                idx === resolvedStreamIdx
                  ? {
                      ...m,
                      loadingLabel: undefined,
                      questionRequest: request,
                    }
                  : m,
              );
              return { ...item, messages };
            }
            return {
              ...item,
              messages: [
                ...item.messages,
                {
                  id: `question-msg-${Date.now()}`,
                  role: "assistant",
                  content: "",
                  timestamp: `${item.modelId || item.harnessId} · ${nowTime(languageRef.current)}`,
                  questionRequest: request,
                },
              ],
            };
          });
        });
      })
      .then((fn) => {
        if (!mounted) {
          fn();
        } else {
          unlistenUserQuestion = fn;
        }
      })
      .catch(() => undefined);

    ipc
      .onSkillsUpdated((overview) => {
        if (mounted) {
          setSkillsOverview(overview);
        }
      })
      .then((fn) => {
        if (!mounted) {
          fn();
        } else {
          unlistenSkillsUpdated = fn;
        }
      })
      .catch(() => undefined);

    ipc
      .onMcpServersUpdated((servers) => {
        if (mounted) {
          setMcpServers(servers);
        }
      })
      .then((fn) => {
        if (!mounted) {
          fn();
        } else {
          unlistenMcpUpdated = fn;
        }
      })
      .catch(() => undefined);

    ipc
      .onMcpDeleteRequest((request) => {
        if (!mounted) return;
        setPendingMcpDeletes((prev) =>
          prev.some((r) => r.requestId === request.requestId)
            ? prev
            : [...prev, request],
        );
      })
      .then((fn) => {
        if (!mounted) {
          fn();
        } else {
          unlistenMcpDelete = fn;
        }
      })
      .catch(() => undefined);

    ipc
      .onMcpSaveRequest((request) => {
        if (!mounted) return;
        setPendingMcpSaves((prev) =>
          prev.some((r) => r.requestId === request.requestId)
            ? prev
            : [...prev, request],
        );
      })
      .then((fn) => {
        if (!mounted) {
          fn();
        } else {
          unlistenMcpSave = fn;
        }
      })
      .catch(() => undefined);

    ipc
      .onMascotsUpdated((overview) => {
        if (mounted) {
          setMascotsOverview(overview);
        }
      })
      .then((fn) => {
        if (!mounted) {
          fn();
        } else {
          unlistenMascotsUpdated = fn;
        }
      })
      .catch(() => undefined);

    ipc
      .onMascotDeleteRequest((request) => {
        if (!mounted) return;
        setPendingMascotDeletes((prev) =>
          prev.some((r) => r.requestId === request.requestId)
            ? prev
            : [...prev, request],
        );
      })
      .then((fn) => {
        if (!mounted) {
          fn();
        } else {
          unlistenMascotDelete = fn;
        }
      })
      .catch(() => undefined);

    ipc
      .onFocusComposer(() => {
        if (!mounted) return;
        setActiveTab("chat");
        requestComposerFocusRef.current();
      })
      .then((fn) => {
        if (!mounted) {
          fn();
        } else {
          unlistenFocusComposer = fn;
        }
      })
      .catch(() => undefined);

    ipc
      .onOpenSettings(() => {
        if (!mounted) return;
        setActiveTab("settings");
      })
      .then((fn) => {
        if (!mounted) {
          fn();
        } else {
          unlistenOpenSettings = fn;
        }
      })
      .catch(() => undefined);

    ipc
      .onOpenSession((targetId) => {
        if (!mounted || !targetId) return;
        const mapped = liveToThreadRef.current[targetId];
        const found = historyRef.current.find(
          (item) =>
            item.id === targetId ||
            item.id === mapped ||
            Object.values(item.acpSessionIds ?? {}).includes(targetId),
        );
        if (found) {
          setActiveHistoryId(found.id);
          setSidebarHistoryView(found.temporary ? "temporary" : "saved");
          setHistory((prev) =>
            prev.map((s) => (s.id === found.id ? { ...s, unread: false } : s)),
          );
        }
        setActiveTab("chat");
        window.setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 40);
      })
      .then((fn) => {
        if (!mounted) {
          fn();
        } else {
          unlistenOpenSession = fn;
        }
      })
      .catch(() => undefined);

    ipc
      .onPermissionRulesUpdated((rules) => {
        if (mounted) {
          setPermissionRules(rules);
        }
      })
      .then((fn) => {
        if (!mounted) {
          fn();
        } else {
          unlistenPermissionRules = fn;
        }
      })
      .catch(() => undefined);

    ipc
      .onSettingsUpdated((next) => {
        if (!mounted) return;
        const clamped: DrawerSettings = {
          ...next,
          lastModels: next.lastModels ?? {},
          lastConfigOptions: next.lastConfigOptions ?? {},
          widthPercent: clampWidthPercent(next.widthPercent),
        };
        latestSettingsRef.current = clamped;
        setSettings(clamped);
      })
      .then((fn) => {
        if (!mounted) {
          fn();
        } else {
          unlistenSettingsUpdated = fn;
        }
      })
      .catch(() => undefined);

    return () => {
      mounted = false;
      unlistenDrawer?.();
      unlistenSkillDelete?.();
      unlistenUserQuestion?.();
      unlistenSkillsUpdated?.();
      unlistenMcpUpdated?.();
      unlistenMcpDelete?.();
      unlistenMcpSave?.();
      unlistenMascotsUpdated?.();
      unlistenMascotDelete?.();
      unlistenFocusComposer?.();
      unlistenOpenSettings?.();
      unlistenOpenSession?.();
      unlistenPermissionRules?.();
      unlistenSettingsUpdated?.();
    };
  }, [tauriConnected]);

  useEffect(() => {
    const anyRunning = history.some((s) => s.isRunning);
    if (anyRunning && completedTimerRef.current !== null) {
      window.clearTimeout(completedTimerRef.current);
      completedTimerRef.current = null;
    }
    setDrawerState((prev) => {
      const nextStatus =
        pendingApprovalsCount > 0
          ? "awaiting_approval"
          : anyRunning
            ? "running"
            : prev.status === "awaiting_approval" || prev.status === "running"
              ? "idle"
              : prev.status;
      if (prev.pendingApprovals === pendingApprovalsCount && prev.status === nextStatus) {
        return prev;
      }
      return {
        ...prev,
        pendingApprovals: pendingApprovalsCount,
        status: nextStatus,
      };
    });
  }, [pendingApprovalsCount, history]);

  const SCROLL_BOTTOM_THRESHOLD_PX = 48;
  const INITIAL_VISIBLE_MESSAGES = 20;
  const VISIBLE_MESSAGES_STEP = 25;
  const AUTO_EXPAND_TOP_THRESHOLD_PX = 96;

  const visibleCount =
    visibleMsgCountByThread[activeThread.id] ?? INITIAL_VISIBLE_MESSAGES;
  const hiddenMessagesCount = Math.max(
    0,
    activeThread.messages.length - visibleCount,
  );
  const visibleMessages = useMemo(
    () =>
      hiddenMessagesCount > 0
        ? activeThread.messages.slice(hiddenMessagesCount)
        : activeThread.messages,
    [activeThread.messages, hiddenMessagesCount],
  );

  const highlightMessageElement = useCallback((messageId: string): boolean => {
    const escaped =
      typeof CSS !== "undefined" && typeof CSS.escape === "function"
        ? CSS.escape(messageId)
        : messageId.replace(/["\\]/g, "\\$&");
    const target = document.querySelector<HTMLElement>(
      `[data-message-id="${escaped}"]`,
    );
    if (!target) return false;
    target.scrollIntoView({ behavior: "smooth", block: "center" });
    target.classList.add("is-highlighted");
    if (jumpHighlightTimerRef.current !== null) {
      window.clearTimeout(jumpHighlightTimerRef.current);
    }
    jumpHighlightTimerRef.current = window.setTimeout(() => {
      target.classList.remove("is-highlighted");
      jumpHighlightTimerRef.current = null;
    }, 1400);
    return true;
  }, []);

  useEffect(() => {
    return () => {
      if (jumpHighlightTimerRef.current !== null) {
        window.clearTimeout(jumpHighlightTimerRef.current);
      }
    };
  }, []);

  const expandOlderMessages = useCallback(() => {
    const el = feedRef.current;
    if (!el || hiddenMessagesCount <= 0) return;
    if (pendingPrependAdjustRef.current) return;
    pendingPrependAdjustRef.current = {
      prevScrollHeight: el.scrollHeight,
      prevScrollTop: el.scrollTop,
    };
    setVisibleMsgCountByThread((prev) => ({
      ...prev,
      [activeThread.id]:
        (prev[activeThread.id] ?? INITIAL_VISIBLE_MESSAGES) +
        VISIBLE_MESSAGES_STEP,
    }));
  }, [activeThread.id, hiddenMessagesCount]);

  useLayoutEffect(() => {
    const pending = pendingPrependAdjustRef.current;
    const el = feedRef.current;
    if (!pending || !el) return;
    const delta = el.scrollHeight - pending.prevScrollHeight;
    if (delta > 0) {
      el.scrollTop = pending.prevScrollTop + delta;
      lastFeedScrollTopRef.current = el.scrollTop;
      scrollStateByThreadRef.current[activeThread.id] = {
        scrollTop: el.scrollTop,
        pinnedToBottom: isPinnedToBottomRef.current,
      };
    }
    pendingPrependAdjustRef.current = null;
  }, [activeThread.id, visibleMessages.length]);

  const handleJumpToMessage = useCallback(
    (messageId: string) => {
      const threadId = activeIdRef.current;
      const thread = historyRef.current.find((h) => h.id === threadId);
      if (!thread) return;
      const idx = thread.messages.findIndex((m) => m.id === messageId);
      if (idx < 0) return;
      const currentVisible =
        visibleMsgCountByThreadRef.current[threadId] ?? INITIAL_VISIBLE_MESSAGES;
      const currentHidden = Math.max(0, thread.messages.length - currentVisible);
      if (idx < currentHidden) {
        const needed = thread.messages.length - idx + 5;
        pendingJumpTargetRef.current = messageId;
        setVisibleMsgCountByThread((prev) => ({
          ...prev,
          [threadId]: Math.max(prev[threadId] ?? INITIAL_VISIBLE_MESSAGES, needed),
        }));
        return;
      }
      highlightMessageElement(messageId);
    },
    [highlightMessageElement],
  );

  useEffect(() => {
    const targetId = pendingJumpTargetRef.current;
    if (!targetId) return;
    if (highlightMessageElement(targetId)) {
      pendingJumpTargetRef.current = null;
    }
  }, [visibleMessages.length, highlightMessageElement]);

  useEffect(() => {
    let prevCompact = window.innerWidth < 860;
    const onResize = () => {
      const nextWidth = window.innerWidth;
      setViewportWidth(nextWidth);
      const nextCompact = nextWidth < 860;
      if (nextCompact !== prevCompact) {
        prevCompact = nextCompact;
        if (nextCompact) {
          setSidebarOpen(false);
        } else if (!userCollapsedSidebarRef.current) {
          setSidebarOpen(true);
        }
      }
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    const trimmed = historyQuery.trim();
    if (!sidebarOpen || !tauriConnected || trimmed.length < 2) {
      setHistorySearchHits(undefined);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      ipc
        .searchHistory(trimmed)
        .then((hits) => {
          if (cancelled) return;
          const bySession: Record<string, HistorySearchHit> = {};
          for (const hit of hits) {
            if (!bySession[hit.sessionId]) {
              bySession[hit.sessionId] = hit;
            }
          }
          setHistorySearchHits(bySession);
        })
        .catch(() => {
          if (!cancelled) {
            setHistorySearchHits(undefined);
          }
        });
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [sidebarOpen, historyQuery, tauriConnected]);

  const isFeedNearBottom = (el: HTMLDivElement): boolean =>
    el.scrollHeight - el.scrollTop - el.clientHeight <= SCROLL_BOTTOM_THRESHOLD_PX;

  const handleFeedScroll = () => {
    if (contentSuspended) return;
    const el = feedRef.current;
    if (!el) return;
    const currentTop = el.scrollTop;
    const scrolledUp = currentTop < lastFeedScrollTopRef.current;
    lastFeedScrollTopRef.current = currentTop;

    const nearBottom = isFeedNearBottom(el);
    if (nearBottom) {
      isPinnedToBottomRef.current = true;
      setShowScrollToBottom(false);
    } else if (scrolledUp || !isPinnedToBottomRef.current) {
      isPinnedToBottomRef.current = false;
      setShowScrollToBottom(true);
    }

    scrollStateByThreadRef.current[activeThread.id] = {
      scrollTop: currentTop,
      pinnedToBottom: isPinnedToBottomRef.current,
    };

    if (
      scrolledUp &&
      currentTop <= AUTO_EXPAND_TOP_THRESHOLD_PX &&
      hiddenMessagesCount > 0
    ) {
      expandOlderMessages();
    }
  };

  const scrollFeedToBottom = (behavior: ScrollBehavior = "smooth") => {
    const el = feedRef.current;
    if (!el) return;
    isPinnedToBottomRef.current = true;
    setShowScrollToBottom(false);
    el.scrollTo({ top: el.scrollHeight, behavior });
    lastFeedScrollTopRef.current = el.scrollTop;
    scrollStateByThreadRef.current[activeThread.id] = {
      scrollTop: el.scrollTop,
      pinnedToBottom: true,
    };
  };

  useEffect(() => {
    pendingPrependAdjustRef.current = null;
    pendingJumpTargetRef.current = null;
    const saved = scrollStateByThreadRef.current[activeThread.id];
    const el = feedRef.current;
    if (!saved || saved.pinnedToBottom) {
      isPinnedToBottomRef.current = true;
      setShowScrollToBottom(false);
      if (el) {
        el.scrollTop = el.scrollHeight;
        lastFeedScrollTopRef.current = el.scrollTop;
      }
    } else {
      isPinnedToBottomRef.current = false;
      if (el) {
        el.scrollTop = saved.scrollTop;
        lastFeedScrollTopRef.current = el.scrollTop;
        setShowScrollToBottom(!isFeedNearBottom(el));
      } else {
        setShowScrollToBottom(true);
      }
    }
  }, [activeThread.id]);

  useLayoutEffect(() => {
    if (contentSuspended || activeTab !== "chat") return;
    const el = feedRef.current;
    if (!el) return;
    const saved = scrollStateByThreadRef.current[activeThread.id];
    if (!saved || saved.pinnedToBottom) {
      el.scrollTop = el.scrollHeight;
      lastFeedScrollTopRef.current = el.scrollTop;
      isPinnedToBottomRef.current = true;
      setShowScrollToBottom(false);
    } else {
      el.scrollTop = saved.scrollTop;
      lastFeedScrollTopRef.current = el.scrollTop;
      isPinnedToBottomRef.current = false;
      setShowScrollToBottom(!isFeedNearBottom(el));
    }
  }, [contentSuspended, activeTab, activeThread.id]);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) {
        window.cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
    };
  }, []);

  const lastMessage = activeThread.messages[activeThread.messages.length - 1];
  useEffect(() => {
    if (contentSuspended) return;
    if (pendingPrependAdjustRef.current) return;
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = window.requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const el = feedRef.current;
      if (!el) return;
      if (isPinnedToBottomRef.current) {
        el.scrollTop = el.scrollHeight;
        lastFeedScrollTopRef.current = el.scrollTop;
        scrollStateByThreadRef.current[activeIdRef.current] = {
          scrollTop: el.scrollTop,
          pinnedToBottom: true,
        };
      } else {
        const nearBottom = isFeedNearBottom(el);
        if (!nearBottom) {
          setShowScrollToBottom(true);
        }
      }
    });
  }, [
    contentSuspended,
    activeThread.id,
    activeThread.messages.length,
    lastMessage?.content,
    lastMessage?.thought,
    lastMessage?.toolCalls?.length,
  ]);

  useEffect(() => {
    if (!tauriConnected) return;
    const match = composerText.match(/(?:^|\s)@([^\s]*)$/);
    const effectiveCwd = activeThread.cwd || settings.defaultCwd;
    if (!match || !effectiveCwd) {
      setPathSuggestions([]);
      return;
    }
    let cancelled = false;
    const query = match[1];
    const timer = window.setTimeout(() => {
      void ipc
        .searchPaths(effectiveCwd, query)
        .then((res) => {
          if (!cancelled) setPathSuggestions(res.slice(0, 6));
        })
        .catch(() => {
          if (!cancelled) setPathSuggestions([]);
        });
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [composerText, activeThread.cwd, settings.defaultCwd, tauriConnected]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!drawerState.isOpen) return;
      if (document.querySelector('[data-roomie-modal-open="true"]')) return;

      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.altKey && e.shiftKey && e.key.toLowerCase() === "p") {
        e.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
        return;
      }
      if (mod && !e.altKey && e.shiftKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        const runNewTemp = () => {
          setSidebarHistoryView("temporary");
          void handleNewTemporaryChat();
        };
        if (activeTab === "settings" && settingsPanelRef.current) {
          settingsPanelRef.current.requestLeave(runNewTemp);
        } else {
          runNewTemp();
        }
        return;
      }
      if (mod && !e.altKey && !e.shiftKey) {
        const lower = e.key.toLowerCase();
        if (lower === "k") {
          e.preventDefault();
          const openSearch = () => {
            setActiveTab("chat");
            if (isCompactViewport && sidebarOpen && document.activeElement?.classList.contains("sidebar-search")) {
              setSidebarOpen(false);
              return;
            }
            if (!sidebarOpen) {
              userCollapsedSidebarRef.current = false;
              setSidebarOpen(true);
            }
            setSearchFocusTick((n) => n + 1);
          };
          if (activeTab === "settings" && settingsPanelRef.current) {
            settingsPanelRef.current.requestLeave(openSearch);
          } else {
            openSearch();
          }
          return;
        }
        if (lower === "b") {
          e.preventDefault();
          setSidebarOpen((prev) => {
            const next = !prev;
            if (!isCompactViewport) {
              userCollapsedSidebarRef.current = !next;
            }
            return next;
          });
          return;
        }
        if (lower === "n") {
          e.preventDefault();
          const runNew = () => {
            setSidebarHistoryView("saved");
            handleNewChat();
          };
          if (activeTab === "settings" && settingsPanelRef.current) {
            settingsPanelRef.current.requestLeave(runNew);
          } else {
            runNew();
          }
          return;
        }
        if (e.key === ",") {
          e.preventDefault();
          if (activeTab === "settings") {
            if (settingsPanelRef.current) {
              settingsPanelRef.current.requestLeave(() => setActiveTab("chat"));
            } else {
              setActiveTab("chat");
            }
          } else {
            if (isCompactViewport) {
              setSidebarOpen(false);
            }
            setActiveTab("settings");
          }
          return;
        }
      }

      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (contextMenu) return;
      if (document.querySelector('[data-roomie-select-open="true"]')) return;
      if (handoffState) {
        setHandoffState(null);
        return;
      }
      if (isCompactViewport && sidebarOpen) {
        setSidebarOpen(false);
        return;
      }
      if (pttState === "recording") {
        void handleCancelPtt();
        return;
      }
      if (pendingImageGuard) {
        setPendingImageGuard(false);
        inputRef.current?.focus();
        return;
      }
      if (pendingSecretGuard) {
        setPendingSecretGuard(null);
        inputRef.current?.focus();
        return;
      }
      if (replyTarget) {
        setReplyTarget(null);
        return;
      }
      if (!drawerState.isPinned) {
        void handleCollapse();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    drawerState.isOpen,
    drawerState.isPinned,
    activeTab,
    contextMenu,
    handoffState,
    sidebarOpen,
    isCompactViewport,
    pttState,
    replyTarget,
    pendingImageGuard,
    pendingSecretGuard,
    activeThread.id,
    activeThread.harnessId,
    activeThread.cwd,
    settings.defaultCwd,
  ]);

  const pttAltHoldStartRef = useRef<number | null>(null);
  const pttStateRef = useRef(pttState);
  pttStateRef.current = pttState;
  const pttHandlersRef = useRef<{
    start: () => Promise<void>;
    stop: () => Promise<void>;
  }>({
    start: async () => undefined,
    stop: async () => undefined,
  });

  useEffect(() => {
    if (!drawerState.isOpen || sttConfig.backend === "disabled") return;
    const isAltMKey = (e: KeyboardEvent) =>
      e.code === "KeyM" || e.key.toLowerCase() === "m";
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (!isAltMKey(e) || e.repeat) return;
      if (document.querySelector('[data-roomie-modal-open="true"]')) return;
      e.preventDefault();
      if (pttStateRef.current === "recording") {
        pttAltHoldStartRef.current = null;
        void pttHandlersRef.current.stop();
      } else if (pttStateRef.current === "idle") {
        pttAltHoldStartRef.current = Date.now();
        void pttHandlersRef.current.start();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (!isAltMKey(e) || pttAltHoldStartRef.current === null) return;
      const heldMs = Date.now() - pttAltHoldStartRef.current;
      pttAltHoldStartRef.current = null;
      if (heldMs >= 300 && pttStateRef.current === "recording") {
        void pttHandlersRef.current.stop();
      }
    };
    const onWindowBlur = () => {
      if (pttAltHoldStartRef.current !== null) {
        pttAltHoldStartRef.current = null;
        if (pttStateRef.current === "recording") {
          void pttHandlersRef.current.stop();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onWindowBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onWindowBlur);
    };
  }, [drawerState.isOpen, sttConfig.backend]);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    const maxHeight = 160;
    const nextHeight = Math.min(el.scrollHeight, maxHeight);
    el.style.height = `${nextHeight}px`;
    el.style.overflowY = el.scrollHeight > maxHeight ? "auto" : "hidden";
  }, [composerText, activeTab]);

  const handleSettingsUpdate = async (patch: Partial<DrawerSettings>) => {
    const base = latestSettingsRef.current;
    const merged: DrawerSettings = {
      ...base,
      ...patch,
      widthPercent: clampWidthPercent(patch.widthPercent ?? base.widthPercent),
    };
    setSettings(merged);
    latestSettingsRef.current = merged;
    if (!tauriConnected) return;
    try {
      if (patch.permissionProfile) {
        const next = await ipc.setPermissionProfile(patch.permissionProfile);
        setDrawerState((prev) => ({
          ...mergeBackendDrawerState(prev, next),
          permissionProfile: patch.permissionProfile ?? prev.permissionProfile,
        }));
      }
      await ipc.updateSettings(merged);
    } catch (err) {
      setSettings(base);
      latestSettingsRef.current = base;
      setStatusNotice(formatIpcError(err));
      throw err;
    }
  };

  const handleUpdateSttConfig = async (next: SttConfig) => {
    const saved = tauriConnected ? await ipc.updateSttConfig(next) : next;
    setSttConfig(saved);
  };

  const handleSetSttApiKey = async (secret: string) => {
    if (!tauriConnected) return;
    await ipc.setSttApiKey(secret);
    setSttHasApiKey(true);
  };

  const handleDeleteSttApiKey = async () => {
    if (!tauriConnected) return;
    await ipc.deleteSttApiKey();
    setSttHasApiKey(false);
  };

  const handleStartPtt = async () => {
    if (!tauriConnected || pttStateRef.current !== "idle") return;
    try {
      await ipc.sttStartRecording();
      setPttState("recording");
    } catch (err) {
      setStatusNotice(formatIpcError(err));
    }
  };

  const handleStopPtt = async () => {
    if (!tauriConnected || pttStateRef.current !== "recording") return;
    setPttState("transcribing");
    try {
      const result = await ipc.sttStopAndTranscribe();
      const transcribed = result.text.trim();
      if (!transcribed) {
        flashNotice(t.app.pttEmptyNotice);
      } else {
        setComposerText((prev) => {
          const base = prev.trimEnd();
          return base ? `${base} ${transcribed}` : transcribed;
        });
        window.setTimeout(() => inputRef.current?.focus(), 20);
      }
    } catch (err) {
      setStatusNotice(formatIpcError(err));
    } finally {
      setPttState("idle");
    }
  };
  pttHandlersRef.current = { start: handleStartPtt, stop: handleStopPtt };

  const handleCancelPtt = async () => {
    try {
      await ipc.sttCancelRecording();
    } catch {
      // ignore cleanup error
    } finally {
      setPttState("idle");
    }
  };

  const applyCwdToActiveThread = (picked: string) => {
    const tr = getTranslations(languageRef.current);
    const thread = activeThread;
    const currentCwd = thread.cwd || latestSettingsRef.current.defaultCwd || "";
    if (!picked || picked === currentCwd) return;

    const targetThreadId = thread.id;
    const targetHarnessId = thread.harnessId;
    const hasHistory = thread.messages.length > 0;
    const prevLiveId = acpSessionIdsRef.current[targetThreadId];
    if (prevLiveId) {
      delete liveToThreadRef.current[prevLiveId];
      delete acpSessionIdsRef.current[targetThreadId];
      void ipc.closeSession(prevLiveId).catch(() => undefined);
    }
    preconnectAttemptedRef.current.delete(
      `${targetThreadId}:${targetHarnessId}`,
    );

    if (activeIdRef.current === targetThreadId) {
      activeCwdRef.current = picked;
    }

    setHistory((prev) =>
      prev.map((s) => {
        if (s.id !== targetThreadId) return s;
        const dirtySet = new Set(s.contextDirtyHarnesses ?? []);
        if (hasHistory && s.harnessId) {
          dirtySet.add(s.harnessId);
        }
        const nextAcpSessionIds = { ...(s.acpSessionIds ?? {}) };
        delete nextAcpSessionIds[s.harnessId];
        return {
          ...s,
          cwd: picked,
          acpSessionIds: nextAcpSessionIds,
          contextDirtyHarnesses: Array.from(dirtySet),
        };
      }),
    );
    if (tauriConnected) {
      void ipc
        .recordRecentCwd(picked)
        .then((rows) => setRecentCwds(rows))
        .catch(() => undefined);
    }
    flashNotice(formatMessage(tr.app.cwdChangedNotice, { cwd: picked }));
  };

  const handleSelectRecentCwd = (nextCwd: string) => {
    const tr = getTranslations(languageRef.current);
    if (activeThread.isRunning) {
      flashNotice(tr.app.waitResponseBeforeSwitchCwd);
      return;
    }
    applyCwdToActiveThread(nextCwd);
  };

  const handleTogglePinCwd = async (path: string, pinned: boolean) => {
    if (!tauriConnected) return;
    try {
      const updated = await ipc.setCwdPinned(path, pinned);
      setRecentCwds(updated);
    } catch (err) {
      flashNotice(formatIpcError(err));
    }
  };

  const handleRemoveRecentCwd = async (path: string) => {
    if (!tauriConnected) return;
    try {
      const updated = await ipc.removeRecentCwd(path);
      setRecentCwds(updated);
    } catch (err) {
      flashNotice(formatIpcError(err));
    }
  };

  const handleChangeCwd = async () => {
    const tr = getTranslations(languageRef.current);
    if (!tauriConnected) {
      flashNotice(tr.app.cwdSwitchDesktopOnlyNotice);
      return;
    }
    if (isPickingCwdRef.current) return;
    const thread = activeThread;
    if (thread.isRunning) {
      flashNotice(tr.app.waitResponseBeforeSwitchCwd);
      return;
    }
    const currentCwd = thread.cwd || latestSettingsRef.current.defaultCwd || "";
    isPickingCwdRef.current = true;
    setIsPickingCwd(true);
    try {
      const picked = await ipc.pickDirectory(
        currentCwd || undefined,
        tr.app.cwdPickerTitle,
      );
      if (!picked || picked === currentCwd) return;
      applyCwdToActiveThread(picked);
    } catch (err) {
      setStatusNotice(formatIpcError(err));
    } finally {
      isPickingCwdRef.current = false;
      setIsPickingCwd(false);
    }
  };

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;

    ipc
      .onDragDropEvent(async (event) => {
        if (disposed) return;
        const payload = event.payload;
        if (payload.type === "enter" || payload.type === "over") {
          setIsDragging(true);
          return;
        }
        if (payload.type === "leave") {
          setIsDragging(false);
          return;
        }
        if (payload.type === "drop") {
          setIsDragging(false);
          const cwd = activeCwdRef.current;
          const paths = payload.paths ?? [];
          for (let idx = 0; idx < paths.length; idx++) {
            const droppedPath = paths[idx];
            const fileName = droppedPath.split(/[\\/]/).pop() ?? droppedPath;
            if (isImageFileName(fileName)) {
              try {
                const img = await ipc.readImageFile(droppedPath);
                const thumbnailDataUrl = await createImageThumbnailDataUrl(img.dataUrl);
                const id = `imgdrop-${Date.now()}-${idx}`;
                setAttachments((prev) => [
                  ...prev,
                  {
                    id,
                    name: img.name,
                    kind: "image",
                    mimeType: img.mimeType,
                    sizeBytes: img.sizeBytes,
                    dataUrl: img.dataUrl,
                    thumbnailDataUrl,
                    absolutePath: droppedPath,
                  },
                ]);
              } catch (err) {
                flashNotice(formatIpcError(err));
              }
              continue;
            }
            if (!cwd) {
              flashNotice(getTranslations(languageRef.current).app.setCwdForPathAttachmentNotice);
              continue;
            }
            try {
              const match = await ipc.resolveFileInCwd(cwd, droppedPath);
              if (match) {
                const name = match.relativePath.split("/").pop() ?? match.relativePath;
                const id = `fref-${Date.now()}-${idx}`;
                setAttachments((prev) => [
                  ...prev,
                  {
                    id,
                    name,
                    kind: "file_ref",
                    mimeType: inferMimeTypeFromName(name),
                    uri: match.fileUri,
                    relativePath: match.relativePath,
                    absolutePath: match.absolutePath,
                  },
                ]);
              } else {
                flashNotice(
                  formatMessage(
                    getTranslations(languageRef.current).app.fileOutsideCwdNotice,
                    { path: droppedPath, cwd },
                  ),
                );
              }
            } catch (err) {
              flashNotice(formatIpcError(err));
            }
          }
          inputRef.current?.focus();
        }
      })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {
        // Ignora errori se il backend drag-drop non è disponibile sul runtime corrente.
      });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const handleFileList = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const cwd = activeCwdRef.current;
    Array.from(files).forEach((file, idx) => {
      const id = `f-${Date.now()}-${idx}`;
      if (file.type.startsWith("image/") || (!file.type && isImageFileName(file.name))) {
        const MAX_IMAGE_ATTACHMENT_BYTES = 15 * 1024 * 1024;
        if (file.size > MAX_IMAGE_ATTACHMENT_BYTES) {
          flashNotice(
            formatMessage(
              getTranslations(languageRef.current).app.fileTooLargeInlineNotice,
              { name: file.name },
            ),
          );
          return;
        }
        const mimeType = file.type || inferMimeTypeFromName(file.name);
        const reader = new FileReader();
        reader.onload = () => {
          const rawDataUrl = typeof reader.result === "string" ? reader.result : undefined;
          if (!rawDataUrl) return;
          setAttachments((prev) => [
            ...prev,
            {
              id,
              name: file.name,
              kind: "image",
              mimeType,
              sizeBytes: file.size,
              dataUrl: rawDataUrl,
            },
          ]);
          void createImageThumbnailDataUrl(rawDataUrl).then((thumbnailDataUrl) => {
            if (!thumbnailDataUrl) return;
            setAttachments((prev) =>
              prev.map((item) =>
                item.id === id ? { ...item, thumbnailDataUrl } : item,
              ),
            );
          });
        };
        reader.readAsDataURL(file);
        return;
      }

      const attachInlineFallback = () => {
        if (file.size <= 512 * 1024) {
          const reader = new FileReader();
          reader.onload = () => {
            setAttachments((prev) => [
              ...prev,
              {
                id,
                name: file.name,
                kind: "file",
                mimeType: file.type || inferMimeTypeFromName(file.name),
                sizeBytes: file.size,
                textContent:
                  typeof reader.result === "string" ? reader.result : undefined,
              },
            ]);
          };
          reader.readAsText(file);
        } else {
          flashNotice(
            formatMessage(
              getTranslations(languageRef.current).app.fileTooLargeInlineNotice,
              { name: file.name },
            ),
          );
        }
      };

      if (isTauriRuntime() && cwd) {
        ipc
          .resolveFileInCwd(cwd, file.name, file.size)
          .then((match) => {
            if (match) {
              setAttachments((prev) => [
                ...prev,
                {
                  id,
                  name: file.name,
                  kind: "file_ref",
                  mimeType: file.type || inferMimeTypeFromName(file.name),
                  sizeBytes: file.size,
                  uri: match.fileUri,
                  relativePath: match.relativePath,
                  absolutePath: match.absolutePath,
                },
              ]);
            } else {
              attachInlineFallback();
            }
          })
          .catch(() => {
            attachInlineFallback();
          });
      } else {
        attachInlineFallback();
      }
    });
    inputRef.current?.focus();
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    handleFileList(e.target.files);
    e.target.value = "";
  };

  const applyComposerEdit = (result: ComposerEditResult) => {
    setComposerText(result.value);
    window.requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(result.selectionStart, result.selectionEnd);
    });
  };

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const MAX_IMAGE_ATTACHMENT_BYTES = 15 * 1024 * 1024;
    for (const item of Array.from(items)) {
      if (item.type.startsWith("image/")) {
        e.preventDefault();
        const file = item.getAsFile();
        if (!file) continue;
        if (file.size > MAX_IMAGE_ATTACHMENT_BYTES) {
          flashNotice(
            formatMessage(
              getTranslations(languageRef.current).app.fileTooLargeInlineNotice,
              { name: file.name || "clipboard-image.png" },
            ),
          );
          continue;
        }
        const reader = new FileReader();
        reader.onload = () => {
          const rawDataUrl = typeof reader.result === "string" ? reader.result : undefined;
          if (!rawDataUrl) return;
          const id = `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          setAttachments((prev) => [
            ...prev,
            {
              id,
              name: file.name || "clipboard-image.png",
              kind: "image",
              mimeType: file.type,
              sizeBytes: file.size,
              dataUrl: rawDataUrl,
            },
          ]);
          void createImageThumbnailDataUrl(rawDataUrl).then((thumbnailDataUrl) => {
            if (!thumbnailDataUrl) return;
            setAttachments((prev) =>
              prev.map((att) =>
                att.id === id ? { ...att, thumbnailDataUrl } : att,
              ),
            );
          });
        };
        reader.readAsDataURL(file);
        flashNotice(getTranslations(languageRef.current).app.imagePastedNotice);
      }
    }
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!isDragging) setIsDragging(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (e.currentTarget === e.target) setIsDragging(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    handleFileList(e.dataTransfer?.files ?? null);
  };

  const handleRemoveAttachment = (id: string) => {
    setAttachments((prev) => prev.filter((item) => item.id !== id));
  };

  const handleOpenHandoff = async () => {
    const cwd = activeThread.cwd || settings.defaultCwd;
    let targetHarnessId = activeThread.harnessId;
    let liveId = acpSessionIdsRef.current[activeThread.id];
    let targetSessionId =
      liveId ?? activeThread.acpSessionIds?.[activeThread.harnessId];
    if (activeThread.harnessId === ORCHESTRATOR_HARNESS_ID) {
      const pair = activeThread.orchestratorSessions;
      if (pair?.executorSessionId && pair.executorHarnessId) {
        targetHarnessId = pair.executorHarnessId;
        targetSessionId = pair.executorSessionId;
        liveId = pair.executorSessionId;
      } else if (pair?.orchestratorSessionId && pair.orchestratorHarnessId) {
        targetHarnessId = pair.orchestratorHarnessId;
        targetSessionId = pair.orchestratorSessionId;
        liveId = pair.orchestratorSessionId;
      } else {
        flashNotice(t.orchestrator.notConfiguredNotice);
        return;
      }
    }
    try {
      const plan = await ipc.previewHandoff(
        targetHarnessId,
        targetSessionId ?? activeThread.id,
        cwd,
      );
      setHandoffState({ plan, hasLiveSession: Boolean(liveId) });
    } catch (err) {
      flashNotice(formatIpcError(err));
    }
  };

  const handleSelectPathSuggestion = (match: PathMatch) => {
    setComposerText((prev) =>
      prev.replace(/(^|\s)@([^\s]*)$/, (_full, lead: string) => {
        return `${lead}@${match.relativePath} `;
      }),
    );
    setPathSuggestions([]);
    inputRef.current?.focus();
  };

  const handleAddProvider = async (
    provider: CustomProviderConfig,
    apiKey: string,
  ): Promise<SaveProviderResponse> => {
    const res = await ipc.saveProvider(provider, apiKey, true);
    setProviders(res.providers);
    void syncOpencodeAfterProviderChange();
    return res;
  };

  const handleRefreshProviderModels = async (
    providerId: string,
  ): Promise<SaveProviderResponse> => {
    const res = await ipc.refreshProviderModels(providerId);
    setProviders(res.providers);
    void syncOpencodeAfterProviderChange();
    return res;
  };

  const handleSetProviderModelsEnabled = async (
    providerId: string,
    modelIds: string[],
    enabled: boolean,
  ) => {
    try {
      const updated = await ipc.setProviderModelsEnabled(
        providerId,
        modelIds,
        enabled,
      );
      setProviders(updated);
      void syncOpencodeAfterProviderChange();
    } catch (err) {
      flashNotice(formatIpcError(err));
    }
  };

  const handleDeleteProvider = async (
    providerId: string,
    secretRef: string,
  ) => {
    const updated = await ipc.deleteProvider(providerId, secretRef);
    setProviders(updated);
    void syncOpencodeAfterProviderChange();
  };

  const handleSaveCustomAdapter = async (adapter: CustomAdapterConfig) => {
    const updated = await ipc.saveCustomAdapter(adapter);
    setCustomAdapters(updated);
    const nextHarnesses = await ipc.listHarnesses();
    setHarnesses(nextHarnesses);
  };

  const handleDeleteCustomAdapter = async (id: string) => {
    const updated = await ipc.deleteCustomAdapter(id);
    setCustomAdapters(updated);
    const nextHarnesses = await ipc.listHarnesses();
    setHarnesses(nextHarnesses);
  };

  const handleSaveSnippet = async (snippet: PromptSnippet) => {
    const updated = await ipc.saveSnippet(snippet);
    setSnippets(updated);
  };

  const handleDeleteSnippet = async (id: string) => {
    const updated = await ipc.deleteSnippet(id);
    setSnippets(updated);
  };

  const handleDeletePermissionRule = async (
    harnessId: string,
    toolKind: string,
  ) => {
    const updated = await ipc.deletePermissionRule(harnessId, toolKind);
    setPermissionRules(updated);
  };

  const handleClearPermissionRules = async () => {
    const updated = await ipc.clearPermissionRules();
    setPermissionRules(updated);
  };

  const getCurrentReasoningValue = (): string | undefined => {
    const opt = (activeThread.configOptions ?? []).find(
      (o) =>
        o.category === "thought_level" ||
        o.id.includes("thought") ||
        o.id.includes("reason"),
    );
    return opt?.currentValue || undefined;
  };

  const currentFavoriteId = activeThread.modelId
    ? `fav-${activeThread.harnessId}-${activeThread.modelId}-${getCurrentReasoningValue() ?? "default"}`
    : "";
  const isCurrentFavorite =
    Boolean(currentFavoriteId) && favorites.some((f) => f.id === currentFavoriteId);

  const handleToggleCurrentFavorite = async () => {
    if (!tauriConnected || !activeThread.modelId) return;
    const reasoning = getCurrentReasoningValue();
    const id = `fav-${activeThread.harnessId}-${activeThread.modelId}-${reasoning ?? "default"}`;
    try {
      if (favorites.some((f) => f.id === id)) {
        const updated = await ipc.deleteFavorite(id);
        setFavorites(updated);
        flashNotice(t.app.favoriteRemovedNotice);
      } else {
        const shortModel =
          activeThread.modelId.split("/").pop() ?? activeThread.modelId;
        const label = reasoning
          ? `${shortModel} (${reasoning})`
          : shortModel;
        const updated = await ipc.saveFavorite({
          id,
          label,
          harnessId: activeThread.harnessId,
          modelId: activeThread.modelId,
          reasoning,
        });
        setFavorites(updated);
        flashNotice(t.app.favoriteSavedNotice);
      }
    } catch (err) {
      flashNotice(formatIpcError(err));
    }
  };

  const handleRemoveFavorite = async (id: string) => {
    if (!tauriConnected) return;
    try {
      const updated = await ipc.deleteFavorite(id);
      setFavorites(updated);
      flashNotice(t.app.favoriteRemovedNotice);
    } catch (err) {
      flashNotice(formatIpcError(err));
    }
  };

  const applyFavoritePreset = (fav: PinnedFavorite) => {
    const prevOpts = latestSettingsRef.current.lastConfigOptions?.[fav.harnessId] ?? {};
    const nextOpts: Record<string, string> = { ...prevOpts };
    const sameHarness = activeThread.harnessId === fav.harnessId;
    const modelOpt = sameHarness
      ? (activeThread.configOptions ?? []).find(
          (o) => o.category === "model" || o.id === "model",
        )
      : undefined;
    const reasonOpt = sameHarness
      ? (activeThread.configOptions ?? []).find(
          (o) =>
            o.category === "thought_level" ||
            o.id.includes("thought") ||
            o.id.includes("reason"),
        )
      : undefined;

    if (fav.modelId) {
      nextOpts[modelOpt?.id ?? "model"] = fav.modelId;
    }
    if (fav.reasoning) {
      nextOpts[reasonOpt?.id ?? "thought_level"] = fav.reasoning;
    }

    const merged: DrawerSettings = {
      ...latestSettingsRef.current,
      lastModels: {
        ...(latestSettingsRef.current.lastModels ?? {}),
        [fav.harnessId]: fav.modelId,
      },
      lastConfigOptions: {
        ...(latestSettingsRef.current.lastConfigOptions ?? {}),
        [fav.harnessId]: nextOpts,
      },
    };
    latestSettingsRef.current = merged;
    setSettings(merged);
    if (tauriConnected) {
      void ipc.updateSettings(merged).catch(() => undefined);
    }

    if (!sameHarness) {
      handleSelectHarness(fav.harnessId);
    } else {
      if (modelOpt && modelOpt.options.some((c) => c.value === fav.modelId)) {
        void handleConfigOptionChange(modelOpt.id, fav.modelId);
      }
      if (fav.reasoning && reasonOpt && reasonOpt.options.some((c) => c.value === fav.reasoning)) {
        void handleConfigOptionChange(reasonOpt.id, fav.reasoning);
      }
    }
    setActiveTab("chat");
  };

  const handleExportThreadMarkdown = (threadId: string) => {
    const target = history.find((item) => item.id === threadId);
    if (!target) return;
    const md = exportThreadToMarkdown(target, language);
    downloadMarkdownFile(suggestMarkdownFilename(target.title), md);
    flashNotice(t.app.markdownExportedNotice);
  };

  const handleCopyThreadMarkdown = (threadId: string) => {
    const target = history.find((item) => item.id === threadId);
    if (!target || !navigator.clipboard?.writeText) return;
    const md = exportThreadToMarkdown(target, language);
    void navigator.clipboard
      .writeText(md)
      .then(() => flashNotice(t.app.markdownCopiedNotice))
      .catch(() => undefined);
  };

  const handleApplyOpencodeFallback = async () => {
    try {
      const next = await ipc.applyOpencodeFallback();
      setOpencodeFallbackStatus(next);
      setOpencodeBootstrapCheck(null);
      setFallbackBannerDismissed(false);
      flashNotice(
        formatMessage(t.app.opencodeFallbackEnabledNotice, {
          path: next.configPath,
        }),
      );
      void syncOpencodeAfterProviderChange();
    } catch (err) {
      flashNotice(formatIpcError(err));
    }
  };

  const handleRevertOpencodeFallback = async () => {
    try {
      const next = await ipc.removeOpencodeFallback();
      setOpencodeFallbackStatus(next);
      flashNotice(t.app.opencodeFallbackRevertedNotice);
      void syncOpencodeAfterProviderChange();
    } catch (err) {
      flashNotice(formatIpcError(err));
    }
  };

  const handleSaveMcpServer = async (
    server: McpServerConfig,
  ): Promise<McpServerConfig[]> => {
    const updated = await ipc.saveMcpServer(server);
    setMcpServers(updated);
    void syncOpencodeAfterProviderChange();
    return updated;
  };

  const handleSetMcpServerEnabled = async (
    id: string,
    enabled: boolean,
  ): Promise<void> => {
    const updated = await ipc.setMcpServerEnabled(id, enabled);
    setMcpServers(updated);
    void syncOpencodeAfterProviderChange();
  };

  const handleDeleteMcpServer = async (id: string): Promise<void> => {
    const updated = await ipc.deleteMcpServer(id);
    setMcpServers(updated);
    void syncOpencodeAfterProviderChange();
  };

  const handleRefreshSkills = async (): Promise<void> => {
    const updated = await ipc.listSkills();
    setSkillsOverview(updated);
  };

  const handleSetSkillEnabled = async (
    id: string,
    enabled: boolean,
  ): Promise<void> => {
    const updated = await ipc.setSkillEnabled(id, enabled);
    setSkillsOverview(updated);
  };

  const handleAddSkillDir = async (dir: string): Promise<SkillsOverview> => {
    const updated = await ipc.addSkillDir(dir);
    setSkillsOverview(updated);
    return updated;
  };

  const handleRemoveSkillDir = async (dir: string): Promise<void> => {
    const updated = await ipc.removeSkillDir(dir);
    setSkillsOverview(updated);
  };

  const handleResolveSkillDeleteRequest = async (
    requestId: string,
    confirmed: boolean,
  ): Promise<void> => {
    setResolvingSkillDelete(true);
    try {
      await ipc.resolveSkillDeleteRequest(requestId, confirmed);
    } catch {
      // Eventuale timeout già gestito lato backend.
    } finally {
      setPendingSkillDeletes((prev) =>
        prev.filter((item) => item.requestId !== requestId),
      );
      setResolvingSkillDelete(false);
    }
  };

  const handleDeleteSkill = async (id: string): Promise<void> => {
    const updated = await ipc.deleteSkill(id);
    setSkillsOverview(updated);
  };

  const handleRefreshMascots = async (): Promise<void> => {
    const updated = await ipc.listMascots();
    setMascotsOverview(updated);
  };

  const handleSelectMascot = async (id: string): Promise<void> => {
    const updated = await ipc.setActiveMascot(id);
    setMascotsOverview(updated);
    const nextSettings: DrawerSettings = {
      ...latestSettingsRef.current,
      activeMascot: updated.activeId,
    };
    latestSettingsRef.current = nextSettings;
    setSettings(nextSettings);
  };

  const handleSaveMascot = async (mascot: MascotDefinition): Promise<void> => {
    const updated = await ipc.saveMascot(mascot);
    setMascotsOverview(updated);
  };

  const handleDeleteMascot = async (id: string): Promise<void> => {
    const updated = await ipc.deleteMascot(id);
    setMascotsOverview(updated);
    const nextSettings: DrawerSettings = {
      ...latestSettingsRef.current,
      activeMascot: updated.activeId,
    };
    latestSettingsRef.current = nextSettings;
    setSettings(nextSettings);
  };

  const handleResolveMcpDeleteRequest = async (
    requestId: string,
    confirmed: boolean,
  ): Promise<void> => {
    setResolvingMcpDelete(true);
    try {
      await ipc.resolveMcpDeleteRequest(requestId, confirmed);
    } catch {
      // Eventuale timeout già gestito lato backend.
    } finally {
      setPendingMcpDeletes((prev) =>
        prev.filter((item) => item.requestId !== requestId),
      );
      setResolvingMcpDelete(false);
    }
  };

  const handleResolveMcpSaveRequest = async (
    requestId: string,
    confirmed: boolean,
  ): Promise<void> => {
    setResolvingMcpSave(true);
    try {
      await ipc.resolveMcpSaveRequest(requestId, confirmed);
    } catch {
      // Eventuale timeout già gestito lato backend.
    } finally {
      setPendingMcpSaves((prev) =>
        prev.filter((item) => item.requestId !== requestId),
      );
      setResolvingMcpSave(false);
    }
  };

  const handleResolveMascotDeleteRequest = async (
    requestId: string,
    confirmed: boolean,
  ): Promise<void> => {
    setResolvingMascotDelete(true);
    try {
      await ipc.resolveMascotDeleteRequest(requestId, confirmed);
    } catch {
      // Eventuale timeout già gestito lato backend.
    } finally {
      setPendingMascotDeletes((prev) =>
        prev.filter((item) => item.requestId !== requestId),
      );
      setResolvingMascotDelete(false);
    }
  };

  const isFullAuto = drawerState.permissionProfile === "full_auto";
  const activeThreadPendingApprovals = activeThread.messages.filter(
    (m) => m.permissionRequest && !m.permissionRequest.resolved,
  ).length;
  const activeThreadIsRunning = Boolean(activeThread.isRunning);
  const lastStreamingIdx = findLastStreamingIndex(activeThread.messages);
  const hasActiveToolCall =
    lastStreamingIdx !== -1 &&
    Boolean(
      activeThread.messages[lastStreamingIdx].toolCalls?.some(
        (tc) => tc.status === "pending" || tc.status === "in_progress",
      ),
    );
  const activeThreadStatus: DrawerActivityStatus =
    activeThreadPendingApprovals > 0
      ? "awaiting_approval"
      : activeThreadIsRunning
        ? "running"
        : recentCompletedByThread[activeThread.id]
          ? "completed"
          : "idle";
  const activeMascotDef =
    mascotsOverview.mascots.find((m) => m.id === mascotsOverview.activeId) ??
    null;

  const activeMascotEmotion: BitMascotEmotion | null =
    activeEmotionByThread[activeThread.id] ?? null;
  const bitMascotState = resolveBitMascotState({
    isRunning: activeThreadIsRunning,
    hasActiveToolCall,
    pendingApprovalsCount: activeThreadPendingApprovals,
    drawerStatus: activeThreadStatus,
    harness: activeHarness,
    hasRecentError: Boolean(recentErrorByThread[activeThread.id]),
  });
  const bitStatusLabel =
    activeMascotEmotion &&
    bitMascotState !== "listening" &&
    bitMascotState !== "permission"
      ? t.mascot.emotion[activeMascotEmotion]
      : t.mascot.status[bitMascotState];
  const bitStatusDotClass =
    bitMascotState === "error" || bitMascotState === "full_auto"
      ? "coral"
      : bitMascotState === "permission"
        ? "amber"
        : bitMascotState === "thinking" ||
            bitMascotState === "tool_call" ||
            bitMascotState === "listening"
          ? "blue pulsing"
          : "green";
  const isNormalWindow = Boolean(drawerState.isNormalWindow);
  const clampedWidthPercent = clampWidthPercent(settings.widthPercent);
  const activeQueue = queuedPromptsByThread[activeThread.id] ?? [];
  const paletteItems: PaletteItem[] = useMemo(() => {
    if (!commandPaletteOpen) return [];
    const list: PaletteItem[] = [
      {
        id: "act-new-chat",
        group: t.palette.groups.actions,
        title: t.app.newChat,
        shortcut: "Ctrl+N",
        onSelect: () => {
          const runNew = () => {
            setSidebarHistoryView("saved");
            handleNewChat();
          };
          if (activeTab === "settings" && settingsPanelRef.current) {
            settingsPanelRef.current.requestLeave(runNew);
          } else {
            runNew();
          }
        },
      },
      {
        id: "act-new-temp-chat",
        group: t.palette.groups.actions,
        title: t.app.temporaryChatTitle,
        shortcut: "Ctrl+Shift+N",
        onSelect: () => {
          const runNewTemp = () => {
            setSidebarHistoryView("temporary");
            void handleNewTemporaryChat();
          };
          if (activeTab === "settings" && settingsPanelRef.current) {
            settingsPanelRef.current.requestLeave(runNewTemp);
          } else {
            runNewTemp();
          }
        },
      },
      {
        id: "act-settings",
        group: t.palette.groups.actions,
        title: t.app.tabSettings,
        shortcut: "Ctrl+,",
        onSelect: () => setActiveTab("settings"),
      },
      {
        id: "act-sidebar",
        group: t.palette.groups.actions,
        title: t.app.toggleSidebarAriaLabel,
        shortcut: "Ctrl+B",
        onSelect: () => {
          setSidebarOpen((prev) => {
            const next = !prev;
            if (!isCompactViewport) userCollapsedSidebarRef.current = !next;
            return next;
          });
        },
      },
      {
        id: "act-perm",
        group: t.palette.groups.actions,
        title: `${t.app.permissionBadgeTitle}: ${PERMISSION_LABEL[drawerState.permissionProfile]}`,
        onSelect: () => void handleCyclePermission(),
      },
    ];
    if (activeThread.temporary) {
      if (activeThread.messages.length > 0) {
        list.push({
          id: "act-save-temp-chat",
          group: t.palette.groups.actions,
          title: t.app.temporarySaveBtn,
          subtitle: t.app.temporarySaveTitle,
          onSelect: () => {
            handleSaveTemporarySession(activeThread.id);
            setSidebarHistoryView("saved");
          },
        });
      }
      list.push({
        id: "act-discard-temp-chat",
        group: t.palette.groups.actions,
        title: t.app.temporaryDiscardBtn,
        subtitle: t.app.temporaryDiscardTitle,
        onSelect: () => handleCloseSession(activeThread.id),
      });
    }
    if (!isNormalWindow) {
      list.push({
        id: "act-pin",
        group: t.palette.groups.actions,
        title: drawerState.isPinned ? t.app.autoCollapseLabel : t.app.pinnedLabel,
        onSelect: () => void handleTogglePin(),
      });
    }
    if (tauriConnected) {
      list.push({
        id: "act-capture",
        group: t.palette.groups.actions,
        title: t.app.captureRegionAriaLabel,
        onSelect: () => void handleCaptureRegion(),
      });
      list.push({
        id: "act-handoff",
        group: t.palette.groups.actions,
        title: t.app.openIn,
        onSelect: () => void handleOpenHandoff(),
      });
    }
    if (activeThread.messages.length > 0) {
      if (
        activeHarness?.capabilities.session.fork &&
        Boolean(activeLiveSessionId || activeThread.acpSessionIds?.[activeThread.harnessId])
      ) {
        list.push({
          id: "act-fork",
          group: t.palette.groups.actions,
          title: t.app.forkSessionLabel,
          onSelect: () => void handleForkSession(activeThread.id),
        });
      }
      list.push({
        id: "act-export-md",
        group: t.palette.groups.actions,
        title: t.app.exportMarkdownLabel,
        onSelect: () => handleExportThreadMarkdown(activeThread.id),
      });
      list.push({
        id: "act-copy-md",
        group: t.palette.groups.actions,
        title: t.app.copyMarkdownLabel,
        onSelect: () => handleCopyThreadMarkdown(activeThread.id),
      });
    }
    for (const fav of favorites) {
      list.push({
        id: `fav-${fav.id}`,
        group: t.palette.groups.presets,
        title: fav.label,
        subtitle: `${fav.harnessId} · ${fav.modelId}`,
        onSelect: () => applyFavoritePreset(fav),
      });
    }
    for (const chat of history) {
      if (chat.messages.length === 0) continue;
      list.push({
        id: `chat-${chat.id}`,
        group: chat.temporary ? t.history.groupTemporary : t.palette.groups.chats,
        title: chat.title,
        subtitle: `${chat.harnessId} · ${chat.cwd}`,
        onSelect: () => {
          setActiveHistoryId(chat.id);
          setSidebarHistoryView(chat.temporary ? "temporary" : "saved");
          setActiveTab("chat");
        },
      });
    }
    for (const dir of recentCwds) {
      list.push({
        id: `cwd-${dir.path}`,
        group: t.palette.groups.directories,
        title: dir.path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || dir.path,
        subtitle: dir.path,
        onSelect: () => handleSelectRecentCwd(dir.path),
      });
    }
    for (const snip of snippets) {
      list.push({
        id: `snip-${snip.id}`,
        group: t.palette.groups.snippets,
        title: `${snip.trigger} · ${snip.title}`,
        subtitle: snip.content.slice(0, 72),
        onSelect: () => {
          setActiveTab("chat");
          setComposerText(snip.content);
          window.setTimeout(() => inputRef.current?.focus(), 20);
        },
      });
    }
    for (const sk of skillsOverview.skills.filter((s) => s.enabled)) {
      list.push({
        id: `skill-${sk.id}`,
        group: t.palette.groups.skills,
        title: sk.name,
        subtitle: sk.description,
        onSelect: () => {
          setActiveTab("chat");
          setComposerText((prev) => `${prev ? `${prev} ` : ""}${sk.name} `);
          window.setTimeout(() => inputRef.current?.focus(), 20);
        },
      });
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    commandPaletteOpen,
    t,
    isCompactViewport,
    isNormalWindow,
    drawerState.permissionProfile,
    drawerState.isPinned,
    tauriConnected,
    activeThread,
    activeHarness,
    activeLiveSessionId,
    favorites,
    history,
    recentCwds,
    snippets,
    skillsOverview.skills,
  ]);
  const resolvePermissionRef = useRef(handleResolvePermission);
  resolvePermissionRef.current = handleResolvePermission;
  const resolveUserQuestionRef = useRef(handleResolveUserQuestion);
  resolveUserQuestionRef.current = handleResolveUserQuestion;

  const stableResolvePermission = useCallback(
    (
      msgId: string,
      reqId: string,
      decision: Parameters<typeof handleResolvePermission>[2],
    ) => {
      void resolvePermissionRef.current(msgId, reqId, decision);
    },
    [],
  );

  const stableResolveUserQuestion = useCallback(
    (
      msgId: string,
      reqId: string,
      response: Parameters<typeof handleResolveUserQuestion>[2],
    ) => {
      void resolveUserQuestionRef.current(msgId, reqId, response);
    },
    [],
  );

  const approvePlanRef = useRef(handleApproveOrchestratorPlan);
  approvePlanRef.current = handleApproveOrchestratorPlan;
  const rejectPlanRef = useRef(handleRejectOrchestratorPlan);
  rejectPlanRef.current = handleRejectOrchestratorPlan;
  const stableApprovePlan = useCallback((messageId: string, planId: string) => {
    void approvePlanRef.current(messageId, planId);
  }, []);
  const stableRejectPlan = useCallback((messageId: string, planId: string) => {
    void rejectPlanRef.current(messageId, planId);
  }, []);

  const applyFavoritePresetRef = useRef(applyFavoritePreset);
  applyFavoritePresetRef.current = applyFavoritePreset;
  const stableApplyFavorite = useCallback((fav: PinnedFavorite) => {
    applyFavoritePresetRef.current(fav);
  }, []);
  const removeFavoriteRef = useRef(handleRemoveFavorite);
  removeFavoriteRef.current = handleRemoveFavorite;
  const stableRemoveFavorite = useCallback((id: string) => {
    void removeFavoriteRef.current(id);
  }, []);
  const selectRecentCwdRef = useRef(handleSelectRecentCwd);
  selectRecentCwdRef.current = handleSelectRecentCwd;
  const stableSelectCwd = useCallback((nextCwd: string) => {
    selectRecentCwdRef.current(nextCwd);
  }, []);
  const togglePinCwdRef = useRef(handleTogglePinCwd);
  togglePinCwdRef.current = handleTogglePinCwd;
  const stableTogglePinCwd = useCallback((path: string, pinned: boolean) => {
    void togglePinCwdRef.current(path, pinned);
  }, []);
  const removeRecentCwdRef = useRef(handleRemoveRecentCwd);
  removeRecentCwdRef.current = handleRemoveRecentCwd;
  const stableRemoveRecentCwd = useCallback((path: string) => {
    void removeRecentCwdRef.current(path);
  }, []);
  const changeCwdRef = useRef(handleChangeCwd);
  changeCwdRef.current = handleChangeCwd;
  const stableChangeCwd = useCallback(() => {
    void changeCwdRef.current();
  }, []);
  const stableCopyCwd = useCallback(() => {
    const targetCwd = activeCwdRef.current || defaultCwdRef.current;
    if (!targetCwd || !navigator.clipboard?.writeText) return;
    void navigator.clipboard
      .writeText(targetCwd)
      .then(() => {
        setCwdCopied(true);
        flashNotice(getTranslations(languageRef.current).app.cwdCopiedNotice);
        if (cwdCopyTimerRef.current !== null) {
          window.clearTimeout(cwdCopyTimerRef.current);
        }
        cwdCopyTimerRef.current = window.setTimeout(() => {
          setCwdCopied(false);
          cwdCopyTimerRef.current = null;
        }, 1600);
      })
      .catch(() => undefined);
  }, [flashNotice]);
  const selectHarnessRef = useRef(handleSelectHarness);
  selectHarnessRef.current = handleSelectHarness;
  const stableSelectHarness = useCallback((harnessId: string) => {
    selectHarnessRef.current(harnessId);
  }, []);
  const stableOpenOrchestratorConfig = useCallback(() => {
    setOrchestratorModalOpen(true);
  }, []);
  const newChatRef = useRef(handleNewChat);
  newChatRef.current = handleNewChat;
  const stableNewChat = useCallback(() => {
    setSidebarHistoryView("saved");
    newChatRef.current();
  }, []);
  const newTempChatRef = useRef(handleNewTemporaryChat);
  newTempChatRef.current = handleNewTemporaryChat;
  const stableNewTempChat = useCallback(() => {
    setSidebarHistoryView("temporary");
    void newTempChatRef.current();
  }, []);
  const saveTempSessionRef = useRef(handleSaveTemporarySession);
  saveTempSessionRef.current = handleSaveTemporarySession;
  const stableSaveTempChat = useCallback((id: string) => {
    saveTempSessionRef.current(id);
    setSidebarHistoryView("saved");
  }, []);
  const forkSessionRef = useRef(handleForkSession);
  forkSessionRef.current = handleForkSession;
  const stableForkChat = useCallback((id: string) => {
    void forkSessionRef.current(id);
  }, []);
  const stableCanForkHarness = useCallback((hid: string) => {
    return (
      hid !== ORCHESTRATOR_HARNESS_ID &&
      Boolean(
        harnessesRef.current.find((h) => h.id === hid)?.capabilities.session
          .fork,
      )
    );
  }, []);
  const exportMarkdownRef = useRef(handleExportThreadMarkdown);
  exportMarkdownRef.current = handleExportThreadMarkdown;
  const stableExportChat = useCallback((id: string) => {
    exportMarkdownRef.current(id);
  }, []);
  const stableResetSidebarWidth = useCallback(() => {
    setSidebarWidth(SIDEBAR_DEFAULT_WIDTH);
  }, []);
  const stableCloseSidebar = useCallback(() => {
    setSidebarOpen(false);
  }, []);

  const sidebarHistoryRef = useRef<HistoryItem[]>(history);
  const sidebarHistoryItems = useMemo(() => {
    if (historyQuery.trim().length > 0) {
      sidebarHistoryRef.current = history;
      return history;
    }
    if (areSidebarHistorySnapshotsEqual(sidebarHistoryRef.current, history)) {
      return sidebarHistoryRef.current;
    }
    sidebarHistoryRef.current = history;
    return history;
  }, [history, historyQuery]);

  const selectSessionRef = useRef(handleSelectSession);
  selectSessionRef.current = handleSelectSession;
  const stableSelectSession = useCallback((id: string) => {
    selectSessionRef.current(id);
  }, []);
  const renameSessionRef = useRef(handleRenameSession);
  renameSessionRef.current = handleRenameSession;
  const stableRenameSession = useCallback((id: string, nextTitle: string) => {
    renameSessionRef.current(id, nextTitle);
  }, []);
  const togglePinSessionRef = useRef(handleTogglePinSession);
  togglePinSessionRef.current = handleTogglePinSession;
  const stableTogglePinSession = useCallback((id: string) => {
    togglePinSessionRef.current(id);
  }, []);
  const closeSessionRef = useRef(handleCloseSession);
  closeSessionRef.current = handleCloseSession;
  const stableCloseSession = useCallback((id: string) => {
    closeSessionRef.current(id);
  }, []);
  const clearTempSessionsRef = useRef(handleClearTemporarySessions);
  clearTempSessionsRef.current = handleClearTemporarySessions;
  const stableClearTempSessions = useCallback(() => {
    clearTempSessionsRef.current();
  }, []);

  const drawerShellWidth = isNormalWindow
    ? "100%"
    : tauriConnected
      ? `min(100vw, max(${MIN_DRAWER_WIDTH_PX}px, ${((clampedWidthPercent / MAX_WIDTH_PERCENT) * 100).toFixed(2)}vw))`
      : `min(${MAX_WIDTH_PERCENT}vw, max(${MIN_DRAWER_WIDTH_PX}px, ${clampedWidthPercent}vw))`;

  return (
    <I18nProvider language={language}>
      {!isNormalWindow && (
        <CollapsedHandle
          status={
            drawerState.status === "idle" && history.some((h) => h.unread)
              ? "completed"
              : drawerState.status
          }
          pendingApprovals={drawerState.pendingApprovals}
          permissionProfile={drawerState.permissionProfile}
          isFullscreenSuppressed={drawerState.isFullscreenSuppressed}
          isDrawerOpen={drawerState.isOpen}
          onMouseEnter={handleHandleMouseEnter}
          onMouseMove={handleHandleMouseMove}
          onMouseLeave={handleHandleMouseLeave}
          onClickOpen={() => void handleOpen()}
        />
      )}

      <div
        ref={drawerShellRef}
        className={`drawer-shell${isNormalWindow ? " is-window-mode" : ""}${
          !isNormalWindow && !drawerState.isOpen ? " is-collapsed" : ""
        }${!isNormalWindow && isDrawerAnimating ? " is-transitioning" : ""}${
          !isNormalWindow && isDrawerClosed ? " is-closed-settled" : ""
        }`}
        aria-hidden={!isNormalWindow && !drawerState.isOpen ? true : undefined}
        inert={!isNormalWindow && !drawerState.isOpen ? true : undefined}
        style={{ width: drawerShellWidth }}
        onMouseEnter={handleDrawerMouseEnter}
        onMouseLeave={handleDrawerMouseLeave}
      >
        <DrawerSurfaceContext.Provider value={drawerSurfaceValue}>
        <section
          aria-label={t.app.drawerAriaLabel}
          className={`drawer-chassis${isDragging ? " is-dragging" : ""}`}
          style={isNormalWindow ? undefined : { height: `${settings.heightPx}px` }}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          <header className="drawer-header">
            <div className="header-left">
              <button
                type="button"
                className={`ctrl-btn icon-only topbar-sidebar-btn${sidebarOpen ? " is-active" : ""}${
                  !sidebarOpen && unreadChatsCount > 0 ? " has-badge" : ""
                }`}
                aria-label={
                  !sidebarOpen && unreadChatsCount > 0
                    ? `${t.app.toggleSidebarAriaLabel} (${formatMessage(t.app.unreadChatsAriaLabel, { count: unreadChatsCount })})`
                    : t.app.toggleSidebarAriaLabel
                }
                aria-expanded={sidebarOpen}
                aria-controls={activeTab === "chat" ? "workspace-sidebar" : "settings-sidebar"}
                title={t.app.toggleSidebarTitle}
                onClick={() => {
                  setSidebarOpen((prev) => {
                    const next = !prev;
                    if (!isCompactViewport) {
                      userCollapsedSidebarRef.current = !next;
                    }
                    return next;
                  });
                }}
              >
                <PanelLeft size={15} aria-hidden="true" />
                {!sidebarOpen && unreadChatsCount > 0 && (
                  <span className="ctrl-btn-badge" aria-hidden="true" />
                )}
              </button>

              <div className="brand">
                <span className="brand-icon" aria-hidden="true">
                  <BitMascot
                    state={bitMascotState}
                    harnessId={activeThread.harnessId}
                    mascot={activeMascotDef}
                    emotion={activeMascotEmotion}
                    compact
                  />
                </span>
                <span className="brand-name">Roomie</span>
                <span
                  className={`status-dot ${isFullAuto ? "coral" : "green"}`}
                  title={isFullAuto ? t.app.statusFullAutoActive : t.app.statusReady}
                />
              </div>

              <div role="tablist" aria-label={t.app.mainNavAriaLabel} className="tabs">
                <button
                  type="button"
                  role="tab"
                  id="tab-chat"
                  aria-selected={activeTab === "chat"}
                  aria-controls="panel-chat"
                  className="tab-btn"
                  onClick={() => {
                    if (activeTab === "settings" && settingsPanelRef.current) {
                      settingsPanelRef.current.requestLeave(() => setActiveTab("chat"));
                    } else {
                      setActiveTab("chat");
                    }
                  }}
                >
                  <MessageSquare size={14} aria-hidden="true" />
                  <span>{t.app.tabChat}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  id="tab-settings"
                  aria-selected={activeTab === "settings"}
                  aria-controls="panel-settings"
                  className="tab-btn"
                  onClick={() => setActiveTab("settings")}
                >
                  <SlidersHorizontal size={14} aria-hidden="true" />
                  <span>{t.app.tabSettings}</span>
                </button>
              </div>
            </div>

            {activeTab === "chat" && (
              <div className="header-center">
                <span
                  className={`status-dot ${
                    activeThread.isRunning ? "blue pulsing" : bitStatusDotClass
                  }`}
                  aria-hidden="true"
                />
                <h1 className="topbar-thread-title" title={activeThread.title}>
                  {activeThread.title}
                </h1>
                {activeThread.temporary && (
                  <span
                    className="topbar-temp-pill"
                    title={t.app.temporaryBannerText}
                  >
                    <MessageSquareDashed size={11} aria-hidden="true" />
                    <span>{t.app.temporaryBadge}</span>
                  </span>
                )}
                {!sidebarOpen && (
                  <span className="topbar-harness-pill">
                    {activeHarness?.displayName ?? activeThread.harnessId}
                  </span>
                )}
              </div>
            )}

            <div className="header-right">
              <button
                type="button"
                className="ctrl-btn icon-only"
                aria-label={t.palette.ariaLabel}
                title={t.app.commandPaletteTitle}
                onClick={() => setCommandPaletteOpen(true)}
              >
                <Command size={13} aria-hidden="true" />
              </button>

              {activeTab === "chat" && (
                <button
                  type="button"
                  className="ctrl-btn topbar-handoff-btn"
                  disabled={!tauriConnected}
                  onClick={() => void handleOpenHandoff()}
                  title={t.app.openInTitle}
                >
                  <ExternalLink size={13} aria-hidden="true" />
                  <span className="topbar-handoff-label">{t.app.openIn}</span>
                </button>
              )}

              <button
                type="button"
                className={`perm-badge ${drawerState.permissionProfile}`}
                onClick={() => void handleCyclePermission()}
                title={t.app.permissionBadgeTitle}
              >
                {isFullAuto && <ShieldAlert size={13} aria-hidden="true" />}
                <span>{PERMISSION_LABEL[drawerState.permissionProfile]}</span>
              </button>

              {!isNormalWindow && (
                <>
                  <button
                    type="button"
                    className={`ctrl-btn topbar-pin-btn${drawerState.isPinned ? " is-pinned" : ""}`}
                    aria-pressed={drawerState.isPinned}
                    onClick={() => void handleTogglePin()}
                    title={t.app.pinTitle}
                  >
                    <Pin size={13} className="pin-icon" aria-hidden="true" />
                    <span className="topbar-pin-label">
                      {drawerState.isPinned ? t.app.pinnedLabel : t.app.autoCollapseLabel}
                    </span>
                  </button>

                  <button
                    type="button"
                    className="ctrl-btn icon-only"
                    aria-label={t.app.collapseAriaLabel}
                    title={t.app.collapseAriaLabel}
                    onClick={() => void handleCollapse()}
                  >
                    <ChevronUp size={16} aria-hidden="true" />
                  </button>
                </>
              )}
            </div>
          </header>

          {activeTab === "chat" ? (
            <div
              role="tabpanel"
              id="panel-chat"
              aria-labelledby="tab-chat"
              className="chat-panel"
            >
              <WorkspaceSidebar
                isOpen={sidebarOpen}
                isCompact={isCompactViewport}
                width={sidebarWidth}
                drawerIsOpen={isDrawerSettledOpen}
                contentSuspended={contentSuspended}
                hasHydrated={hasSettledOpenOnce}
                activeHarness={activeHarness}
                activeHarnessId={activeThread.harnessId}
                enabledHarnesses={sidebarHarnesses}
                bitMascotState={bitMascotState}
                activeMascotDef={activeMascotDef}
                activeMascotEmotion={activeMascotEmotion}
                bitStatusDotClass={bitStatusDotClass}
                bitStatusLabel={bitStatusLabel}
                cwd={activeThread.cwd || settings.defaultCwd || ""}
                cwdCopied={cwdCopied}
                cwdChangeDisabled={activeThread.isRunning || isPickingCwd}
                isTemporaryCwd={Boolean(
                  activeThread.temporary &&
                  activeThread.tempCwd &&
                  activeThread.cwd === activeThread.tempCwd,
                )}
                gitStatus={gitStatus}
                recentCwds={recentCwds}
                favorites={favorites}
                onApplyFavorite={stableApplyFavorite}
                onRemoveFavorite={stableRemoveFavorite}
                onSelectCwd={stableSelectCwd}
                onTogglePinCwd={stableTogglePinCwd}
                onRemoveRecentCwd={stableRemoveRecentCwd}
                onCopyCwd={stableCopyCwd}
                onChangeCwd={stableChangeCwd}
                onSelectHarness={stableSelectHarness}
                onOpenOrchestratorConfig={stableOpenOrchestratorConfig}
                onNewChat={stableNewChat}
                onNewTemporaryChat={stableNewTempChat}
                historyView={sidebarHistoryView}
                onHistoryViewChange={setSidebarHistoryView}
                onClearTemporaryChats={stableClearTempSessions}
                items={sidebarHistoryItems}
                activeId={activeThread.id}
                query={historyQuery}
                searchHits={historySearchHits}
                searchFocusTick={searchFocusTick}
                onQueryChange={setHistoryQuery}
                onSelect={stableSelectSession}
                onRename={stableRenameSession}
                onTogglePinChat={stableTogglePinSession}
                onSaveTemporaryChat={stableSaveTempChat}
                onForkChat={stableForkChat}
                canForkHarness={stableCanForkHarness}
                onExportChat={stableExportChat}
                onDelete={stableCloseSession}
                onResizeWidth={setSidebarWidth}
                onResetWidth={stableResetSidebarWidth}
                onResizingChange={setIsResizingSidebar}
                onClose={stableCloseSidebar}
              />

              <div className="chat-main">
                {activeThread.temporary && activeThread.messages.length > 0 && (
                  <div className="temp-chat-banner" role="status">
                    <span className="temp-chat-banner-left">
                      <MessageSquareDashed size={13} aria-hidden="true" />
                      <span>{t.app.temporaryBannerText}</span>
                    </span>
                    <div className="temp-chat-banner-actions">
                      <button
                        type="button"
                        className="temp-chat-banner-btn is-save"
                        title={t.app.temporarySaveTitle}
                        onClick={() => {
                          handleSaveTemporarySession(activeThread.id);
                          setSidebarHistoryView("saved");
                        }}
                      >
                        <BookmarkPlus size={12} aria-hidden="true" />
                        <span>{t.app.temporarySaveBtn}</span>
                      </button>
                      <button
                        type="button"
                        className="temp-chat-banner-btn is-discard"
                        title={t.app.temporaryDiscardTitle}
                        onClick={() => handleCloseSession(activeThread.id)}
                      >
                        <Trash2 size={12} aria-hidden="true" />
                        <span>{t.app.temporaryDiscardBtn}</span>
                      </button>
                    </div>
                  </div>
                )}
                <div className="messages-feed-wrap">
                  <div
                    ref={feedRef}
                    className="messages-feed"
                    onScroll={handleFeedScroll}
                  >
                    {activeThread.messages.length === 0 ? (
                      <div className="chat-empty-state">
                        <div className="chat-empty-icon">
                          <BitMascot
                            state={bitMascotState}
                            harnessId={activeThread.harnessId}
                            mascot={activeMascotDef}
                            emotion={activeMascotEmotion}
                            interactive={isDrawerSettledOpen}
                          />
                        </div>
                        {activeThread.temporary && (
                          <span className="chat-empty-temp-pill">
                            <MessageSquareDashed size={12} aria-hidden="true" />
                            <span>{t.app.temporaryChatTitle}</span>
                          </span>
                        )}
                        <h2 className="chat-empty-title">
                          {activeHarness?.displayName ?? activeThread.harnessId}
                        </h2>
                        <p className="chat-empty-desc">
                          {!tauriConnected ? (
                            <>
                              {t.app.tauriNotConnectedPrefix}{" "}
                              <code>npm run tauri dev</code>
                              {t.app.tauriNotConnectedSuffix}
                            </>
                          ) : activeHarness && !activeHarness.available ? (
                            <>
                              {t.app.binaryNotFoundPrefix}{" "}
                              <code>{activeHarness.command}</code>{" "}
                              {t.app.binaryNotFoundSuffix}
                            </>
                          ) : activeThread.temporary ? (
                            <>
                              {t.app.temporaryEmptyDescPrefix}{" "}
                              <code>{activeThread.cwd || "/tmp"}</code>.
                            </>
                          ) : (
                            <>
                              {t.app.emptyStatePromptPrefix}{" "}
                              <code>{activeThread.cwd || settings.defaultCwd || "~"}</code>.
                            </>
                          )}
                        </p>
                        <div className="empty-starter-grid">
                          {t.app.starterPrompts.map((item, idx) => {
                            const StarterIcon =
                              idx === 0
                                ? Compass
                                : idx === 1
                                  ? Bug
                                  : idx === 2
                                    ? ListChecks
                                    : GitCompare;
                            return (
                              <button
                                key={item.label}
                                type="button"
                                className="empty-starter-card"
                                onClick={() => {
                                  setComposerText(item.prompt);
                                  window.setTimeout(() => {
                                    const el = inputRef.current;
                                    if (!el) return;
                                    el.focus();
                                    el.setSelectionRange(item.prompt.length, item.prompt.length);
                                  }, 10);
                                }}
                              >
                                <span className="empty-starter-card-icon" aria-hidden="true">
                                  <StarterIcon size={15} />
                                </span>
                                <span className="empty-starter-card-text">
                                  <span className="empty-starter-card-label">{item.label}</span>
                                </span>
                                <ArrowUpRight
                                  size={13}
                                  className="empty-starter-card-arrow"
                                  aria-hidden="true"
                                />
                              </button>
                            );
                          })}
                          {snippets
                            .filter((s) => s.showInStarter)
                            .map((snip) => (
                              <button
                                key={snip.id}
                                type="button"
                                className="empty-starter-card"
                                onClick={() => {
                                  setComposerText(snip.content);
                                  window.setTimeout(() => {
                                    const el = inputRef.current;
                                    if (!el) return;
                                    el.focus();
                                    el.setSelectionRange(
                                      snip.content.length,
                                      snip.content.length,
                                    );
                                  }, 10);
                                }}
                              >
                                <span className="empty-starter-card-icon" aria-hidden="true">
                                  <Sparkles size={15} />
                                </span>
                                <span className="empty-starter-card-text">
                                  <span className="empty-starter-card-label">
                                    {snip.title}
                                  </span>
                                </span>
                                <ArrowUpRight
                                  size={13}
                                  className="empty-starter-card-arrow"
                                  aria-hidden="true"
                                />
                              </button>
                            ))}
                        </div>
                        <div className="empty-shortcuts-hint" aria-hidden="true">
                          <span>
                            <kbd className="kbd-hint">Ctrl+K</kbd> {t.app.shortcutsHint.history}
                          </span>
                          <span>
                            <kbd className="kbd-hint">Ctrl+B</kbd> {t.app.shortcutsHint.sidebar}
                          </span>
                          <span>
                            <kbd className="kbd-hint">Ctrl+N</kbd> {t.app.shortcutsHint.newChat}
                          </span>
                          <span>
                            <kbd className="kbd-hint">Ctrl+Shift+N</kbd> {t.app.shortcutsHint.tempChat}
                          </span>
                          <span>
                            <kbd className="kbd-hint">Ctrl+,</kbd> {t.app.shortcutsHint.settings}
                          </span>
                          <span>
                            <kbd className="kbd-hint">/</kbd> {t.app.shortcutsHint.commands}
                          </span>
                          <span>
                            <kbd className="kbd-hint">@</kbd> {t.app.shortcutsHint.files}
                          </span>
                        </div>
                      </div>
                    ) : (
                      <>
                        {contentSuspended && (
                          <div
                            className="chat-deferred-placeholder"
                            role="status"
                            aria-label={t.app.loadingChatAriaLabel}
                          >
                            <span className="roomie-panel-spinner" aria-hidden="true" />
                          </div>
                        )}
                        {hasSettledOpenOnce && (
                          <div
                            className={`messages-feed-list${
                              contentSuspended
                                ? " is-deferred-hidden"
                                : " is-deferred-revealed"
                            }`}
                          >
                            {hiddenMessagesCount > 0 && (
                              <button
                                type="button"
                                className="feed-load-older-btn"
                                onClick={expandOlderMessages}
                              >
                                {formatMessage(t.app.showOlderMessages, {
                                  count: Math.min(
                                    VISIBLE_MESSAGES_STEP,
                                    hiddenMessagesCount,
                                  ),
                                  total: hiddenMessagesCount,
                                })}
                              </button>
                            )}
                            {visibleMessages.map((msg, idx) => {
                              const nextMsg =
                                activeThread.messages[hiddenMessagesCount + idx + 1];
                              const sender = msg.timestamp.split(" · ")[0];
                              const nextSender = nextMsg?.timestamp.split(" · ")[0];
                              const showMeta =
                                msg.role !== "assistant" ||
                                !nextMsg ||
                                nextMsg.role !== "assistant" ||
                                sender !== nextSender;
                              return (
                                <MessageItem
                                  key={msg.id}
                                  message={msg}
                                  showMeta={showMeta}
                                  cwd={
                                    activeThread.cwd ||
                                    settings.defaultCwd ||
                                    defaultCwdRef.current ||
                                    ""
                                  }
                                  onNotice={flashNotice}
                                  onResolvePermission={stableResolvePermission}
                                  onResolveUserQuestion={stableResolveUserQuestion}
                                  onApprovePlan={stableApprovePlan}
                                  onRejectPlan={stableRejectPlan}
                                  onJumpToMessage={handleJumpToMessage}
                                  onReply={startReplyToMessage}
                                />
                              );
                            })}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                  {showScrollToBottom && (
                    <button
                      type="button"
                      className="scroll-to-bottom-btn"
                      onClick={() => scrollFeedToBottom("smooth")}
                      aria-label={t.app.scrollToBottomAriaLabel}
                      title={t.app.scrollToBottomTitle}
                    >
                      <ArrowDown size={15} aria-hidden="true" />
                    </button>
                  )}
                </div>

                <div className="composer-wrap">
                  <div className="composer-dock">
                  {activeAutocompleteKind === "slash" && (
                    <div
                      ref={autocompleteListRef}
                      className="autocomplete-pop"
                      role="listbox"
                      aria-label={t.app.slashCommandsAriaLabel}
                    >
                      <div className="autocomplete-pop-header">
                        {t.app.autocompleteCommandsLabel}
                      </div>
                      {slashMatches.map((cmd, idx) => (
                        <button
                          key={cmd.name}
                          type="button"
                          role="option"
                          aria-selected={idx === autocompleteIndex}
                          className={`autocomplete-item${idx === autocompleteIndex ? " is-active" : ""}`}
                          onMouseEnter={() => setAutocompleteIndex(idx)}
                          onClick={() => {
                            setComposerText(`${cmd.name} `);
                            setAutocompleteDismissed(true);
                            inputRef.current?.focus();
                          }}
                        >
                          <code>{cmd.name}</code>
                          <span className="mono-muted">{cmd.description}</span>
                        </button>
                      ))}
                      {snippetMatches.map((snip, sIdx) => {
                        const idx = slashMatches.length + sIdx;
                        return (
                          <button
                            key={snip.id}
                            type="button"
                            role="option"
                            aria-selected={idx === autocompleteIndex}
                            className={`autocomplete-item${idx === autocompleteIndex ? " is-active" : ""}`}
                            onMouseEnter={() => setAutocompleteIndex(idx)}
                            onClick={() => {
                              setComposerText(snip.content);
                              setAutocompleteDismissed(true);
                              inputRef.current?.focus();
                            }}
                          >
                            <code>{snip.trigger}</code>
                            <span className="mono-muted">{snip.title}</span>
                            <span className="cap-badge">{t.app.snippetBadge}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {activeAutocompleteKind === "path" && (
                    <div
                      ref={autocompleteListRef}
                      className="autocomplete-pop"
                      role="listbox"
                      aria-label={t.app.pathSuggestionsAriaLabel}
                    >
                      <div className="autocomplete-pop-header">
                        {t.app.autocompleteFilesLabel}
                      </div>
                      {pathSuggestions.map((m, idx) => (
                        <button
                          key={m.absolutePath}
                          type="button"
                          role="option"
                          aria-selected={idx === autocompleteIndex}
                          className={`autocomplete-item${idx === autocompleteIndex ? " is-active" : ""}`}
                          onMouseEnter={() => setAutocompleteIndex(idx)}
                          onClick={() => {
                            handleSelectPathSuggestion(m);
                            setAutocompleteDismissed(true);
                          }}
                        >
                          <FolderOpen size={12} aria-hidden="true" />
                          <code>@{m.relativePath}</code>
                        </button>
                      ))}
                    </div>
                  )}

                  {statusNotice && (
                    <div className="composer-notice" role="status">
                      {statusNotice}
                    </div>
                  )}

                  {activeQueue.length > 0 && (
                    <div className="prompt-queue-bar" aria-live="polite">
                      <div className="prompt-queue-head">
                        <span className="prompt-queue-title">
                          {formatMessage(t.app.promptQueueTitle, {
                            count: activeQueue.length,
                          })}
                        </span>
                        <button
                          type="button"
                          className="prompt-queue-clear"
                          onClick={() => clearQueuedPrompts(activeThread.id)}
                        >
                          {t.app.promptQueueClear}
                        </button>
                      </div>
                      <div className="prompt-queue-chips">
                        {activeQueue.map((item) => (
                          <span key={item.id} className="prompt-queue-chip">
                            <span className="prompt-queue-chip-text" title={item.text}>
                              {item.text || `(${item.attachments.length} files)`}
                            </span>
                            <button
                              type="button"
                              className="attachment-remove"
                              aria-label={t.app.promptQueueEditAriaLabel}
                              title={t.app.promptQueueEditAriaLabel}
                              onClick={() => {
                                const taken = takeQueuedPromptForEdit(
                                  activeThread.id,
                                  item.id,
                                );
                                if (!taken) return;
                                setComposerText(taken.text);
                                setAttachments(taken.attachments);
                                if (taken.replyTo !== undefined) {
                                  setReplyTarget(taken.replyTo);
                                }
                                inputRef.current?.focus();
                              }}
                            >
                              <Pencil size={11} aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              className="attachment-remove"
                              aria-label={t.app.promptQueueRemoveAriaLabel}
                              title={t.app.promptQueueRemoveAriaLabel}
                              onClick={() =>
                                removeQueuedPrompt(activeThread.id, item.id)
                              }
                            >
                              <X size={11} aria-hidden="true" />
                            </button>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {activeThread.disconnected && tauriConnected && (
                    <div className="composer-inline-banner is-warning" role="alert">
                      <div className="composer-inline-banner-body">
                        <div className="composer-inline-banner-title">
                          <ShieldAlert size={13} aria-hidden="true" />
                          <span>{t.app.disconnectedBannerTitle}</span>
                        </div>
                        <p className="composer-inline-banner-desc">
                          {formatMessage(t.app.disconnectedBannerDesc, {
                            name: activeHarness?.displayName ?? activeThread.harnessId,
                          })}
                        </p>
                      </div>
                      <div className="composer-inline-banner-actions">
                        <button
                          type="button"
                          className="btn-primary is-compact"
                          onClick={() => void reconnectThread(activeThread.id)}
                        >
                          <RotateCcw size={12} aria-hidden="true" />
                          <span>{t.app.reconnectBtn}</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {activeHarness?.state === "auth_required" &&
                    activeHarness.capabilities.authMethods.some(
                      (m) =>
                        (m.kind === "terminal-auth" || Boolean(m.command)) &&
                        Boolean(m.command?.trim()),
                    ) &&
                    tauriConnected && (
                      <div className="composer-inline-banner" role="status">
                        <span className="composer-inline-banner-text">
                          <Terminal size={13} aria-hidden="true" />
                          <span>
                            {formatMessage(t.app.authRequiredBannerText, {
                              name: activeHarness.displayName,
                            })}
                          </span>
                        </span>
                        <button
                          type="button"
                          className="btn-primary is-compact"
                          onClick={() => {
                            const authCwd =
                              activeThread.cwd || settings.defaultCwd || undefined;
                            void ipc
                              .launchTerminalAuth(activeHarness.id, authCwd)
                              .then((cmd) => {
                                setWaitingChatAuthHarness({
                                  id: activeHarness.id,
                                  cwd: authCwd,
                                  startedAt: Date.now(),
                                });
                                flashNotice(
                                  formatMessage(t.settings.harnesses.terminalAuthLaunched, {
                                    command: cmd,
                                  }),
                                );
                              })
                              .catch((err) => flashNotice(formatIpcError(err)));
                          }}
                        >
                          <Terminal size={12} aria-hidden="true" />
                          <span>{t.settings.harnesses.signInInTerminal}</span>
                        </button>
                      </div>
                    )}

                  {opencodeBootstrapCheck &&
                    !opencodeBootstrapCheck.ok &&
                    opencodeBootstrapCheck.fallbackAvailable &&
                    !fallbackBannerDismissed &&
                    activeThread.harnessId === "opencode" &&
                    tauriConnected && (
                      <div className="composer-inline-banner is-warning" role="status">
                        <div className="composer-inline-banner-body">
                          <div className="composer-inline-banner-title">
                            <ShieldAlert size={13} aria-hidden="true" />
                            <span>{t.app.opencodeFallbackBannerTitle}</span>
                          </div>
                          <p className="composer-inline-banner-desc">
                            {formatMessage(t.app.opencodeFallbackBannerDesc, {
                              ids: opencodeBootstrapCheck.missingProviderIds.join(", "),
                            })}
                          </p>
                        </div>
                        <div className="composer-inline-banner-actions">
                          {opencodeFallbackStatus.active ? (
                            <button
                              type="button"
                              className="btn-secondary is-compact"
                              onClick={() => void handleRevertOpencodeFallback()}
                            >
                              <RotateCcw size={12} aria-hidden="true" />
                              <span>{t.app.opencodeFallbackRevertBtn}</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="btn-primary is-compact"
                              onClick={() => void handleApplyOpencodeFallback()}
                            >
                              <span>{t.app.opencodeFallbackEnableBtn}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            className="attachment-remove"
                            aria-label={t.common.close}
                            onClick={() => setFallbackBannerDismissed(true)}
                          >
                            <X size={13} aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    )}

                  {pendingImageGuard && (
                    <div className="secret-guard-banner" role="alert">
                      <div className="secret-guard-head">
                        <ShieldAlert size={14} aria-hidden="true" />
                        <strong>{t.app.imageGuardTitle}</strong>
                        <span className="secret-guard-subtitle">
                          {t.app.imageGuardDesc}
                        </span>
                      </div>
                      <div className="secret-guard-actions">
                        <button
                          type="button"
                          className="btn-primary is-compact"
                          onClick={() => {
                            const filtered = attachments.filter((a) => a.kind !== "image");
                            setAttachments(filtered);
                            setPendingImageGuard(false);
                            runSecretGuardAndSubmit(filtered);
                          }}
                        >
                          {t.app.imageGuardRemoveAndSend}
                        </button>
                        <button
                          type="button"
                          className="btn-secondary is-compact"
                          onClick={() => {
                            setPendingImageGuard(false);
                            runSecretGuardAndSubmit();
                          }}
                        >
                          {t.app.imageGuardSendAnyway}
                        </button>
                        <button
                          type="button"
                          className="btn-secondary is-compact"
                          onClick={() => {
                            setPendingImageGuard(false);
                            inputRef.current?.focus();
                          }}
                        >
                          {t.common.cancel}
                        </button>
                      </div>
                    </div>
                  )}

                  {pendingSecretGuard && (() => {
                    const allFindings: Array<{ label: string; preview: string }> = [
                      ...pendingSecretGuard.textFindings.map((f) => ({
                        label: f.rule,
                        preview: f.preview,
                      })),
                      ...pendingSecretGuard.attachmentFindings.flatMap((a) =>
                        a.findings.map((f) => ({
                          label: `${a.name} · ${f.rule}`,
                          preview: f.preview,
                        })),
                      ),
                    ];
                    const visibleChips = allFindings.slice(0, 4);
                    const extraCount = Math.max(0, allFindings.length - visibleChips.length);
                    return (
                      <div className="secret-guard-banner" role="alert">
                        <div className="secret-guard-head">
                          <ShieldAlert size={14} aria-hidden="true" />
                          <strong>
                            {formatMessage(t.app.secretGuardTitle, {
                              count: allFindings.length,
                            })}
                          </strong>
                          <span className="secret-guard-subtitle">
                            {t.app.secretGuardSubtitle}
                          </span>
                        </div>
                        <div className="secret-guard-chips">
                          {visibleChips.map((chip, idx) => (
                            <span key={`${chip.label}-${idx}`} className="secret-guard-chip">
                              <span>{chip.label}:</span> <code>{chip.preview}</code>
                            </span>
                          ))}
                          {extraCount > 0 && (
                            <span className="secret-guard-chip is-more">
                              {formatMessage(t.app.secretGuardMoreCount, {
                                count: extraCount,
                              })}
                            </span>
                          )}
                        </div>
                        <div className="secret-guard-actions">
                          <button
                            type="button"
                            className="btn-primary is-compact"
                            onClick={handleRedactAndSend}
                          >
                            {t.app.secretGuardRedactAndSend}
                          </button>
                          <button
                            type="button"
                            className="btn-secondary is-compact"
                            onClick={() => {
                              setPendingSecretGuard(null);
                              submitPrompt();
                            }}
                          >
                            {t.app.secretGuardSendAnyway}
                          </button>
                          <button
                            type="button"
                            className="btn-secondary is-compact"
                            onClick={() => {
                              setPendingSecretGuard(null);
                              inputRef.current?.focus();
                            }}
                          >
                            {t.common.cancel}
                          </button>
                        </div>
                      </div>
                    );
                  })()}

                  {attachments.length > 0 && (
                    <div className="attachments-bar" aria-label={t.app.attachmentsAriaLabel}>
                      {attachments.map((file) => (
                        <span key={file.id} className="attachment-chip">
                          {file.kind === "image" && (file.thumbnailDataUrl || file.dataUrl) ? (
                            <img
                              src={file.thumbnailDataUrl ?? file.dataUrl}
                              alt=""
                              className="attachment-chip-thumb"
                            />
                          ) : (
                            <AttachmentFileIcon
                              name={file.name}
                              kind={file.kind}
                              mimeType={file.mimeType}
                              size={13}
                              className="attachment-chip-icon"
                            />
                          )}
                          <span
                            className="attachment-name"
                            title={
                              file.kind === "file_ref"
                                ? formatMessage(t.app.fileRefTitle, {
                                    path: file.relativePath ?? file.name,
                                  })
                                : file.name
                            }
                          >
                            {file.kind === "file_ref"
                              ? file.relativePath ?? file.name
                              : file.name}
                          </span>
                          <button
                            type="button"
                            className="attachment-remove"
                            aria-label={formatMessage(t.app.removeAttachmentAriaLabel, {
                              name: file.name,
                            })}
                            onClick={() => handleRemoveAttachment(file.id)}
                          >
                            <X size={12} aria-hidden="true" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}

                  <form className="composer-card" onSubmit={handleComposerSubmit}>
                    {replyTarget && (
                      <div
                        className="composer-reply-bar"
                        role="status"
                        aria-label={t.app.replyingBarAriaLabel}
                      >
                        <div className="composer-reply-content">
                          <span className="composer-reply-head">
                            <Reply size={12} aria-hidden="true" />
                            <span>
                              {formatMessage(t.app.replyingTo, {
                                author:
                                  replyTarget.role === "assistant"
                                    ? t.common.agent
                                    : t.common.you,
                              })}
                            </span>
                          </span>
                          <span className="composer-reply-excerpt">{replyTarget.excerpt}</span>
                        </div>
                        <button
                          type="button"
                          className="attachment-remove"
                          aria-label={t.app.cancelReplyAriaLabel}
                          onClick={() => setReplyTarget(null)}
                        >
                          <X size={13} aria-hidden="true" />
                        </button>
                      </div>
                    )}
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      hidden
                      onChange={handleFileChange}
                      aria-hidden="true"
                    />
                    <textarea
                      ref={inputRef}
                      rows={1}
                      className="composer-input"
                      placeholder={t.app.composerPlaceholder}
                      value={composerText}
                      onChange={(e) => setComposerText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.nativeEvent.isComposing) return;
                        if (activeAutocompleteKind !== null) {
                          const listLen =
                            activeAutocompleteKind === "slash"
                              ? slashMatches.length + snippetMatches.length
                              : pathSuggestions.length;
                          if (listLen > 0) {
                            if (e.key === "ArrowDown") {
                              e.preventDefault();
                              autocompleteScrollNeededRef.current = true;
                              setAutocompleteIndex((prev) => (prev + 1) % listLen);
                              return;
                            }
                            if (e.key === "ArrowUp") {
                              e.preventDefault();
                              autocompleteScrollNeededRef.current = true;
                              setAutocompleteIndex((prev) => (prev - 1 + listLen) % listLen);
                              return;
                            }
                            if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
                              e.preventDefault();
                              const safeIdx = Math.min(autocompleteIndex, listLen - 1);
                              if (activeAutocompleteKind === "slash") {
                                if (safeIdx < slashMatches.length) {
                                  const cmd = slashMatches[safeIdx];
                                  if (cmd) {
                                    setComposerText(`${cmd.name} `);
                                    setAutocompleteDismissed(true);
                                  }
                                } else {
                                  const snip = snippetMatches[safeIdx - slashMatches.length];
                                  if (snip) {
                                    setComposerText(snip.content);
                                    setAutocompleteDismissed(true);
                                  }
                                }
                              } else {
                                const match = pathSuggestions[safeIdx];
                                if (match) {
                                  handleSelectPathSuggestion(match);
                                  setAutocompleteDismissed(true);
                                }
                              }
                              return;
                            }
                            if (e.key === "Escape") {
                              e.preventDefault();
                              e.stopPropagation();
                              setAutocompleteDismissed(true);
                              return;
                            }
                          }
                        }
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          e.currentTarget.form?.requestSubmit();
                          return;
                        }
                        if (e.key === "Enter" && e.shiftKey) {
                          const el = e.currentTarget;
                          const result = handleListNewline(
                            composerText,
                            el.selectionStart,
                            el.selectionEnd,
                          );
                          if (result) {
                            e.preventDefault();
                            applyComposerEdit(result);
                          }
                          return;
                        }
                        if (e.key === " " && !e.ctrlKey && !e.metaKey && !e.altKey) {
                          const el = e.currentTarget;
                          const result = handleListSpaceShortcut(
                            composerText,
                            el.selectionStart,
                            el.selectionEnd,
                          );
                          if (result) {
                            e.preventDefault();
                            applyComposerEdit(result);
                          }
                          return;
                        }
                        if (e.key === "Backspace" && !e.ctrlKey && !e.metaKey && !e.altKey) {
                          const el = e.currentTarget;
                          const result = handleListBackspace(
                            composerText,
                            el.selectionStart,
                            el.selectionEnd,
                          );
                          if (result) {
                            e.preventDefault();
                            applyComposerEdit(result);
                          }
                          return;
                        }
                        if (e.key === "Tab") {
                          const el = e.currentTarget;
                          const result = handleListIndent(
                            composerText,
                            el.selectionStart,
                            el.selectionEnd,
                            e.shiftKey,
                          );
                          if (result) {
                            e.preventDefault();
                            applyComposerEdit(result);
                          }
                        }
                      }}
                      onPaste={handlePaste}
                      aria-label={t.app.composerAriaLabel}
                    />
                    <div className="composer-toolbar">
                      <div className="composer-toolbar-left">
                        <button
                          type="button"
                          className="composer-icon-btn"
                          aria-label={t.app.attachFileAriaLabel}
                          title={t.app.attachFileTitle}
                          onClick={() => fileInputRef.current?.click()}
                        >
                          <Plus size={16} aria-hidden="true" />
                        </button>

                        <button
                          type="button"
                          className={`composer-icon-btn${activeThread.screenCaptureEnabled ? " is-active" : ""}`}
                          aria-label={
                            activeThread.screenCaptureEnabled
                              ? t.app.screenCaptureDisableAriaLabel
                              : t.app.screenCaptureEnableAriaLabel
                          }
                          aria-pressed={Boolean(activeThread.screenCaptureEnabled)}
                          title={
                            activeThread.screenCaptureEnabled
                              ? t.app.screenCaptureActiveTitle
                              : t.app.screenCaptureEnableTitle
                          }
                          onClick={() => {
                            const next = !activeThread.screenCaptureEnabled;
                            const threadId = activeThread.id;
                            setHistory((prev) =>
                              prev.map((s) =>
                                s.id === threadId
                                  ? { ...s, screenCaptureEnabled: next }
                                  : s,
                              ),
                            );
                            if (tauriConnected) {
                              void ipc
                                .setChatScreenCapture(threadId, next)
                                .catch(() => undefined);
                            }
                            flashNotice(
                              next
                                ? t.app.screenCaptureEnabledNotice
                                : t.app.screenCaptureDisabledNotice,
                            );
                          }}
                        >
                          {activeThread.screenCaptureEnabled ? (
                            <Monitor size={15} aria-hidden="true" />
                          ) : (
                            <MonitorOff size={15} aria-hidden="true" />
                          )}
                        </button>

                        <button
                          type="button"
                          className="composer-icon-btn"
                          disabled={!tauriConnected || isCapturingRegion}
                          aria-label={t.app.captureRegionAriaLabel}
                          title={t.app.captureRegionTitle}
                          onClick={() => void handleCaptureRegion()}
                        >
                          {isCapturingRegion ? (
                            <Loader2
                              size={15}
                              className="composer-ptt-spin"
                              aria-hidden="true"
                            />
                          ) : (
                            <Crop size={15} aria-hidden="true" />
                          )}
                        </button>

                        {sttConfig.backend !== "disabled" && (
                          <>
                            <button
                              type="button"
                              className={`composer-icon-btn${pttState === "recording" ? " is-recording" : ""}`}
                              disabled={pttState === "transcribing"}
                              aria-pressed={pttState === "recording"}
                              aria-label={
                                pttState === "recording"
                                  ? t.app.pttStopAriaLabel
                                  : pttState === "transcribing"
                                    ? t.app.pttTranscribingLabel
                                    : t.app.pttStartAriaLabel
                              }
                              title={
                                pttState === "recording"
                                  ? t.app.pttStopTitle
                                  : pttState === "transcribing"
                                    ? t.app.pttTranscribingLabel
                                    : t.app.pttStartTitle
                              }
                              onPointerDown={(e) => {
                                if (e.button !== 0 || pttState !== "idle") return;
                                try {
                                  e.currentTarget.setPointerCapture(e.pointerId);
                                } catch {
                                  // Ignore if pointer capture is unavailable.
                                }
                                pttPressStartRef.current = Date.now();
                                pttSuppressNextClickRef.current = true;
                                void handleStartPtt();
                              }}
                              onPointerUp={(e) => {
                                if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
                                  e.currentTarget.releasePointerCapture(e.pointerId);
                                }
                                if (pttPressStartRef.current === null) return;
                                const heldMs = Date.now() - pttPressStartRef.current;
                                pttPressStartRef.current = null;
                                if (heldMs >= 300 && pttStateRef.current === "recording") {
                                  void handleStopPtt();
                                }
                              }}
                              onPointerCancel={(e) => {
                                if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
                                  e.currentTarget.releasePointerCapture(e.pointerId);
                                }
                                const startedAt = pttPressStartRef.current;
                                pttPressStartRef.current = null;
                                if (
                                  startedAt !== null &&
                                  Date.now() - startedAt >= 300 &&
                                  pttStateRef.current === "recording"
                                ) {
                                  void handleStopPtt();
                                }
                              }}
                              onClick={() => {
                                if (pttSuppressNextClickRef.current) {
                                  pttSuppressNextClickRef.current = false;
                                  return;
                                }
                                if (pttState === "recording") {
                                  void handleStopPtt();
                                } else if (pttState === "idle") {
                                  void handleStartPtt();
                                }
                              }}
                            >
                              {pttState === "transcribing" ? (
                                <Loader2
                                  size={15}
                                  className="composer-ptt-spin"
                                  aria-hidden="true"
                                />
                              ) : (
                                <Mic size={15} aria-hidden="true" />
                              )}
                            </button>
                            {pttState === "recording" && (
                              <button
                                type="button"
                                className="composer-icon-btn composer-ptt-cancel"
                                aria-label={t.app.pttCancelAriaLabel}
                                title={t.app.pttCancelAriaLabel}
                                onClick={() => void handleCancelPtt()}
                              >
                                <X size={13} aria-hidden="true" />
                              </button>
                            )}
                          </>
                        )}

                        <span className="composer-toolbar-divider" aria-hidden="true" />

                        {(activeThread.configOptions ?? []).length > 0 ? (
                          <div className="composer-selectors">
                            {(activeThread.configOptions ?? []).map((opt) => {
                              const isModel =
                                opt.category === "model" || opt.id === "model";
                              return (
                                <div key={opt.id} className="composer-select-wrap">
                                  {isModel && (
                                    <Sparkles
                                      size={13}
                                      aria-hidden="true"
                                      className="composer-model-icon"
                                    />
                                  )}
                                  <CustomSelect
                                    className={`composer-select${isModel ? " is-model" : ""}`}
                                    menuClassName="mono"
                                    ariaLabel={opt.label}
                                    value={opt.currentValue}
                                    options={opt.options}
                                    onChange={(nextValue) =>
                                      void handleConfigOptionChange(opt.id, nextValue)
                                    }
                                  />
                                </div>
                              );
                            })}
                            {activeThread.harnessId === ORCHESTRATOR_HARNESS_ID && (
                              <button
                                type="button"
                                className="composer-orch-pair-btn"
                                title={t.orchestrator.configureTitle}
                                aria-label={t.orchestrator.configureAriaLabel}
                                onClick={() => setOrchestratorModalOpen(true)}
                              >
                                <Settings size={11} aria-hidden="true" />
                                <span>
                                  {isOrchestratorConfigured(orchestratorConfig)
                                    ? formatOrchestratorPairLabel(orchestratorConfig)
                                    : t.orchestrator.settingsConfigureButton}
                                </span>
                              </button>
                            )}
                            {tauriConnected &&
                              activeThread.harnessId !== ORCHESTRATOR_HARNESS_ID &&
                              activeThread.modelId && (
                              <button
                                type="button"
                                className={`composer-icon-btn${isCurrentFavorite ? " is-active" : ""}`}
                                aria-pressed={isCurrentFavorite}
                                aria-label={
                                  isCurrentFavorite
                                    ? t.app.favoriteUnpinTitle
                                    : t.app.favoritePinTitle
                                }
                                title={
                                  isCurrentFavorite
                                    ? t.app.favoriteUnpinTitle
                                    : t.app.favoritePinTitle
                                }
                                onClick={() => void handleToggleCurrentFavorite()}
                              >
                                <Star size={13} aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        ) : (
                          tauriConnected &&
                          activeThread.harnessId !== ORCHESTRATOR_HARNESS_ID &&
                          activeHarness?.available &&
                          !activeLiveSessionId && (
                            <button
                              type="button"
                              className="composer-connect-btn"
                              disabled={isPreconnecting}
                              onClick={() => void handlePreconnectSession()}
                            >
                              <Plug size={12} aria-hidden="true" />
                              <span>
                                {isPreconnecting
                                  ? t.app.loadingOptions
                                  : t.app.selectModel}
                              </span>
                            </button>
                          )
                        )}
                      </div>

                      <div className="composer-toolbar-right">
                        {activeThread.isRunning &&
                          (composerText.trim().length > 0 || attachments.length > 0) && (
                            <button
                              type="submit"
                              className="composer-icon-btn"
                              aria-label={t.app.queuePromptTitle}
                              title={t.app.queuePromptTitle}
                            >
                              <ListPlus size={15} aria-hidden="true" />
                            </button>
                          )}
                        {activeThread.isRunning &&
                        (activeLiveSessionId ||
                          activeThread.harnessId === ORCHESTRATOR_HARNESS_ID) ? (
                          <button
                            type="button"
                            className="composer-stop-btn"
                            aria-label={t.app.stopGenerationAriaLabel}
                            onClick={() => void handleCancelActivePrompt()}
                            title={t.app.stopGenerationTitle}
                          >
                            <Square size={12} aria-hidden="true" />
                          </button>
                        ) : (
                          <button
                            type="submit"
                            className="composer-send-btn"
                            aria-label={t.app.sendMessageAriaLabel}
                            title={t.app.sendMessageTitle}
                            disabled={
                              activeThread.isRunning ||
                              (!composerText.trim() && attachments.length === 0)
                            }
                          >
                            <ArrowRight size={15} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>
                  </form>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <>
              {contentSuspended && (
                <div
                  className="settings-deferred-placeholder"
                  role="status"
                  aria-label={t.app.loadingSettingsAriaLabel}
                >
                  <span className="roomie-panel-spinner" aria-hidden="true" />
                </div>
              )}
              {hasSettledOpenOnce && (
                <div
                  className={`settings-deferred-host${
                    contentSuspended ? " is-deferred-hidden" : " is-deferred-revealed"
                  }`}
                >
                  <Suspense
                    fallback={
                      <div
                        className="settings-deferred-placeholder"
                        role="status"
                        aria-label={t.app.loadingSettingsAriaLabel}
                      >
                        <span className="roomie-panel-spinner" aria-hidden="true" />
                      </div>
                    }
                  >
                    <SettingsPanel
              ref={settingsPanelRef}
              settings={settings}
              sidebarOpen={sidebarOpen}
              sttConfig={sttConfig}
              sttHasApiKey={sttHasApiKey}
              activeHarnessId={activeThread.harnessId}
              opencodeDbPath={opencodeDbPath}
              opencodeBootstrapCheck={opencodeBootstrapCheck}
              opencodeFallbackStatus={opencodeFallbackStatus}
              harnesses={orderedHarnesses}
              customAdapters={customAdapters}
              orchestratorConfig={orchestratorConfig}
              providers={providers}
              mcpServers={mcpServers}
              skillsOverview={skillsOverview}
              snippets={snippets}
              permissionRules={permissionRules}
              mascotsOverview={mascotsOverview}
              isNormalWindow={isNormalWindow}
              supportsAnchoredDrawer={Boolean(drawerState.supportsAnchoredDrawer)}
              onUpdate={(patch) => handleSettingsUpdate(patch)}
              onUpdateOrchestratorConfig={handleUpdateOrchestratorConfig}
              onOpenOrchestratorConfig={() => setOrchestratorModalOpen(true)}
              onUpdateSttConfig={handleUpdateSttConfig}
              onSetSttApiKey={handleSetSttApiKey}
              onDeleteSttApiKey={handleDeleteSttApiKey}
              onInitializeHarness={handleInitializeHarness}
              onSaveCustomAdapter={handleSaveCustomAdapter}
              onDeleteCustomAdapter={handleDeleteCustomAdapter}
              onApplyOpencodeFallback={handleApplyOpencodeFallback}
              onRevertOpencodeFallback={handleRevertOpencodeFallback}
              onAddProvider={handleAddProvider}
              onRefreshProviderModels={handleRefreshProviderModels}
              onSetProviderModelsEnabled={handleSetProviderModelsEnabled}
              onDeleteProvider={handleDeleteProvider}
              onSaveMcpServer={handleSaveMcpServer}
              onSetMcpServerEnabled={handleSetMcpServerEnabled}
              onDeleteMcpServer={handleDeleteMcpServer}
              onRefreshSkills={handleRefreshSkills}
              onSetSkillEnabled={handleSetSkillEnabled}
              onAddSkillDir={handleAddSkillDir}
              onRemoveSkillDir={handleRemoveSkillDir}
              onDeleteSkill={handleDeleteSkill}
              onSaveSnippet={handleSaveSnippet}
              onDeleteSnippet={handleDeleteSnippet}
              onDeletePermissionRule={handleDeletePermissionRule}
              onClearPermissionRules={handleClearPermissionRules}
              onRefreshMascots={handleRefreshMascots}
              onSelectMascot={handleSelectMascot}
              onSaveMascot={handleSaveMascot}
              onDeleteMascot={handleDeleteMascot}
            />
                  </Suspense>
                </div>
              )}
            </>
          )}

          {isDragging && (
            <div className="drop-overlay" aria-hidden="true">
              {t.app.dropFilesOverlay}
            </div>
          )}

          {!isNormalWindow && (
            <div
              role="separator"
              aria-orientation="horizontal"
              aria-label={t.app.resizeBottomAriaLabel}
              className={`drawer-resize-handle${resizeSide === "bottom" ? " is-resizing" : ""}`}
              onPointerDown={(e) => handleResizeStart(e, "bottom")}
              onPointerMove={handleResizeMove}
              onPointerUp={handleResizeEnd}
              onPointerCancel={handleResizeEnd}
            />
          )}
        </section>
        </DrawerSurfaceContext.Provider>
        {!isNormalWindow && (
          <>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label={t.app.resizeLeftAriaLabel}
              className={`drawer-resize-edge left${resizeSide === "left" ? " is-resizing" : ""}`}
              onPointerDown={(e) => handleResizeStart(e, "left")}
              onPointerMove={handleResizeMove}
              onPointerUp={handleResizeEnd}
              onPointerCancel={handleResizeEnd}
            />
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label={t.app.resizeRightAriaLabel}
              className={`drawer-resize-edge right${resizeSide === "right" ? " is-resizing" : ""}`}
              onPointerDown={(e) => handleResizeStart(e, "right")}
              onPointerMove={handleResizeMove}
              onPointerUp={handleResizeEnd}
              onPointerCancel={handleResizeEnd}
            />
          </>
        )}
      </div>

      {commandPaletteOpen && (
        <Suspense fallback={null}>
          <CommandPaletteModal
            items={paletteItems}
            onClose={() => setCommandPaletteOpen(false)}
          />
        </Suspense>
      )}
      {handoffState && (
        <Suspense fallback={null}>
        <HandoffModal
          plan={handoffState.plan}
          hasLiveSession={handoffState.hasLiveSession}
          onClose={() => setHandoffState(null)}
          onOpenTerminal={() => {
            const { harnessId, sessionId, cwd } = handoffState.plan;
            void ipc
              .openInTerminal(harnessId, sessionId, cwd)
              .then(() => {
                const threadId = liveToThreadRef.current[sessionId];
                if (threadId) {
                  delete acpSessionIdsRef.current[threadId];
                }
                delete liveToThreadRef.current[sessionId];
                flashNotice(t.app.handoffTerminalStartedNotice);
                setHandoffState(null);
              })
              .catch((err) => {
                flashNotice(formatIpcError(err));
              });
          }}
          onOpenIde={() => {
            const liveId = acpSessionIdsRef.current[activeThread.id];
            void ipc
              .openInIde(handoffState.plan.cwd, undefined, undefined, liveId)
              .then(() => {
                if (liveId) {
                  if (acpSessionIdsRef.current[activeThread.id] === liveId) {
                    delete acpSessionIdsRef.current[activeThread.id];
                  }
                  delete liveToThreadRef.current[liveId];
                }
                flashNotice(t.app.handoffIdeOpenedNotice);
                setHandoffState(null);
              })
              .catch((err) => {
                flashNotice(formatIpcError(err));
              });
          }}
        />
        </Suspense>
      )}
      {pendingSkillDeletes[0] && (
        <Suspense fallback={null}>
        <SkillDeleteModal
          name={pendingSkillDeletes[0].name}
          id={pendingSkillDeletes[0].id}
          description={pendingSkillDeletes[0].description}
          source={pendingSkillDeletes[0].source}
          requestedByAgent
          busy={resolvingSkillDelete}
          onCancel={() =>
            void handleResolveSkillDeleteRequest(
              pendingSkillDeletes[0].requestId,
              false,
            )
          }
          onConfirm={() =>
            void handleResolveSkillDeleteRequest(
              pendingSkillDeletes[0].requestId,
              true,
            )
          }
        />
        </Suspense>
      )}
      {pendingMcpDeletes[0] && (
        <Suspense fallback={null}>
        <McpDeleteModal
          id={pendingMcpDeletes[0].id}
          transport={pendingMcpDeletes[0].transport}
          enabled={pendingMcpDeletes[0].enabled}
          detail={pendingMcpDeletes[0].detail}
          requestedByAgent
          busy={resolvingMcpDelete}
          onCancel={() =>
            void handleResolveMcpDeleteRequest(
              pendingMcpDeletes[0].requestId,
              false,
            )
          }
          onConfirm={() =>
            void handleResolveMcpDeleteRequest(
              pendingMcpDeletes[0].requestId,
              true,
            )
          }
        />
        </Suspense>
      )}
      {pendingMcpSaves[0] && (
        <Suspense fallback={null}>
        <McpSaveModal
          request={pendingMcpSaves[0]}
          busy={resolvingMcpSave}
          onCancel={() =>
            void handleResolveMcpSaveRequest(
              pendingMcpSaves[0].requestId,
              false,
            )
          }
          onConfirm={() =>
            void handleResolveMcpSaveRequest(
              pendingMcpSaves[0].requestId,
              true,
            )
          }
        />
        </Suspense>
      )}
      {pendingMascotDeletes[0] && (
        <Suspense fallback={null}>
        <MascotDeleteModal
          id={pendingMascotDeletes[0].id}
          name={pendingMascotDeletes[0].name}
          description={pendingMascotDeletes[0].description}
          mascot={
            mascotsOverview.mascots.find(
              (m) => m.id === pendingMascotDeletes[0].id,
            ) ?? null
          }
          harnessId={activeThread.harnessId}
          isActive={pendingMascotDeletes[0].active}
          requestedByAgent
          busy={resolvingMascotDelete}
          onCancel={() =>
            void handleResolveMascotDeleteRequest(
              pendingMascotDeletes[0].requestId,
              false,
            )
          }
          onConfirm={() =>
            void handleResolveMascotDeleteRequest(
              pendingMascotDeletes[0].requestId,
              true,
            )
          }
        />
        </Suspense>
      )}
      {orchestratorModalOpen && (
        <Suspense fallback={null}>
          <OrchestratorConfigModal
            config={orchestratorConfig}
            harnesses={orderedHarnesses}
            cwd={activeThread.cwd || settings.defaultCwd || defaultCwdRef.current || ""}
            onClose={() => setOrchestratorModalOpen(false)}
            onSave={handleUpdateOrchestratorConfig}
          />
        </Suspense>
      )}
      {contextMenu && drawerState.isOpen && !drawerState.isFullscreenSuppressed && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenu.items}
          onClose={closeContextMenu}
        />
      )}
      <TooltipOverlay />
    </I18nProvider>
  );
}

export default App;
