import {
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
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  Bug,
  ChevronUp,
  ClipboardPaste,
  Compass,
  Copy,
  ExternalLink,
  FolderOpen,
  GitCompare,
  Link2,
  ListChecks,
  Loader2,
  MessageSquare,
  Mic,
  Monitor,
  MonitorOff,
  PanelLeft,
  Pin,
  Plug,
  Plus,
  Quote,
  Reply,
  Scissors,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Square,
  TextSelect,
  X,
} from "lucide-react";
import {
  BitMascot,
  resolveBitMascotState,
  type BitMascotEmotion,
} from "@/components/BitMascot";
import { extractLastMascotEmotion } from "@/lib/mascotEmotion";
import { CollapsedHandle } from "@/components/CollapsedHandle";
import { ContextMenu, type ContextMenuEntry } from "@/components/ContextMenu";
import { CustomSelect } from "@/components/CustomSelect";
import { HandoffModal } from "@/components/HandoffModal";
import { MascotDeleteModal } from "@/components/MascotDeleteModal";
import { McpDeleteModal } from "@/components/McpDeleteModal";
import { McpSaveModal } from "@/components/McpSaveModal";
import { SkillDeleteModal } from "@/components/SkillDeleteModal";
import {
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  WorkspaceSidebar,
} from "@/components/WorkspaceSidebar";
import {
  AttachmentFileIcon,
} from "@/components/MessageAttachments";
import { MessageItem } from "@/components/MessageItem";
import {
  createImageThumbnailDataUrl,
  getAttachmentFallbackSummary,
  inferMimeTypeFromName,
  isImageFileName,
  MAX_PERSISTED_PREVIEW_CHARS,
  resolveMessageDisplay,
} from "@/lib/attachments";
import {
  SettingsPanel,
  type SettingsPanelHandle,
} from "@/components/SettingsPanel";
import { TooltipOverlay } from "@/components/TooltipOverlay";
import {
  handleListBackspace,
  handleListIndent,
  handleListNewline,
  handleListSpaceShortcut,
  normalizeBulletsForMarkdown,
  type ComposerEditResult,
} from "@/lib/composerList";
import {
  DEFAULT_LANGUAGE,
  formatMessage,
  getTranslations,
  I18nProvider,
  LOCALE_BY_LANGUAGE,
} from "@/lib/i18n";
import {
  DEFAULT_DRAWER_SETTINGS,
  DEFAULT_DRAWER_STATE,
  formatIpcError,
  ipc,
  isTauriRuntime,
} from "@/lib/ipc";
import type {
  AttachedFileItem,
  AvailableCommand,
  ChatMessage,
  ConfigOption,
  ContentBlock,
  CreateSessionResponse,
  CustomProviderConfig,
  MascotDefinition,
  MascotDeleteRequest,
  MascotsOverview,
  McpDeleteRequest,
  McpSaveRequest,
  DrawerActivityStatus,
  DrawerSettings,
  DrawerState,
  DrawerTab,
  HandoffPlan,
  HarnessDescriptor,
  HistoryItem,
  HistorySearchHit,
  Language,
  McpServerConfig,
  MessageAttachment,
  PathMatch,
  PermissionDecision,
  PermissionProfile,
  ReplyQuote,
  SaveProviderResponse,
  SkillDeleteRequest,
  SttConfig,
  SkillsOverview,
  ToolCallRecord,
  UserQuestionResponse,
} from "@/types";

const PERMISSION_LABEL: Record<PermissionProfile, string> = {
  ask: "Ask",
  auto_edit: "Auto-Edit",
  full_auto: "Full-Auto",
};

const MIN_WIDTH_PERCENT = 35;
const MAX_WIDTH_PERCENT = 70;
const MIN_DRAWER_WIDTH_PX = 640;

function clampWidthPercent(value: number): number {
  return Math.min(MAX_WIDTH_PERCENT, Math.max(MIN_WIDTH_PERCENT, Math.round(value)));
}

const NEXT_PROFILE: Record<PermissionProfile, PermissionProfile> = {
  ask: "auto_edit",
  auto_edit: "full_auto",
  full_auto: "ask",
};

function mergeBackendDrawerState(prev: DrawerState, next: DrawerState): DrawerState {
  return {
    ...next,
    status: prev.status,
    pendingApprovals: prev.pendingApprovals,
  };
}

function applyTheme(mode: DrawerSettings["theme"]): void {
  const root = document.documentElement;
  if (mode === "system") {
    const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    root.classList.toggle("dark", prefersDark);
    return;
  }
  root.classList.toggle("dark", mode === "dark");
}

function nowTime(language: Language = DEFAULT_LANGUAGE): string {
  return new Date().toLocaleTimeString(LOCALE_BY_LANGUAGE[language], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function createEmptySession(
  harnessId: string,
  cwd: string,
  language: Language = DEFAULT_LANGUAGE,
): HistoryItem {
  const { app } = getTranslations(language);
  return {
    id: `session-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    group: "Oggi",
    title: app.newSessionTitle,
    meta: formatMessage(app.newSessionMeta, { harness: harnessId }),
    harnessId,
    modelId: "",
    cwd,
    configOptions: [],
    availableCommands: [],
    messages: [],
  };
}

function summarizeTitle(text: string, language: Language = DEFAULT_LANGUAGE): string {
  const singleLine = text.replace(/\s+/g, " ").trim();
  if (!singleLine) return getTranslations(language).app.newSessionTitle;
  return singleLine.length > 44 ? `${singleLine.slice(0, 44)}…` : singleLine;
}

const MAX_CONTEXT_HANDOFF_CHARS = 12000;
const MAX_SINGLE_MESSAGE_CHARS = 3000;

/**
 * Costruisce un estratto compatto dello storico conversazionale da iniettare
 * una sola volta quando si cambia harness o quando `session/resume` fallisce.
 */
function buildConversationContextHint(messages: ChatMessage[]): string | null {
  const usable = messages
    .filter((m) => !m.streaming && !m.error)
    .map((m) => {
      const display = resolveMessageDisplay(m);
      const summary = getAttachmentFallbackSummary(display.attachments, "Attachments");
      const combined = [display.text.trim(), summary].filter(Boolean).join("\n");
      return { role: m.role, body: combined };
    })
    .filter((m) => m.body.length > 0);
  if (usable.length === 0) return null;

  const chunks: string[] = [];
  let totalChars = 0;

  for (let i = usable.length - 1; i >= 0; i -= 1) {
    const m = usable[i];
    const roleLabel = m.role === "user" ? "User" : "Assistant";
    let body = m.body;
    if (body.length > MAX_SINGLE_MESSAGE_CHARS) {
      body = `${body.slice(0, MAX_SINGLE_MESSAGE_CHARS)}\n[...truncated...]`;
    }
    const entry = `${roleLabel}: ${body}`;
    if (totalChars + entry.length > MAX_CONTEXT_HANDOFF_CHARS && chunks.length > 0) {
      break;
    }
    chunks.push(entry);
    totalChars += entry.length;
  }

  chunks.reverse();
  return [
    "[Previous conversation context from roomie — this session was restored on a new session or different harness. Continue seamlessly from here:]",
    "",
    chunks.join("\n\n"),
    "",
    "[End of previous context]",
  ].join("\n");
}

function findLastStreamingIndex(messages: ChatMessage[]): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "assistant" && messages[i].streaming) {
      return i;
    }
  }
  return -1;
}

function upsertToolCall(
  list: ToolCallRecord[] | undefined,
  incoming: ToolCallRecord,
): ToolCallRecord[] {
  const current = list ?? [];
  const idx = current.findIndex((t) => t.toolCallId === incoming.toolCallId);
  if (idx === -1) {
    return [...current, incoming];
  }
  const prev = current[idx];
  const merged: ToolCallRecord = {
    ...prev,
    ...incoming,
    command: incoming.command ?? prev.command,
    output: incoming.output ?? prev.output,
    diff: incoming.diff ?? prev.diff,
  };
  return current.map((t, i) => (i === idx ? merged : t));
}

function isModelOption(opt: ConfigOption): boolean {
  return opt.category === "model" || opt.id === "model";
}

function extractModelId(options: ConfigOption[]): string | undefined {
  const modelOpt = options.find(isModelOption);
  return modelOpt?.currentValue || undefined;
}

async function applyPreferredConfigOptions(
  harnessId: string,
  sessionId: string,
  options: ConfigOption[],
  preferredByOptionId: Record<string, string>,
  fallbackModelIds: Array<string | undefined>,
): Promise<{ options: ConfigOption[]; modelId: string | undefined }> {
  let nextOptions = options;

  // 1) Applica prima il modello (alcuni harness resettano o cambiano il reasoning quando cambia modello).
  const modelOpt = nextOptions.find(isModelOption);
  if (modelOpt) {
    const modelCandidates = [
      preferredByOptionId[modelOpt.id],
      ...fallbackModelIds,
    ];
    const desiredModel = modelCandidates.find(
      (id): id is string =>
        Boolean(id) && modelOpt.options.some((choice) => choice.value === id),
    );
    if (desiredModel && desiredModel !== modelOpt.currentValue) {
      try {
        await ipc.setAcpConfigOption(
          harnessId,
          sessionId,
          modelOpt.id,
          desiredModel,
        );
        nextOptions = nextOptions.map((opt) =>
          opt.id === modelOpt.id ? { ...opt, currentValue: desiredModel } : opt,
        );
      } catch {
        // Mantiene il valore restituito dall'harness se rifiutato.
      }
    }
  }

  // 2) Poi applica le altre opzioni salvate (es. reasoning / thought_level / mode).
  for (const opt of nextOptions) {
    if (isModelOption(opt)) continue;
    const desired = preferredByOptionId[opt.id];
    if (
      desired &&
      desired !== opt.currentValue &&
      opt.options.some((choice) => choice.value === desired)
    ) {
      try {
        await ipc.setAcpConfigOption(harnessId, sessionId, opt.id, desired);
        nextOptions = nextOptions.map((curr) =>
          curr.id === opt.id ? { ...curr, currentValue: desired } : curr,
        );
      } catch {
        // Mantiene il valore restituito dall'harness se rifiutato.
      }
    }
  }

  return { options: nextOptions, modelId: extractModelId(nextOptions) };
}

function configOptionsToMap(options: ConfigOption[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const opt of options) {
    if (opt.id && opt.currentValue) {
      map[opt.id] = opt.currentValue;
    }
  }
  return map;
}

function sortHarnessesByOrder(
  list: HarnessDescriptor[],
  order: string[] | undefined,
): HarnessDescriptor[] {
  if (!order || order.length === 0) return list;
  const rank = new Map<string, number>();
  order.forEach((id, idx) => {
    if (!rank.has(id)) rank.set(id, idx);
  });
  return [...list].sort((a, b) => {
    const ra = rank.get(a.id);
    const rb = rank.get(b.id);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return a.priority - b.priority;
  });
}

function sanitizeHistoryForPersistence(items: HistoryItem[]): HistoryItem[] {
  return items
    .filter((item) => item.messages.length > 0)
    .map((item) => ({
      ...item,
      isRunning: false,
      // Non persistere snapshot di configOptions (es. elenco modelli): vanno sempre
      // letti live dall'harness ACP per evitare voci obsolete dopo modifiche a config/provider.
      configOptions: undefined,
      messages: item.messages.map((msg) => ({
        ...msg,
        streaming: false,
        loadingLabel: undefined,
        ...(msg.attachments && msg.attachments.length > 0
          ? {
              attachments: msg.attachments.map((att) => {
                if (typeof att === "string") return att;
                if (
                  att.previewDataUrl &&
                  att.previewDataUrl.length > MAX_PERSISTED_PREVIEW_CHARS
                ) {
                  const { previewDataUrl: _drop, ...rest } = att;
                  return rest;
                }
                return att;
              }),
            }
          : {}),
      })),
    }));
}

function insertTextIntoInputElement(
  el: HTMLInputElement | HTMLTextAreaElement,
  text: string,
): void {
  const start = el.selectionStart ?? el.value.length;
  const end = el.selectionEnd ?? el.value.length;
  const nextValue = `${el.value.slice(0, start)}${text}${el.value.slice(end)}`;
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) {
    setter.call(el, nextValue);
  } else {
    el.value = nextValue;
  }
  el.dispatchEvent(new Event("input", { bubbles: true }));
  const caret = start + text.length;
  el.setSelectionRange(caret, caret);
  el.focus();
}

export function App() {
  const tauriConnected = isTauriRuntime();
  const [drawerState, setDrawerState] = useState<DrawerState>(DEFAULT_DRAWER_STATE);
  const drawerStateRef = useRef<DrawerState>(drawerState);
  drawerStateRef.current = drawerState;
  const [settings, setSettings] = useState<DrawerSettings>(DEFAULT_DRAWER_SETTINGS);
  const language: Language = settings.language === "it" ? "it" : "en";
  const t = getTranslations(language);
  const languageRef = useRef<Language>(language);
  const [opencodeDbPath, setOpencodeDbPath] = useState("");
  const [harnesses, setHarnesses] = useState<HarnessDescriptor[]>([]);
  const [providers, setProviders] = useState<CustomProviderConfig[]>([]);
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
  const [historyQuery, setHistoryQuery] = useState("");
  const [historySearchHits, setHistorySearchHits] = useState<
    Record<string, HistorySearchHit> | undefined
  >(undefined);
  const [visibleMsgCountByThread, setVisibleMsgCountByThread] = useState<
    Record<string, number>
  >({});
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
  const [isPreconnecting, setIsPreconnecting] = useState(false);
  const [replyTarget, setReplyTarget] = useState<ReplyQuote | null>(null);
  const [autocompleteIndex, setAutocompleteIndex] = useState(0);
  const [autocompleteDismissed, setAutocompleteDismissed] = useState(false);
  const autocompleteListRef = useRef<HTMLDivElement | null>(null);
  const autocompleteScrollNeededRef = useRef(false);
  const [cwdCopied, setCwdCopied] = useState(false);
  const [isPickingCwd, setIsPickingCwd] = useState(false);
  const isPickingCwdRef = useRef(false);
  const cwdCopyTimerRef = useRef<number | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    items: ContextMenuEntry[];
  } | null>(null);

  const [isResizing, setIsResizing] = useState(false);
  const [resizeSide, setResizeSide] = useState<"left" | "right" | "bottom" | null>(null);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [recentCompletedByThread, setRecentCompletedByThread] = useState<
    Record<string, boolean>
  >({});
  const [recentErrorByThread, setRecentErrorByThread] = useState<
    Record<string, boolean>
  >({});
  const [activeEmotionByThread, setActiveEmotionByThread] = useState<
    Record<string, BitMascotEmotion>
  >({});

  const hoverTimerRef = useRef<number | null>(null);
  const collapseTimerRef = useRef<number | null>(null);
  const completedTimerRef = useRef<number | null>(null);
  const completedTimersByThreadRef = useRef<Record<string, number>>({});
  const errorTimersByThreadRef = useRef<Record<string, number>>({});
  const emotionTimersByThreadRef = useRef<Record<string, number>>({});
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
  const reconnectAttemptsRef = useRef<Record<string, number>>({});
  const reconnectTimersRef = useRef<Record<string, number>>({});
  const lastHarnessConfigRef = useRef<
    Record<
      string,
      {
        modelId: string;
        configOptions: ConfigOption[];
        availableCommands: AvailableCommand[];
      }
    >
  >({});
  const acpSessionIdsRef = useRef<Record<string, string>>({});
  const liveToThreadRef = useRef<Record<string, string>>({});
  const pendingAvailableCommandsRef = useRef<Record<string, AvailableCommand[]>>({});
  const preconnectAttemptedRef = useRef<Set<string>>(new Set());
  const resizeStartRef = useRef<{
    side: "left" | "right" | "bottom";
    startX: number;
    startY: number;
    startWidthPx: number;
    startHeight: number;
  } | null>(null);
  const resizeMaxHeightRef = useRef<number | null>(null);

  const orderedHarnesses = useMemo(
    () => sortHarnessesByOrder(harnesses, settings.harnessOrder),
    [harnesses, settings.harnessOrder],
  );

  const activeThread =
    history.find((item) => item.id === activeHistoryId) ?? history[0];
  const activeHarness = harnesses.find((h) => h.id === activeThread.harnessId);
  const activeLiveSessionId = acpSessionIdsRef.current[activeThread.id];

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
  const activeAutocompleteKind: "slash" | "path" | null =
    autocompleteDismissed
      ? null
      : slashMatches.length > 0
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

  useEffect(() => {
    setAutocompleteIndex(0);
    setAutocompleteDismissed(false);
    if (autocompleteListRef.current) {
      autocompleteListRef.current.scrollTop = 0;
    }
  }, [composerText]);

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
  }, [activeThread.cwd, settings.defaultCwd]);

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
    const timer = window.setTimeout(() => {
      void ipc
        .saveHistory(sanitizeHistoryForPersistence(history))
        .catch(() => undefined);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [history, tauriConnected]);

  useEffect(() => {
    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      if (
        !drawerStateRef.current.isOpen ||
        drawerStateRef.current.isFullscreenSuppressed ||
        document.hidden
      ) {
        setContextMenu(null);
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        !target ||
        target.closest(".hover-zone") ||
        (!target.closest(".drawer-shell") &&
          !target.closest('[data-roomie-modal-open="true"]'))
      ) {
        setContextMenu(null);
        return;
      }
      const selectionText = window.getSelection()?.toString() ?? "";
      const tr = getTranslations(languageRef.current);
      const items: ContextMenuEntry[] = [];

      const editable =
        target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement
          ? target
          : null;

      if (editable) {
        const start = editable.selectionStart ?? 0;
        const end = editable.selectionEnd ?? 0;
        const selectedInput = editable.value.slice(start, end);
        const hasSelection = selectedInput.length > 0;

        items.push(
          {
            kind: "item",
            id: "cut",
            label: tr.common.cut,
            icon: <Scissors size={14} />,
            shortcut: "Ctrl+X",
            disabled: !hasSelection || editable.readOnly || editable.disabled,
            onSelect: () => {
              void navigator.clipboard.writeText(selectedInput).catch(() => undefined);
              insertTextIntoInputElement(editable, "");
            },
          },
          {
            kind: "item",
            id: "copy-input",
            label: tr.common.copy,
            icon: <Copy size={14} />,
            shortcut: "Ctrl+C",
            disabled: !hasSelection,
            onSelect: () => {
              void navigator.clipboard.writeText(selectedInput).catch(() => undefined);
            },
          },
          {
            kind: "item",
            id: "paste-input",
            label: tr.common.paste,
            icon: <ClipboardPaste size={14} />,
            shortcut: "Ctrl+V",
            disabled: editable.readOnly || editable.disabled,
            onSelect: () => {
              void navigator.clipboard
                .readText()
                .then((clip) => {
                  if (clip) insertTextIntoInputElement(editable, clip);
                })
                .catch(() => undefined);
            },
          },
          { kind: "separator", id: "sep-input" },
          {
            kind: "item",
            id: "select-all-input",
            label: tr.common.selectAll,
            icon: <TextSelect size={14} />,
            shortcut: "Ctrl+A",
            disabled: editable.value.length === 0,
            onSelect: () => {
              editable.focus();
              editable.select();
            },
          },
        );
      } else {
        const linkEl = target?.closest<HTMLAnchorElement>("a[href]");
        const rawLinkHref = linkEl?.getAttribute("href")?.trim() || "";
        const msgRow = target?.closest<HTMLElement>("[data-message-id]");
        const messageId = msgRow?.dataset.messageId;
        const message = messageId
          ? historyRef.current
              .flatMap((s) => s.messages)
              .find((m) => m.id === messageId)
          : undefined;

        if (rawLinkHref) {
          items.push({
            kind: "item",
            id: "copy-link",
            label: tr.app.contextMenu.copyLink,
            icon: <Link2 size={14} />,
            onSelect: () => {
              void navigator.clipboard.writeText(rawLinkHref).catch(() => undefined);
            },
          });
          items.push({ kind: "separator", id: "sep-link" });
        }

        if (message) {
          const msgDisplay = resolveMessageDisplay(message);
          const attachmentFallback = getAttachmentFallbackSummary(
            msgDisplay.attachments,
            tr.app.attachmentsAriaLabel,
          );
          const quoteSource =
            selectionText.trim() || msgDisplay.text.trim() || attachmentFallback;
          items.push({
            kind: "item",
            id: "reply-quote",
            label: tr.app.contextMenu.replyQuote,
            icon: <Quote size={14} />,
            disabled: !quoteSource,
            onSelect: () => {
              startReplyToMessage(message, quoteSource);
            },
          });

          if (selectionText.trim().length > 0) {
            items.push({
              kind: "item",
              id: "copy-selection",
              label: tr.app.contextMenu.copySelection,
              icon: <Copy size={14} />,
              shortcut: "Ctrl+C",
              onSelect: () => {
                void navigator.clipboard.writeText(selectionText).catch(() => undefined);
              },
            });
          }

          items.push(
            {
              kind: "item",
              id: "copy-message",
              label: tr.app.contextMenu.copyMessage,
              icon: <Copy size={14} />,
              disabled: !msgDisplay.text,
              onSelect: () => {
                void navigator.clipboard.writeText(msgDisplay.text).catch(() => undefined);
              },
            },
            { kind: "separator", id: "sep-msg" },
            {
              kind: "item",
              id: "paste-composer",
              label: tr.app.contextMenu.pasteInPrompt,
              icon: <ClipboardPaste size={14} />,
              shortcut: "Ctrl+V",
              onSelect: () => {
                void navigator.clipboard
                  .readText()
                  .then((clip) => {
                    if (!clip) return;
                    setActiveTab("chat");
                    setComposerText((prev) => `${prev}${clip}`);
                    window.setTimeout(() => inputRef.current?.focus(), 20);
                  })
                  .catch(() => undefined);
              },
            },
            {
              kind: "item",
              id: "select-all-msg",
              label: tr.app.contextMenu.selectAllInMessage,
              icon: <TextSelect size={14} />,
              onSelect: () => {
                const bubble = msgRow?.querySelector(".msg-bubble");
                if (!bubble) return;
                const range = document.createRange();
                range.selectNodeContents(bubble);
                const sel = window.getSelection();
                sel?.removeAllRanges();
                sel?.addRange(range);
              },
            },
          );
        } else {
          items.push(
            {
              kind: "item",
              id: "copy-global",
              label: tr.common.copy,
              icon: <Copy size={14} />,
              shortcut: "Ctrl+C",
              disabled: selectionText.length === 0,
              onSelect: () => {
                void navigator.clipboard.writeText(selectionText).catch(() => undefined);
              },
            },
            {
              kind: "item",
              id: "paste-global",
              label: tr.app.contextMenu.pasteInPrompt,
              icon: <ClipboardPaste size={14} />,
              shortcut: "Ctrl+V",
              onSelect: () => {
                void navigator.clipboard
                  .readText()
                  .then((clip) => {
                    if (!clip) return;
                    setActiveTab("chat");
                    setComposerText((prev) => `${prev}${clip}`);
                    window.setTimeout(() => inputRef.current?.focus(), 20);
                  })
                  .catch(() => undefined);
              },
            },
            { kind: "separator", id: "sep-global" },
            {
              kind: "item",
              id: "select-all-global",
              label: tr.common.selectAll,
              icon: <TextSelect size={14} />,
              shortcut: "Ctrl+A",
              onSelect: () => {
                const container = feedRef.current;
                if (!container) return;
                const range = document.createRange();
                range.selectNodeContents(container);
                const sel = window.getSelection();
                sel?.removeAllRanges();
                sel?.addRange(range);
              },
            },
          );
        }
      }

      setContextMenu({ x: e.clientX, y: e.clientY, items });
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        setContextMenu(null);
      }
    };

    document.addEventListener("contextmenu", handleContextMenu);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      document.removeEventListener("contextmenu", handleContextMenu);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  useEffect(() => {
    if (!drawerState.isOpen || drawerState.isFullscreenSuppressed) {
      setContextMenu(null);
    }
  }, [drawerState.isOpen, drawerState.isFullscreenSuppressed]);

  useEffect(() => {
    if (!tauriConnected) {
      document.body.classList.add("preview-stage");
      return () => {
        document.body.classList.remove("preview-stage");
      };
    }

    let mounted = true;
    let unlistenDrawer: (() => void) | undefined;
    let unlistenStream: (() => void) | undefined;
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
    let unlistenSettingsUpdated: (() => void) | undefined;
    let unlistenAdaptersRestarted: (() => void) | undefined;

    Promise.all([
      ipc.getDrawerState(),
      ipc.getSettings(),
      ipc.getRuntimeInfo(),
      ipc.listHarnesses(),
      ipc.listProviders(),
      ipc.listMcpServers(),
      ipc.listSkills(),
      ipc.listMascots(),
      ipc.loadHistory(),
      ipc.getSttConfig().catch(() => null),
      ipc.hasSttApiKey().catch(() => false),
    ])
      .then(
        ([
          state,
          loadedSettings,
          runtimeInfo,
          loadedHarnesses,
          loadedProviders,
          loadedMcpServers,
          loadedSkills,
          loadedMascots,
          loadedHistory,
          loadedSttConfig,
          loadedSttHasKey,
        ]) => {
          if (!mounted) return;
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
          setProviders(loadedProviders);
          setMcpServers(loadedMcpServers);
          setSkillsOverview(loadedSkills);
          setMascotsOverview(loadedMascots);

          const defaultCwd = loadedSettings.defaultCwd || runtimeInfo.defaultCwd;
          defaultCwdRef.current = defaultCwd;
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

          if (validLoadedHistory.length > 0) {
            const restored = sanitizeHistoryForPersistence(validLoadedHistory);
            setHistory(restored);
            setActiveHistoryId(restored[0].id);
          } else {
            setHistory((prev) =>
              prev.map((item, idx) =>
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
              ),
            );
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
      .onAcpStream((event) => {
        if (!mounted) return;

        if (event.kind === "adapter_state_changed") {
          setHarnesses((prev) =>
            prev.map((h) =>
              h.id === event.harnessId ? { ...h, state: event.state } : h,
            ),
          );
          if (event.state === "connected") {
            reconnectAttemptsRef.current[event.harnessId] = 0;
            const pending = reconnectTimersRef.current[event.harnessId];
            if (pending !== undefined) {
              window.clearTimeout(pending);
              delete reconnectTimersRef.current[event.harnessId];
            }
          } else if (event.state === "disconnected") {
            const harness = harnessesRef.current.find(
              (h) => h.id === event.harnessId,
            );
            const attempts = reconnectAttemptsRef.current[event.harnessId] ?? 0;
            const cwd =
              defaultCwdRef.current || latestSettingsRef.current.defaultCwd;
            const isDisabled = (
              latestSettingsRef.current.disabledHarnesses ?? []
            ).includes(event.harnessId);
            if (harness?.available && !isDisabled && cwd && attempts < 3) {
              reconnectAttemptsRef.current[event.harnessId] = attempts + 1;
              if (reconnectTimersRef.current[event.harnessId] !== undefined) {
                window.clearTimeout(
                  reconnectTimersRef.current[event.harnessId],
                );
              }
              reconnectTimersRef.current[event.harnessId] = window.setTimeout(
                () => {
                  delete reconnectTimersRef.current[event.harnessId];
                  if (!mounted) return;
                  void ipc
                    .initializeHarness(event.harnessId, cwd)
                    .then((updatedDesc) => {
                      if (!mounted) return;
                      reconnectAttemptsRef.current[updatedDesc.id] = 0;
                      setHarnesses((prev) =>
                        prev.map((h) =>
                          h.id === updatedDesc.id ? updatedDesc : h,
                        ),
                      );
                    })
                    .catch(() => undefined);
                },
                3000,
              );
            }
          }
          if (event.message) {
            setStatusNotice(event.message);
          }
          return;
        }

        if (event.kind === "available_commands_updated") {
          pendingAvailableCommandsRef.current[event.sessionId] = event.commands;
        }

        const threadId =
          event.kind === "permission_requested"
            ? liveToThreadRef.current[event.request.sessionId]
            : liveToThreadRef.current[event.sessionId];
        if (!threadId) return;

        if (event.kind === "session_text_delta") {
          const targetThread = historyRef.current.find((h) => h.id === threadId);
          if (targetThread) {
            const idx = findLastStreamingIndex(targetThread.messages);
            const isSplittingAfterToolCall =
              idx !== -1 &&
              targetThread.messages[idx].content.trim().length > 0 &&
              Boolean(targetThread.messages[idx].toolCallsAfterText);
            const currentText =
              idx !== -1 && !isSplittingAfterToolCall
                ? `${targetThread.messages[idx].content}${event.delta}`
                : event.delta;
            const detected = extractLastMascotEmotion(currentText);
            if (detected) {
              if (emotionTimersByThreadRef.current[threadId] !== undefined) {
                window.clearTimeout(emotionTimersByThreadRef.current[threadId]);
              }
              setActiveEmotionByThread((prev) =>
                prev[threadId] === detected
                  ? prev
                  : { ...prev, [threadId]: detected },
              );
              emotionTimersByThreadRef.current[threadId] = window.setTimeout(
                () => {
                  delete emotionTimersByThreadRef.current[threadId];
                  setActiveEmotionByThread((prev) => {
                    if (!(threadId in prev)) return prev;
                    const next = { ...prev };
                    delete next[threadId];
                    return next;
                  });
                },
                5000,
              );
            }
          }
        }

        if (event.kind === "prompt_completed") {
          if (completedTimersByThreadRef.current[threadId] !== undefined) {
            window.clearTimeout(completedTimersByThreadRef.current[threadId]);
            delete completedTimersByThreadRef.current[threadId];
          }
          if (errorTimersByThreadRef.current[threadId] !== undefined) {
            window.clearTimeout(errorTimersByThreadRef.current[threadId]);
            delete errorTimersByThreadRef.current[threadId];
          }

          if (event.stopReason === "error") {
            setRecentCompletedByThread((prev) => {
              if (!prev[threadId]) return prev;
              const next = { ...prev };
              delete next[threadId];
              return next;
            });
            setRecentErrorByThread((prev) => ({ ...prev, [threadId]: true }));
            errorTimersByThreadRef.current[threadId] = window.setTimeout(() => {
              delete errorTimersByThreadRef.current[threadId];
              setRecentErrorByThread((prev) => {
                if (!prev[threadId]) return prev;
                const next = { ...prev };
                delete next[threadId];
                return next;
              });
            }, 4000);
          } else {
            setRecentErrorByThread((prev) => {
              if (!prev[threadId]) return prev;
              const next = { ...prev };
              delete next[threadId];
              return next;
            });

            const completedThread = historyRef.current.find(
              (h) => h.id === threadId,
            );
            const completedIdx = completedThread
              ? findLastStreamingIndex(completedThread.messages)
              : -1;
            const completedMessageEmotion =
              completedThread && completedIdx !== -1
                ? extractLastMascotEmotion(
                    completedThread.messages[completedIdx].content,
                  )
                : null;

            if (completedMessageEmotion) {
              // Se il messaggio contiene già un'emozione richiesta dal modello,
              // saltiamo l'animazione di completamento e lasciamo spazio allo stato d'animo.
              setRecentCompletedByThread((prev) => {
                if (!prev[threadId]) return prev;
                const next = { ...prev };
                delete next[threadId];
                return next;
              });
              if (emotionTimersByThreadRef.current[threadId] !== undefined) {
                window.clearTimeout(emotionTimersByThreadRef.current[threadId]);
              }
              setActiveEmotionByThread((prev) =>
                prev[threadId] === completedMessageEmotion
                  ? prev
                  : { ...prev, [threadId]: completedMessageEmotion },
              );
              emotionTimersByThreadRef.current[threadId] = window.setTimeout(
                () => {
                  delete emotionTimersByThreadRef.current[threadId];
                  setActiveEmotionByThread((prev) => {
                    if (!(threadId in prev)) return prev;
                    const next = { ...prev };
                    delete next[threadId];
                    return next;
                  });
                },
                4000,
              );
            } else {
              setRecentCompletedByThread((prev) => ({
                ...prev,
                [threadId]: true,
              }));
              completedTimersByThreadRef.current[threadId] = window.setTimeout(
                () => {
                  delete completedTimersByThreadRef.current[threadId];
                  setRecentCompletedByThread((prev) => {
                    if (!prev[threadId]) return prev;
                    const next = { ...prev };
                    delete next[threadId];
                    return next;
                  });
                },
                4000,
              );
            }

            // Aggiorna comunque lo stato globale per l'handle collassato
            if (completedTimerRef.current !== null) {
              window.clearTimeout(completedTimerRef.current);
            }
            setDrawerState((prev) =>
              prev.status === "awaiting_approval"
                ? prev
                : { ...prev, status: "completed" },
            );
            completedTimerRef.current = window.setTimeout(() => {
              completedTimerRef.current = null;
              setDrawerState((prev) =>
                prev.status === "completed"
                  ? { ...prev, status: "idle" }
                  : prev,
              );
            }, 4000);
          }
        }

        setHistory((prev) =>
          prev.map((item) => {
            if (item.id !== threadId) return item;

            if (event.kind === "config_options_updated") {
              return {
                ...item,
                configOptions: event.options,
                modelId: extractModelId(event.options) ?? item.modelId,
              };
            }

            if (event.kind === "available_commands_updated") {
              const cachedHarness = lastHarnessConfigRef.current[item.harnessId];
              if (cachedHarness && event.commands.length > 0) {
                lastHarnessConfigRef.current[item.harnessId] = {
                  ...cachedHarness,
                  availableCommands: event.commands,
                };
              }
              return {
                ...item,
                availableCommands: event.commands,
              };
            }

            if (event.kind === "session_info_updated") {
              return {
                ...item,
                title: event.title,
              };
            }

            const streamIdx = findLastStreamingIndex(item.messages);

            if (event.kind === "session_text_delta") {
              if (streamIdx === -1) return item;
              const current = item.messages[streamIdx];
              const hasContent = current.content.trim().length > 0;
              if (hasContent && Boolean(current.toolCallsAfterText)) {
                if (event.delta.trim().length === 0) return item;
                const finalized = item.messages.map((m, idx) =>
                  idx === streamIdx
                    ? { ...m, streaming: false, loadingLabel: undefined }
                    : m,
                );
                const nextMsg: ChatMessage = {
                  id: `a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                  role: "assistant",
                  content: event.delta.replace(/^\n+/, ""),
                  timestamp: `${item.modelId || item.harnessId} · ${nowTime(languageRef.current)}`,
                  streaming: true,
                };
                const messages = [...finalized, nextMsg];
                return {
                  ...item,
                  meta: formatMessage(
                    getTranslations(languageRef.current).app.messagesCountMeta,
                    { harness: item.harnessId, count: messages.length },
                  ),
                  messages,
                };
              }
              const messages = item.messages.map((m, idx) =>
                idx === streamIdx
                  ? {
                      ...m,
                      loadingLabel: undefined,
                      content: `${m.content}${event.delta}`,
                    }
                  : m,
              );
              return { ...item, messages };
            }

            if (event.kind === "session_thought_delta") {
              if (streamIdx === -1) return item;
              const messages = item.messages.map((m, idx) =>
                idx === streamIdx
                  ? {
                      ...m,
                      thought: `${m.thought ?? ""}${event.delta}`,
                    }
                  : m,
              );
              return { ...item, messages };
            }

            if (event.kind === "tool_call_update") {
              if (streamIdx === -1) return item;
              const messages = item.messages.map((m, idx) => {
                if (idx !== streamIdx) return m;
                const isNewToolCall = !(m.toolCalls ?? []).some(
                  (t) => t.toolCallId === event.toolCall.toolCallId,
                );
                return {
                  ...m,
                  loadingLabel: undefined,
                  toolCallsAfterText:
                    Boolean(m.toolCallsAfterText) ||
                    (isNewToolCall && m.content.trim().length > 0),
                  toolCalls: upsertToolCall(m.toolCalls, event.toolCall),
                };
              });
              return { ...item, messages };
            }

            if (event.kind === "permission_requested") {
              if (streamIdx !== -1) {
                const messages = item.messages.map((m, idx) =>
                  idx === streamIdx
                    ? {
                        ...m,
                        loadingLabel: undefined,
                        permissionRequest: event.request,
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
                    id: `perm-msg-${Date.now()}`,
                    role: "assistant",
                    content: "",
                    timestamp: `${item.modelId || item.harnessId} · ${nowTime(languageRef.current)}`,
                    permissionRequest: event.request,
                  },
                ],
              };
            }

            if (event.kind === "prompt_completed") {
              if (streamIdx === -1) {
                return { ...item, isRunning: false };
              }
              const messages = item.messages.map((m, idx) =>
                idx === streamIdx
                  ? {
                      ...m,
                      streaming: false,
                      loadingLabel: undefined,
                    }
                  : m,
              );
              return {
                ...item,
                isRunning: false,
                meta: formatMessage(
                  getTranslations(languageRef.current).app.messagesCountMeta,
                  { harness: item.harnessId, count: messages.length },
                ),
                messages,
              };
            }

            return item;
          }),
        );
      })
      .then((fn) => {
        if (!mounted) {
          fn();
        } else {
          unlistenStream = fn;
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
        window.setTimeout(() => inputRef.current?.focus(), 40);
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

    ipc
      .onAdaptersRestarted(() => {
        if (!mounted) return;
        acpSessionIdsRef.current = {};
        liveToThreadRef.current = {};
        void ipc.listHarnesses().then((list) => {
          if (mounted) setHarnesses(list);
        }).catch(() => undefined);
      })
      .then((fn) => {
        if (!mounted) {
          fn();
        } else {
          unlistenAdaptersRestarted = fn;
        }
      })
      .catch(() => undefined);

    return () => {
      mounted = false;
      unlistenDrawer?.();
      unlistenStream?.();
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
      unlistenSettingsUpdated?.();
      unlistenAdaptersRestarted?.();
      for (const timer of Object.values(reconnectTimersRef.current)) {
        window.clearTimeout(timer);
      }
      reconnectTimersRef.current = {};
      if (completedTimerRef.current !== null) {
        window.clearTimeout(completedTimerRef.current);
        completedTimerRef.current = null;
      }
      for (const timer of Object.values(completedTimersByThreadRef.current)) {
        window.clearTimeout(timer);
      }
      completedTimersByThreadRef.current = {};
      for (const timer of Object.values(errorTimersByThreadRef.current)) {
        window.clearTimeout(timer);
      }
      errorTimersByThreadRef.current = {};
      for (const timer of Object.values(emotionTimersByThreadRef.current)) {
        window.clearTimeout(timer);
      }
      emotionTimersByThreadRef.current = {};
    };
  }, [tauriConnected]);

  useEffect(() => {
    const anyRunning = history.some((s) => s.isRunning);
    if (anyRunning && completedTimerRef.current !== null) {
      window.clearTimeout(completedTimerRef.current);
      completedTimerRef.current = null;
    }
    setDrawerState((prev) => ({
      ...prev,
      pendingApprovals: pendingApprovalsCount,
      status:
        pendingApprovalsCount > 0
          ? "awaiting_approval"
          : anyRunning
            ? "running"
            : prev.status === "awaiting_approval" || prev.status === "running"
              ? "idle"
              : prev.status,
    }));
  }, [pendingApprovalsCount, history]);

  const SCROLL_BOTTOM_THRESHOLD_PX = 48;
  const INITIAL_VISIBLE_MESSAGES = 40;
  const VISIBLE_MESSAGES_STEP = 30;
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
      const idx = activeThread.messages.findIndex((m) => m.id === messageId);
      if (idx < 0) return;
      if (idx < hiddenMessagesCount) {
        const needed = activeThread.messages.length - idx + 5;
        pendingJumpTargetRef.current = messageId;
        setVisibleMsgCountByThread((prev) => ({
          ...prev,
          [activeThread.id]: Math.max(
            prev[activeThread.id] ?? INITIAL_VISIBLE_MESSAGES,
            needed,
          ),
        }));
        return;
      }
      highlightMessageElement(messageId);
    },
    [activeThread.id, activeThread.messages, hiddenMessagesCount, highlightMessageElement],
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

  const lastMessage = activeThread.messages[activeThread.messages.length - 1];
  useEffect(() => {
    const el = feedRef.current;
    if (!el) return;
    if (pendingPrependAdjustRef.current) return;
    if (isPinnedToBottomRef.current) {
      el.scrollTop = el.scrollHeight;
      lastFeedScrollTopRef.current = el.scrollTop;
      scrollStateByThreadRef.current[activeThread.id] = {
        scrollTop: el.scrollTop,
        pinnedToBottom: true,
      };
    } else {
      const nearBottom = isFeedNearBottom(el);
      if (!nearBottom) {
        setShowScrollToBottom(true);
      }
    }
  }, [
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
          if (activeTab === "settings" && settingsPanelRef.current) {
            settingsPanelRef.current.requestLeave(() => handleNewChat());
          } else {
            handleNewChat();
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
  ]);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    const maxHeight = 160;
    const nextHeight = Math.min(el.scrollHeight, maxHeight);
    el.style.height = `${nextHeight}px`;
    el.style.overflowY = el.scrollHeight > maxHeight ? "auto" : "hidden";
  }, [composerText, activeTab, drawerState.isOpen]);

  useEffect(() => {
    return () => {
      if (hoverTimerRef.current !== null) window.clearTimeout(hoverTimerRef.current);
      if (collapseTimerRef.current !== null) window.clearTimeout(collapseTimerRef.current);
    };
  }, []);

  const flashNotice = (msg: string) => {
    setStatusNotice(msg);
    window.setTimeout(() => {
      setStatusNotice((curr) => (curr === msg ? null : curr));
    }, 3800);
  };

  const clearTimers = () => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    if (collapseTimerRef.current !== null) {
      window.clearTimeout(collapseTimerRef.current);
      collapseTimerRef.current = null;
    }
  };

  const handleOpen = async () => {
    clearTimers();
    if (!tauriConnected) {
      setDrawerState((prev) => ({ ...prev, isOpen: true }));
      return;
    }
    const next = await ipc.setDrawerOpen(true);
    setDrawerState((prev) => ({ ...prev, ...next, isOpen: true }));
    window.setTimeout(() => inputRef.current?.focus(), 60);
  };

  const handleCollapse = async () => {
    if (drawerState.isNormalWindow) return;
    clearTimers();
    setContextMenu(null);
    if (isCompactViewport) setSidebarOpen(false);
    if (!tauriConnected) {
      setDrawerState((prev) => ({ ...prev, isOpen: false }));
      return;
    }
    const next = await ipc.setDrawerOpen(false);
    setDrawerState((prev) => ({ ...prev, ...next, isOpen: false }));
  };

  const handleTogglePin = async () => {
    const nextPinned = !drawerState.isPinned;
    if (!tauriConnected) {
      setDrawerState((prev) => ({ ...prev, isPinned: nextPinned }));
      return;
    }
    const next = await ipc.setDrawerPinned(nextPinned);
    setDrawerState((prev) => ({ ...prev, ...next, isPinned: nextPinned }));
  };

  const handleCyclePermission = async () => {
    const nextProfile = NEXT_PROFILE[drawerState.permissionProfile];
    const nextSettings: DrawerSettings = {
      ...latestSettingsRef.current,
      permissionProfile: nextProfile,
    };
    latestSettingsRef.current = nextSettings;
    setSettings(nextSettings);
    if (!tauriConnected) {
      setDrawerState((prev) => ({ ...prev, permissionProfile: nextProfile }));
      return;
    }
    const next = await ipc.setPermissionProfile(nextProfile);
    setDrawerState((prev) => ({ ...prev, ...next, permissionProfile: nextProfile }));
  };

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
          ...prev,
          ...next,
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
    if (!tauriConnected || pttState !== "idle") return;
    try {
      await ipc.sttStartRecording();
      setPttState("recording");
    } catch (err) {
      setStatusNotice(formatIpcError(err));
    }
  };

  const handleStopPtt = async () => {
    if (!tauriConnected || pttState !== "recording") return;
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

  const handleCancelPtt = async () => {
    try {
      await ipc.sttCancelRecording();
    } catch {
      // ignore cleanup error
    } finally {
      setPttState("idle");
    }
  };

  const rememberLastConfigOptions = (
    harnessId: string,
    optionUpdates: Record<string, string>,
    modelId?: string,
  ) => {
    if (!harnessId) return;
    const current = latestSettingsRef.current;
    const prevOpts = current.lastConfigOptions?.[harnessId] ?? {};
    let changed = false;
    const nextOpts: Record<string, string> = { ...prevOpts };
    for (const [k, v] of Object.entries(optionUpdates)) {
      if (k && v && nextOpts[k] !== v) {
        nextOpts[k] = v;
        changed = true;
      }
    }
    const prevModel = current.lastModels?.[harnessId];
    const nextModel = modelId && modelId.length > 0 ? modelId : prevModel;
    if (nextModel && nextModel !== prevModel) {
      changed = true;
    }
    if (!changed) return;

    const merged: DrawerSettings = {
      ...current,
      lastModels: nextModel
        ? {
            ...(current.lastModels ?? {}),
            [harnessId]: nextModel,
          }
        : (current.lastModels ?? {}),
      lastConfigOptions: {
        ...(current.lastConfigOptions ?? {}),
        [harnessId]: nextOpts,
      },
    };
    latestSettingsRef.current = merged;
    setSettings(merged);
    if (tauriConnected) {
      void ipc.updateSettings(merged).catch(() => undefined);
    }
  };

  const scheduleHoverOpen = () => {
    if (
      drawerState.isOpen ||
      settings.pauseHover ||
      drawerState.isFullscreenSuppressed
    ) {
      return;
    }
    if (collapseTimerRef.current !== null) {
      window.clearTimeout(collapseTimerRef.current);
      collapseTimerRef.current = null;
    }
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
    }
    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = null;
      void handleOpen();
    }, settings.hoverDelayMs);
  };

  useEffect(() => {
    if (drawerState.isFullscreenSuppressed && hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  }, [drawerState.isFullscreenSuppressed]);

  const handleHandleMouseEnter = () => {
    scheduleHoverOpen();
  };

  const handleHandleMouseMove = () => {
    scheduleHoverOpen();
  };

  const handleHandleMouseLeave = () => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  };

  const handleDrawerMouseEnter = () => {
    if (collapseTimerRef.current !== null) {
      window.clearTimeout(collapseTimerRef.current);
      collapseTimerRef.current = null;
    }
  };

  const handleDrawerMouseLeave = () => {
    if (
      drawerState.isNormalWindow ||
      !drawerState.isOpen ||
      drawerState.isPinned ||
      !settings.autoHide ||
      (isCompactViewport && sidebarOpen) ||
      pttState !== "idle" ||
      isResizing ||
      isResizingSidebar ||
      isDragging ||
      isPickingCwdRef.current ||
      Boolean(handoffState) ||
      Boolean(document.querySelector('[data-roomie-modal-open="true"]')) ||
      Boolean(document.querySelector('[data-roomie-select-open="true"]')) ||
      Boolean(document.querySelector('[data-roomie-context-menu="true"]'))
    ) {
      return;
    }
    collapseTimerRef.current = window.setTimeout(() => {
      void handleCollapse();
    }, settings.collapseHysteresisMs);
  };

  const handleResizeStart = (
    e: ReactPointerEvent<HTMLDivElement>,
    side: "left" | "right" | "bottom",
  ) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const maxDrawerWidthPx = tauriConnected
      ? window.innerWidth
      : (window.innerWidth * MAX_WIDTH_PERCENT) / 100;
    const screenWidthPx = maxDrawerWidthPx / (MAX_WIDTH_PERCENT / 100);
    const measuredWidth = drawerShellRef.current?.getBoundingClientRect().width;
    const fallbackWidthPx = Math.min(
      maxDrawerWidthPx,
      Math.max(
        MIN_DRAWER_WIDTH_PX,
        (screenWidthPx * clampWidthPercent(settings.widthPercent)) / 100,
      ),
    );
    const currentWidthPx =
      measuredWidth && measuredWidth > 0 ? measuredWidth : fallbackWidthPx;
    resizeStartRef.current = {
      side,
      startX: e.clientX,
      startY: e.clientY,
      startWidthPx: currentWidthPx,
      startHeight: settings.heightPx,
    };
    if (side === "bottom") {
      const fallbackMaxHeight = Math.max(
        360,
        window.screen?.availHeight ? window.screen.availHeight - 40 : 1200,
      );
      resizeMaxHeightRef.current = fallbackMaxHeight;
      if (tauriConnected) {
        void ipc
          .setVerticalResize(true, settings.heightPx)
          .then((maxH) => {
            if (maxH && resizeStartRef.current?.side === "bottom") {
              resizeMaxHeightRef.current = maxH;
            }
          })
          .catch(() => undefined);
      }
    }
    setResizeSide(side);
    setIsResizing(true);
  };

  const handleResizeMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const start = resizeStartRef.current;
    if (!start) return;

    if (start.side === "bottom") {
      const minHeight = 360;
      const maxHeight =
        resizeMaxHeightRef.current ?? Math.max(minHeight, window.innerHeight - 16);
      const nextHeight = Math.min(
        maxHeight,
        Math.max(minHeight, Math.round(start.startHeight + (e.clientY - start.startY))),
      );
      setSettings((prev) => {
        const next = { ...prev, heightPx: nextHeight };
        latestSettingsRef.current = next;
        return next;
      });
      return;
    }

    const deltaX = start.side === "right" ? e.clientX - start.startX : start.startX - e.clientX;
    const maxDrawerWidthPx = tauriConnected
      ? window.innerWidth
      : (window.innerWidth * MAX_WIDTH_PERCENT) / 100;
    const screenWidthPx = maxDrawerWidthPx / (MAX_WIDTH_PERCENT / 100);
    const clampedPx = Math.min(
      maxDrawerWidthPx,
      Math.max(MIN_DRAWER_WIDTH_PX, start.startWidthPx + deltaX * 2),
    );
    const nextPercent = clampWidthPercent((clampedPx / screenWidthPx) * 100);
    setSettings((prev) => {
      const next = { ...prev, widthPercent: nextPercent };
      latestSettingsRef.current = next;
      return next;
    });
  };

  const handleResizeEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    const started = resizeStartRef.current;
    if (!started) return;
    resizeStartRef.current = null;
    resizeMaxHeightRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setResizeSide(null);
    setIsResizing(false);
    if (tauriConnected) {
      if (started.side === "bottom") {
        void ipc
          .updateSettings(latestSettingsRef.current)
          .catch(() =>
            ipc.setVerticalResize(false, latestSettingsRef.current.heightPx),
          );
      } else {
        void ipc.updateSettings(latestSettingsRef.current);
      }
    }
  };

  const handleNewChat = (harnessId?: string) => {
    const disabledSet = new Set(settings.disabledHarnesses ?? []);
    const fallbackHarness =
      orderedHarnesses.find((h) => h.available && !disabledSet.has(h.id))?.id ??
      orderedHarnesses.find((h) => !disabledSet.has(h.id))?.id ??
      activeThread.harnessId;
    const requested = harnessId ?? activeThread.harnessId;
    const targetHarness =
      harnessId || !disabledSet.has(requested) ? requested : fallbackHarness;

    const fresh = createEmptySession(
      targetHarness,
      settings.defaultCwd || activeThread.cwd,
      languageRef.current,
    );
    const cached =
      lastHarnessConfigRef.current[targetHarness] ??
      (activeThread.harnessId === targetHarness &&
      activeThread.configOptions &&
      activeThread.configOptions.length > 0
        ? {
            modelId: activeThread.modelId,
            configOptions: activeThread.configOptions,
            availableCommands: activeThread.availableCommands ?? [],
          }
        : undefined);
    if (cached) {
      fresh.modelId = cached.modelId;
      fresh.configOptions = cached.configOptions.map((o) => ({ ...o }));
      fresh.availableCommands = [...cached.availableCommands];
    } else if (latestSettingsRef.current.lastModels?.[targetHarness]) {
      fresh.modelId = latestSettingsRef.current.lastModels[targetHarness];
    }

    setHistory((prev) => {
      const pruned = prev.filter((s) => {
        if (s.messages.length === 0 && !s.isRunning) {
          const liveId = acpSessionIdsRef.current[s.id];
          if (liveId && tauriConnected) {
            void ipc.closeSession(liveId).catch(() => undefined);
            delete liveToThreadRef.current[liveId];
          }
          delete acpSessionIdsRef.current[s.id];
          return false;
        }
        return true;
      });
      return [fresh, ...pruned];
    });
    setActiveHistoryId(fresh.id);
    if (isCompactViewport) setSidebarOpen(false);
    setActiveTab("chat");
    window.setTimeout(() => inputRef.current?.focus(), 40);
  };

  const handleSelectHarness = (harnessId: string) => {
    const tr = getTranslations(languageRef.current);
    if (activeThread.harnessId === harnessId) return;
    if (activeThread.isRunning) {
      flashNotice(tr.app.waitResponseBeforeSwitchHarness);
      return;
    }
    const prevHarnessId = activeThread.harnessId;
    const hasHistory = activeThread.messages.length > 0;
    const cached = lastHarnessConfigRef.current[harnessId];
    const prevLiveId = acpSessionIdsRef.current[activeThread.id];
    if (prevLiveId) {
      delete liveToThreadRef.current[prevLiveId];
    }
    delete acpSessionIdsRef.current[activeThread.id];
    preconnectAttemptedRef.current.delete(`${activeThread.id}:${harnessId}`);

    setHistory((prev) =>
      prev.map((s) => {
        if (s.id !== activeThread.id) return s;
        const dirtySet = new Set(s.contextDirtyHarnesses ?? []);
        if (hasHistory && prevHarnessId) {
          dirtySet.add(prevHarnessId);
        }
        return {
          ...s,
          harnessId,
          modelId:
            cached?.modelId ||
            latestSettingsRef.current.lastModels?.[harnessId] ||
            "",
          meta: hasHistory
            ? formatMessage(tr.app.messagesCountMeta, {
                harness: harnessId,
                count: s.messages.length,
              })
            : formatMessage(tr.app.newSessionMeta, { harness: harnessId }),
          configOptions: cached
            ? cached.configOptions.map((o) => ({ ...o }))
            : [],
          availableCommands: cached ? [...cached.availableCommands] : [],
          contextDirtyHarnesses: Array.from(dirtySet),
        };
      }),
    );

    if (hasHistory) {
      flashNotice(
        formatMessage(tr.app.switchedHarnessNotice, { harness: harnessId }),
      );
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
      flashNotice(formatMessage(tr.app.cwdChangedNotice, { cwd: picked }));
    } catch (err) {
      setStatusNotice(formatIpcError(err));
    } finally {
      isPickingCwdRef.current = false;
      setIsPickingCwd(false);
    }
  };

  const handlePreconnectSession = async () => {
    if (!tauriConnected || isPreconnecting) return;
    const threadId = activeThread.id;
    const targetHarnessId = activeThread.harnessId;
    const threadModelId = activeThread.modelId;
    const persistedSessionId = activeThread.acpSessionIds?.[targetHarnessId];
    const screenCaptureEnabled = Boolean(activeThread.screenCaptureEnabled);
    if (acpSessionIdsRef.current[threadId]) return;
    const cwd = activeThread.cwd || settings.defaultCwd;
    if (!cwd) {
      flashNotice(getTranslations(languageRef.current).app.configureCwdFirstNotice);
      return;
    }
    preconnectAttemptedRef.current.add(`${threadId}:${targetHarnessId}`);
    setIsPreconnecting(true);
    try {
      let created: CreateSessionResponse;
      if (persistedSessionId) {
        try {
          created = await ipc.resumeAcpSession(
            targetHarnessId,
            persistedSessionId,
            cwd,
            threadId,
          );
        } catch {
          created = await ipc.createAcpSession(targetHarnessId, cwd, threadId);
        }
      } else {
        created = await ipc.createAcpSession(targetHarnessId, cwd, threadId);
      }
      await ipc
        .setChatScreenCapture(threadId, screenCaptureEnabled)
        .catch(() => undefined);
      acpSessionIdsRef.current[threadId] = created.sessionId;
      liveToThreadRef.current[created.sessionId] = threadId;
      const applied = await applyPreferredConfigOptions(
        targetHarnessId,
        created.sessionId,
        created.configOptions,
        latestSettingsRef.current.lastConfigOptions?.[targetHarnessId] ?? {},
        [latestSettingsRef.current.lastModels?.[targetHarnessId], threadModelId],
      );
      const nextOptions = applied.options;
      const nextModelId = applied.modelId ?? threadModelId;
      const pendingCmds = pendingAvailableCommandsRef.current[created.sessionId];
      const nextCommands =
        pendingCmds && pendingCmds.length > 0
          ? pendingCmds
          : created.availableCommands;
      if (nextOptions.length > 0) {
        lastHarnessConfigRef.current[targetHarnessId] = {
          modelId: nextModelId,
          configOptions: nextOptions.map((o) => ({ ...o })),
          availableCommands:
            nextCommands.length > 0
              ? nextCommands
              : (lastHarnessConfigRef.current[targetHarnessId]?.availableCommands ?? []),
        };
      }
      setHistory((prev) =>
        prev.map((s) =>
          s.id === threadId
            ? {
                ...s,
                cwd: created.cwd,
                configOptions: nextOptions,
                availableCommands:
                  nextCommands.length > 0
                    ? nextCommands
                    : (s.availableCommands ?? []),
                modelId: applied.modelId ?? s.modelId,
                acpSessionIds: {
                  ...(s.acpSessionIds ?? {}),
                  [targetHarnessId]: created.sessionId,
                },
              }
            : s,
        ),
      );
      const updatedHarnesses = await ipc.listHarnesses();
      setHarnesses(updatedHarnesses);
      if (created.bootstrapCheck && !created.bootstrapCheck.ok && created.bootstrapCheck.warning) {
        flashNotice(created.bootstrapCheck.warning);
      }
    } catch (err) {
      flashNotice(formatIpcError(err));
    } finally {
      setIsPreconnecting(false);
    }
  };

  useEffect(() => {
    if (!tauriConnected || !historyHydratedRef.current) return;
    if (isPreconnecting || activeThread.isRunning) return;
    if (!activeHarness?.available || activeHarness.state !== "connected") return;
    if ((settings.disabledHarnesses ?? []).includes(activeThread.harnessId)) {
      return;
    }
    if (acpSessionIdsRef.current[activeThread.id]) return;
    if ((activeThread.configOptions ?? []).length > 0) return;
    const cwd = activeThread.cwd || settings.defaultCwd || defaultCwdRef.current;
    if (!cwd) return;
    const attemptKey = `${activeThread.id}:${activeThread.harnessId}`;
    if (preconnectAttemptedRef.current.has(attemptKey)) return;
    void handlePreconnectSession();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    tauriConnected,
    activeThread.id,
    activeThread.harnessId,
    activeThread.cwd,
    activeThread.isRunning,
    activeThread.configOptions?.length,
    activeHarness?.available,
    activeHarness?.state,
    isPreconnecting,
    settings.defaultCwd,
    settings.disabledHarnesses,
  ]);

  const handleCloseSession = (id: string) => {
    const liveSessionId = acpSessionIdsRef.current[id];
    if (liveSessionId && tauriConnected) {
      void ipc.closeSession(liveSessionId).catch(() => undefined);
      delete liveToThreadRef.current[liveSessionId];
    }
    delete acpSessionIdsRef.current[id];
    delete scrollStateByThreadRef.current[id];
    setVisibleMsgCountByThread((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setHistory((prev) => {
      const next = prev.filter((s) => s.id !== id);
      if (next.length === 0) {
        const closed = prev.find((s) => s.id === id);
        const fresh = createEmptySession(
          closed?.harnessId ?? "opencode",
          latestSettingsRef.current.defaultCwd || closed?.cwd || "",
          languageRef.current,
        );
        setActiveHistoryId(fresh.id);
        return [fresh];
      }
      if (id === activeHistoryId && next[0]) {
        setActiveHistoryId(next[0].id);
      }
      return next;
    });
  };

  const handleRenameSession = (id: string, rawTitle: string) => {
    const nextTitle = rawTitle.trim();
    if (!nextTitle) return;
    setHistory((prev) =>
      prev.map((s) => (s.id === id ? { ...s, title: nextTitle } : s)),
    );
  };

  const handleConfigOptionChange = async (optionId: string, value: string) => {
    const threadId = activeThread.id;
    const harnessId = activeThread.harnessId;
    const targetOption = (activeThread.configOptions ?? []).find(
      (opt) => opt.id === optionId,
    );
    const isModelChange = targetOption
      ? isModelOption(targetOption)
      : optionId === "model";

    setHistory((prev) =>
      prev.map((s) => {
        if (s.id !== threadId) return s;
        const nextOptions = (s.configOptions ?? []).map((opt) =>
          opt.id === optionId ? { ...opt, currentValue: value } : opt,
        );
        const nextModelId = isModelChange ? value : s.modelId;
        if (nextOptions.length > 0) {
          lastHarnessConfigRef.current[harnessId] = {
            modelId: nextModelId,
            configOptions: nextOptions.map((o) => ({ ...o })),
            availableCommands: s.availableCommands ?? [],
          };
        }
        return {
          ...s,
          modelId: nextModelId,
          configOptions: nextOptions,
        };
      }),
    );

    if (value) {
      rememberLastConfigOptions(
        harnessId,
        { [optionId]: value },
        isModelChange ? value : undefined,
      );
    }

    const liveSessionId = acpSessionIdsRef.current[threadId];
    if (liveSessionId && tauriConnected) {
      try {
        await ipc.setAcpConfigOption(
          activeThread.harnessId,
          liveSessionId,
          optionId,
          value,
        );
      } catch (err) {
        flashNotice(formatIpcError(err));
      }
    }
  };

  const handleResolvePermission = async (
    messageId: string,
    requestId: string,
    decision: PermissionDecision,
  ) => {
    const threadId = activeThread.id;
    const harnessId = activeThread.harnessId;
    setHistory((prev) =>
      prev.map((s) =>
        s.id !== threadId
          ? s
          : {
              ...s,
              messages: s.messages.map((m) =>
                m.id === messageId && m.permissionRequest
                  ? {
                      ...m,
                      permissionRequest: {
                        ...m.permissionRequest,
                        resolved: decision,
                      },
                    }
                  : m,
              ),
            },
      ),
    );

    if (tauriConnected) {
      try {
        await ipc.resolvePermission(harnessId, requestId, decision);
      } catch (err) {
        flashNotice(formatIpcError(err));
      }
    }
  };

  const handleResolveUserQuestion = async (
    messageId: string,
    requestId: string,
    response: UserQuestionResponse,
  ) => {
    setHistory((prev) =>
      prev.map((s) => ({
        ...s,
        messages: s.messages.map((m) =>
          m.id === messageId &&
          m.questionRequest &&
          m.questionRequest.requestId === requestId
            ? {
                ...m,
                questionRequest: {
                  ...m.questionRequest,
                  resolved: response,
                },
              }
            : m,
        ),
      })),
    );

    if (tauriConnected) {
      try {
        await ipc.resolveUserQuestion(requestId, response);
      } catch (err) {
        flashNotice(formatIpcError(err));
      }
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
    for (const item of Array.from(items)) {
      if (item.type.startsWith("image/")) {
        e.preventDefault();
        const file = item.getAsFile();
        if (!file) continue;
        const reader = new FileReader();
        reader.onload = () => {
          const rawDataUrl = typeof reader.result === "string" ? reader.result : undefined;
          if (!rawDataUrl) return;
          const id = `img-${Date.now()}`;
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
    const liveId = acpSessionIdsRef.current[activeThread.id];
    try {
      const plan = await ipc.previewHandoff(
        activeThread.harnessId,
        liveId ?? activeThread.id,
        cwd,
      );
      setHandoffState({ plan, hasLiveSession: Boolean(liveId) });
    } catch (err) {
      flashNotice(formatIpcError(err));
    }
  };

  const handleSelectPathSuggestion = (match: PathMatch) => {
    setComposerText((prev) =>
      prev.replace(/(?:^|\s)@([^\s]*)$/, (full) => {
        const prefix = full.startsWith(" ") ? " " : "";
        return `${prefix}@${match.relativePath} `;
      }),
    );
    setPathSuggestions([]);
    inputRef.current?.focus();
  };

  const handleInitializeHarness = async (harnessId: string) => {
    const cwd = activeThread.cwd || settings.defaultCwd;
    const updatedDesc = await ipc.initializeHarness(harnessId, cwd);
    setHarnesses((prev) =>
      prev.map((h) => (h.id === updatedDesc.id ? updatedDesc : h)),
    );
  };

  const syncOpencodeAfterProviderChange = async (autoSelectModelId?: string) => {
    if (!tauriConnected) return;

    const currentHistory = historyRef.current;
    const active = currentHistory.find((s) => s.id === activeHistoryId) ?? currentHistory[0];
    const desiredModelId =
      autoSelectModelId ||
      latestSettingsRef.current.lastModels?.opencode ||
      (active?.harnessId === "opencode" ? active.modelId : "");

    // Invalida le sessioni OpenCode non in esecuzione e la cache opzioni
    delete lastHarnessConfigRef.current.opencode;
    for (const item of currentHistory) {
      if (item.harnessId === "opencode" && !item.isRunning) {
        const liveId = acpSessionIdsRef.current[item.id];
        if (liveId) {
          delete liveToThreadRef.current[liveId];
        }
        delete acpSessionIdsRef.current[item.id];
      }
    }

    const opencodeDesc = harnessesRef.current.find((h) => h.id === "opencode");
    const isDisabled = (latestSettingsRef.current.disabledHarnesses ?? []).includes("opencode");
    const cwd =
      active?.cwd || defaultCwdRef.current || latestSettingsRef.current.defaultCwd;
    if (!opencodeDesc?.available || isDisabled || !cwd) {
      return;
    }

    try {
      const updatedDesc = await ipc.initializeHarness("opencode", cwd);
      setHarnesses((prev) =>
        prev.map((h) => (h.id === updatedDesc.id ? updatedDesc : h)),
      );

      const targetThread =
        active && active.harnessId === "opencode" && !active.isRunning
          ? active
          : undefined;
      const targetThreadId = targetThread?.id ?? active?.id;
      const persistedSessionId = targetThread?.acpSessionIds?.opencode;

      let created: CreateSessionResponse;
      if (targetThread && persistedSessionId) {
        try {
          created = await ipc.resumeAcpSession(
            "opencode",
            persistedSessionId,
            cwd,
            targetThread.id,
          );
        } catch {
          created = await ipc.createAcpSession("opencode", cwd, targetThread.id);
        }
      } else {
        created = await ipc.createAcpSession("opencode", cwd, targetThreadId);
      }

      const savedOpenCodeOpts = {
        ...(latestSettingsRef.current.lastConfigOptions?.opencode ?? {}),
      };
      const preferredModelCandidates: Array<string | undefined> = autoSelectModelId
        ? [autoSelectModelId, latestSettingsRef.current.lastModels?.opencode]
        : [desiredModelId];
      if (autoSelectModelId) {
        const modelKey = created.configOptions.find(isModelOption)?.id;
        if (modelKey) {
          savedOpenCodeOpts[modelKey] = autoSelectModelId;
        }
      }
      const appliedOpenCode = await applyPreferredConfigOptions(
        "opencode",
        created.sessionId,
        created.configOptions,
        savedOpenCodeOpts,
        preferredModelCandidates,
      );
      let nextOptions = appliedOpenCode.options;
      let nextModelId = appliedOpenCode.modelId ?? "";
      const pendingOpenCodeCmds = pendingAvailableCommandsRef.current[created.sessionId];
      const nextOpenCodeCommands =
        pendingOpenCodeCmds && pendingOpenCodeCmds.length > 0
          ? pendingOpenCodeCmds
          : created.availableCommands;

      if (nextOptions.length > 0) {
        lastHarnessConfigRef.current.opencode = {
          modelId: nextModelId,
          configOptions: nextOptions.map((o) => ({ ...o })),
          availableCommands:
            nextOpenCodeCommands.length > 0
              ? nextOpenCodeCommands
              : (lastHarnessConfigRef.current.opencode?.availableCommands ?? []),
        };
      }

      if (targetThread) {
        acpSessionIdsRef.current[targetThread.id] = created.sessionId;
        liveToThreadRef.current[created.sessionId] = targetThread.id;
      } else {
        void ipc.closeSession(created.sessionId).catch(() => undefined);
      }

      setHistory((prev) =>
        prev.map((item) => {
          if (item.harnessId !== "opencode" || item.isRunning) return item;
          const isTarget = Boolean(targetThread && item.id === targetThread.id);
          return {
            ...item,
            configOptions: nextOptions.map((o) => ({ ...o })),
            availableCommands:
              nextOpenCodeCommands.length > 0
                ? [...nextOpenCodeCommands]
                : (item.availableCommands ?? []),
            modelId:
              isTarget && nextModelId
                ? nextModelId
                : item.modelId || nextModelId,
            ...(isTarget
              ? {
                  acpSessionIds: {
                    ...(item.acpSessionIds ?? {}),
                    opencode: created.sessionId,
                  },
                }
              : {}),
          };
        }),
      );

      if (
        created.bootstrapCheck &&
        !created.bootstrapCheck.ok &&
        created.bootstrapCheck.warning
      ) {
        flashNotice(created.bootstrapCheck.warning);
      }
    } catch (err) {
      flashNotice(
        formatMessage(
          getTranslations(languageRef.current).app.opencodeRefreshFailedNotice,
          { error: formatIpcError(err) },
        ),
      );
    }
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

  const handleCancelActivePrompt = async () => {
    const liveId = acpSessionIdsRef.current[activeThread.id];
    if (!liveId || !tauriConnected) return;
    try {
      await ipc.cancelAcpPrompt(activeThread.harnessId, liveId);
    } catch (err) {
      flashNotice(formatIpcError(err));
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (activeThread.isRunning) return;

    const text = normalizeBulletsForMarkdown(composerText.trim());
    if (!text && attachments.length === 0) return;

    isPinnedToBottomRef.current = true;
    setShowScrollToBottom(false);

    const tr = getTranslations(languageRef.current);
    const time = nowTime(languageRef.current);
    const messageAttachments: MessageAttachment[] = attachments.map((file) => ({
      id: file.id,
      name: file.name,
      kind: file.kind,
      mimeType: file.mimeType,
      sizeBytes: file.sizeBytes,
      ...(file.relativePath ? { relativePath: file.relativePath } : {}),
      ...(file.kind === "image" && (file.thumbnailDataUrl || file.dataUrl)
        ? { previewDataUrl: file.thumbnailDataUrl ?? file.dataUrl }
        : {}),
    }));

    const activeReply = replyTarget;
    const userMsgId = `u-${Date.now()}`;
    const userMsg: ChatMessage = {
      id: userMsgId,
      role: "user",
      content: text,
      timestamp: `${tr.common.you} · ${time}`,
      ...(activeReply ? { replyTo: activeReply } : {}),
      ...(messageAttachments.length > 0 ? { attachments: messageAttachments } : {}),
    };

    const threadId = activeThread.id;
    const harnessId = activeThread.harnessId;
    const existingLiveId = acpSessionIdsRef.current[threadId];
    const cwd = activeThread.cwd || settings.defaultCwd;
    const modelAtSend = activeThread.modelId || harnessId;
    const placeholderId = `a-${Date.now() + 1}`;
    const isFirstMessage = activeThread.messages.length === 0;

    const pendingMsg: ChatMessage = {
      id: placeholderId,
      role: "assistant",
      content: "",
      loadingLabel: existingLiveId
        ? tr.app.loadingElaboration
        : tr.app.loadingStartingSession,
      timestamp: `${modelAtSend} · ${time}`,
      streaming: true,
    };

    const snapshotAttachments = [...attachments];

    setHistory((prev) =>
      prev.map((item) =>
        item.id === threadId
          ? {
              ...item,
              isRunning: true,
              title: isFirstMessage
                ? summarizeTitle(text || tr.app.attachmentsSessionTitle, languageRef.current)
                : item.title,
              meta: formatMessage(tr.app.messagesCountMeta, {
                harness: item.harnessId,
                count: item.messages.length + 2,
              }),
              messages: [...item.messages, userMsg, pendingMsg],
            }
          : item,
      ),
    );
    setComposerText("");
    setAttachments([]);
    setReplyTarget(null);
    setPathSuggestions([]);

    for (const file of snapshotAttachments) {
      if (
        file.kind === "image" &&
        !file.thumbnailDataUrl &&
        file.dataUrl &&
        file.dataUrl.length > MAX_PERSISTED_PREVIEW_CHARS
      ) {
        void createImageThumbnailDataUrl(file.dataUrl).then((thumbnailDataUrl) => {
          if (!thumbnailDataUrl) return;
          setHistory((prev) =>
            prev.map((item) =>
              item.id !== threadId
                ? item
                : {
                    ...item,
                    messages: item.messages.map((m) =>
                      m.id !== userMsgId || !m.attachments
                        ? m
                        : {
                            ...m,
                            attachments: m.attachments.map((att) =>
                              typeof att !== "string" && att.id === file.id
                                ? { ...att, previewDataUrl: thumbnailDataUrl }
                                : att,
                            ),
                          },
                    ),
                  },
            ),
          );
        });
      }
    }

    void (async () => {
      try {
        if (!tauriConnected) {
          throw new Error(tr.app.tauriNotConnectedError);
        }

        const priorMessages = activeThread.messages;
        const persistedSessionId = activeThread.acpSessionIds?.[harnessId];
        const isContextDirty = (activeThread.contextDirtyHarnesses ?? []).includes(harnessId);
        let shouldInjectContext = false;

        let liveSessionId = existingLiveId;
        if (!liveSessionId) {
          const preferredOptions = activeThread.configOptions ?? [];
          let created: CreateSessionResponse;
          if (persistedSessionId) {
            try {
              created = await ipc.resumeAcpSession(
                harnessId,
                persistedSessionId,
                cwd,
                threadId,
              );
              shouldInjectContext = isContextDirty && priorMessages.length > 0;
            } catch {
              created = await ipc.createAcpSession(harnessId, cwd, threadId);
              shouldInjectContext = priorMessages.length > 0;
            }
          } else {
            created = await ipc.createAcpSession(harnessId, cwd, threadId);
            shouldInjectContext = priorMessages.length > 0;
          }
          await ipc
            .setChatScreenCapture(threadId, Boolean(activeThread.screenCaptureEnabled))
            .catch(() => undefined);
          liveSessionId = created.sessionId;
          acpSessionIdsRef.current[threadId] = liveSessionId;
          liveToThreadRef.current[liveSessionId] = threadId;

          // Riallinea il modello e le altre opzioni (es. reasoning) con la sessione live.
          const preferredMap: Record<string, string> = {
            ...(latestSettingsRef.current.lastConfigOptions?.[harnessId] ?? {}),
            ...configOptionsToMap(preferredOptions),
          };
          const applied = await applyPreferredConfigOptions(
            harnessId,
            liveSessionId,
            created.configOptions,
            preferredMap,
            [
              latestSettingsRef.current.lastModels?.[harnessId],
              activeThread.modelId,
            ],
          );
          const mergedOptions = applied.options;
          const nextModel = applied.modelId;
          const pendingSendCmds = pendingAvailableCommandsRef.current[created.sessionId];
          const nextSendCommands =
            pendingSendCmds && pendingSendCmds.length > 0
              ? pendingSendCmds
              : created.availableCommands;
          rememberLastConfigOptions(
            harnessId,
            configOptionsToMap(mergedOptions),
            nextModel,
          );
          if (mergedOptions.length > 0) {
            lastHarnessConfigRef.current[harnessId] = {
              modelId: nextModel ?? activeThread.modelId,
              configOptions: mergedOptions.map((o) => ({ ...o })),
              availableCommands:
                nextSendCommands.length > 0
                  ? nextSendCommands
                  : (lastHarnessConfigRef.current[harnessId]?.availableCommands ?? []),
            };
          }
          setHistory((prev) =>
            prev.map((item) =>
              item.id === threadId
                ? {
                    ...item,
                    cwd: created.cwd,
                    configOptions: mergedOptions,
                    availableCommands:
                      nextSendCommands.length > 0
                        ? nextSendCommands
                        : (item.availableCommands ?? []),
                    modelId: nextModel ?? item.modelId,
                    acpSessionIds: {
                      ...(item.acpSessionIds ?? {}),
                      [harnessId]: created.sessionId,
                    },
                    contextDirtyHarnesses: (item.contextDirtyHarnesses ?? []).filter(
                      (id) => id !== harnessId,
                    ),
                    messages: item.messages.map((m) =>
                      m.id === placeholderId
                        ? {
                            ...m,
                            loadingLabel: tr.app.loadingElaboration,
                            timestamp: `${nextModel ?? harnessId} · ${time}`,
                          }
                        : m,
                    ),
                  }
                : item,
            ),
          );

          void ipc
            .listHarnesses()
            .then((list) => setHarnesses(list))
            .catch(() => undefined);

          if (
            created.bootstrapCheck &&
            !created.bootstrapCheck.ok &&
            created.bootstrapCheck.warning
          ) {
            flashNotice(created.bootstrapCheck.warning);
          }
        } else if (isContextDirty && priorMessages.length > 0) {
          shouldInjectContext = true;
          setHistory((prev) =>
            prev.map((item) =>
              item.id === threadId
                ? {
                    ...item,
                    contextDirtyHarnesses: (item.contextDirtyHarnesses ?? []).filter(
                      (id) => id !== harnessId,
                    ),
                  }
                : item,
            ),
          );
        }

        const blocks: ContentBlock[] = [];
        if (shouldInjectContext) {
          const contextHint = buildConversationContextHint(priorMessages);
          if (contextHint) {
            blocks.push({ type: "text", text: contextHint });
          }
        }
        const promptText = activeReply
          ? `> ${activeReply.excerpt.replace(/\r?\n/g, "\n> ")}\n\n${text}`
          : text;
        if (promptText) {
          blocks.push({ type: "text", text: promptText });
        }

        for (const file of snapshotAttachments) {
          if (file.kind === "image" && file.dataUrl) {
            const commaIdx = file.dataUrl.indexOf(",");
            const base64 = commaIdx !== -1 ? file.dataUrl.slice(commaIdx + 1) : file.dataUrl;
            blocks.push({
              type: "image",
              data: base64,
              mimeType: file.mimeType,
            });
          } else if (file.kind === "file_ref" && file.uri) {
            blocks.push({
              type: "resource_link",
              uri: file.uri,
              name: file.relativePath ?? file.name,
              mimeType: file.mimeType,
            });
          } else if (file.kind === "file" && file.textContent !== undefined) {
            blocks.push({
              type: "resource",
              uri: `file://${cwd}/${file.name}`,
              text: file.textContent,
              mimeType: file.mimeType,
            });
          }
        }

        const response = await ipc.sendAcpPrompt(harnessId, liveSessionId, blocks);

        setHistory((prev) =>
          prev.map((item) => {
            if (item.id !== threadId) return item;
            return {
              ...item,
              isRunning: false,
              meta: formatMessage(
                getTranslations(languageRef.current).app.messagesCountMeta,
                { harness: item.harnessId, count: item.messages.length },
              ),
              messages: item.messages.map((m) => {
                if (m.id !== placeholderId) return m;
                const hasStreamedText = m.content.trim().length > 0;
                const hasToolOrThought =
                  Boolean(m.thought) ||
                  Boolean(m.toolCalls && m.toolCalls.length > 0) ||
                  Boolean(m.permissionRequest);
                const finalContent = hasStreamedText
                  ? m.content
                  : response.text.trim()
                    ? response.text
                    : hasToolOrThought
                      ? ""
                      : formatMessage(
                          getTranslations(languageRef.current).app.turnCompletedFallback,
                          { reason: response.stopReason },
                        );
                return {
                  ...m,
                  content: finalContent,
                  streaming: false,
                  loadingLabel: undefined,
                };
              }),
            };
          }),
        );
      } catch (err) {
        const errorMsg = formatIpcError(err);
        setHistory((prev) =>
          prev.map((item) => {
            if (item.id !== threadId) return item;
            const streamIdx = findLastStreamingIndex(item.messages);
            const targetIdx =
              streamIdx !== -1
                ? streamIdx
                : item.messages.findIndex((m) => m.id === placeholderId);
            if (targetIdx === -1) {
              return { ...item, isRunning: false };
            }
            return {
              ...item,
              isRunning: false,
              messages: item.messages.map((m, idx) =>
                idx === targetIdx
                  ? {
                      ...m,
                      error: errorMsg,
                      streaming: false,
                      loadingLabel: undefined,
                    }
                  : m,
              ),
            };
          }),
        );
      }
    })();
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
    isFullAuto,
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
  const drawerShellWidth = isNormalWindow
    ? "100%"
    : tauriConnected
      ? `min(100vw, max(${MIN_DRAWER_WIDTH_PX}px, ${((clampedWidthPercent / MAX_WIDTH_PERCENT) * 100).toFixed(2)}vw))`
      : `min(${MAX_WIDTH_PERCENT}vw, max(${MIN_DRAWER_WIDTH_PX}px, ${clampedWidthPercent}vw))`;

  return (
    <I18nProvider language={language}>
      {!drawerState.isOpen && !isNormalWindow && (
        <CollapsedHandle
          status={drawerState.status}
          pendingApprovals={drawerState.pendingApprovals}
          permissionProfile={drawerState.permissionProfile}
          isFullscreenSuppressed={drawerState.isFullscreenSuppressed}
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
        }`}
        style={{ width: drawerShellWidth }}
        onMouseEnter={handleDrawerMouseEnter}
        onMouseLeave={handleDrawerMouseLeave}
      >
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
                {!sidebarOpen && (
                  <span className="topbar-harness-pill">
                    {activeHarness?.displayName ?? activeThread.harnessId}
                  </span>
                )}
              </div>
            )}

            <div className="header-right">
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
                drawerIsOpen={drawerState.isOpen}
                activeHarness={activeHarness}
                activeHarnessId={activeThread.harnessId}
                enabledHarnesses={orderedHarnesses.filter(
                  (h) => !(settings.disabledHarnesses ?? []).includes(h.id),
                )}
                bitMascotState={bitMascotState}
                activeMascotDef={activeMascotDef}
                activeMascotEmotion={activeMascotEmotion}
                bitStatusDotClass={bitStatusDotClass}
                bitStatusLabel={bitStatusLabel}
                cwd={activeThread.cwd || settings.defaultCwd || ""}
                cwdCopied={cwdCopied}
                cwdChangeDisabled={activeThread.isRunning || isPickingCwd}
                onCopyCwd={() => {
                  const targetCwd = activeThread.cwd || settings.defaultCwd;
                  if (!targetCwd || !navigator.clipboard?.writeText) return;
                  void navigator.clipboard
                    .writeText(targetCwd)
                    .then(() => {
                      setCwdCopied(true);
                      flashNotice(t.app.cwdCopiedNotice);
                      if (cwdCopyTimerRef.current !== null) {
                        window.clearTimeout(cwdCopyTimerRef.current);
                      }
                      cwdCopyTimerRef.current = window.setTimeout(() => {
                        setCwdCopied(false);
                        cwdCopyTimerRef.current = null;
                      }, 1600);
                    })
                    .catch(() => undefined);
                }}
                onChangeCwd={() => void handleChangeCwd()}
                onSelectHarness={(harnessId) => handleSelectHarness(harnessId)}
                onNewChat={() => handleNewChat()}
                items={history}
                activeId={activeThread.id}
                query={historyQuery}
                searchHits={historySearchHits}
                searchFocusTick={searchFocusTick}
                onQueryChange={setHistoryQuery}
                onSelect={(id) => {
                  setActiveHistoryId(id);
                  setHistory((prev) =>
                    prev
                      .filter((s) => {
                        if (s.id !== id && s.messages.length === 0 && !s.isRunning) {
                          const liveId = acpSessionIdsRef.current[s.id];
                          if (liveId && tauriConnected) {
                            void ipc.closeSession(liveId).catch(() => undefined);
                            delete liveToThreadRef.current[liveId];
                          }
                          delete acpSessionIdsRef.current[s.id];
                          return false;
                        }
                        return true;
                      })
                      .map((s) => (s.id === id ? { ...s, unread: false } : s)),
                  );
                  if (isCompactViewport) {
                    setSidebarOpen(false);
                  }
                }}
                onRename={handleRenameSession}
                onDelete={handleCloseSession}
                onResizeWidth={setSidebarWidth}
                onResetWidth={() => setSidebarWidth(SIDEBAR_DEFAULT_WIDTH)}
                onResizingChange={setIsResizingSidebar}
                onClose={() => setSidebarOpen(false)}
              />

              <div className="chat-main">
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
                            interactive={drawerState.isOpen}
                          />
                        </div>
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
                              onResolvePermission={(msgId, reqId, decision) =>
                                void handleResolvePermission(msgId, reqId, decision)
                              }
                              onResolveUserQuestion={(msgId, reqId, response) =>
                                void handleResolveUserQuestion(msgId, reqId, response)
                              }
                              onJumpToMessage={handleJumpToMessage}
                              onReply={(m) => startReplyToMessage(m)}
                            />
                          );
                        })}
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

                  <form className="composer-card" onSubmit={handleSubmit}>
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
                              ? slashMatches.length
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
                                const cmd = slashMatches[safeIdx];
                                if (cmd) {
                                  setComposerText(`${cmd.name} `);
                                  setAutocompleteDismissed(true);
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
                              onClick={() => {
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
                          </div>
                        ) : (
                          tauriConnected &&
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
                        {activeThread.isRunning && activeLiveSessionId ? (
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
            <SettingsPanel
              ref={settingsPanelRef}
              settings={settings}
              sidebarOpen={sidebarOpen}
              sttConfig={sttConfig}
              sttHasApiKey={sttHasApiKey}
              activeHarnessId={activeThread.harnessId}
              opencodeDbPath={opencodeDbPath}
              harnesses={orderedHarnesses}
              providers={providers}
              mcpServers={mcpServers}
              skillsOverview={skillsOverview}
              mascotsOverview={mascotsOverview}
              isNormalWindow={isNormalWindow}
              supportsAnchoredDrawer={Boolean(drawerState.supportsAnchoredDrawer)}
              onUpdate={(patch) => handleSettingsUpdate(patch)}
              onUpdateSttConfig={handleUpdateSttConfig}
              onSetSttApiKey={handleSetSttApiKey}
              onDeleteSttApiKey={handleDeleteSttApiKey}
              onInitializeHarness={handleInitializeHarness}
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
              onRefreshMascots={handleRefreshMascots}
              onSelectMascot={handleSelectMascot}
              onSaveMascot={handleSaveMascot}
              onDeleteMascot={handleDeleteMascot}
            />
          )}

          {isDragging && (
            <div className="drop-overlay" aria-hidden="true">
              {t.app.dropFilesOverlay}
            </div>
          )}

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
            </>
          )}
        </section>
      </div>

      {handoffState && (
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
            void ipc
              .openInIde(handoffState.plan.cwd)
              .then(() => {
                flashNotice(t.app.handoffIdeOpenedNotice);
                setHandoffState(null);
              })
              .catch((err) => {
                flashNotice(formatIpcError(err));
              });
          }}
        />
      )}
      {pendingSkillDeletes[0] && (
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
      )}
      {pendingMcpDeletes[0] && (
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
      )}
      {pendingMcpSaves[0] && (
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
      )}
      {pendingMascotDeletes[0] && (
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
      )}
      {contextMenu && drawerState.isOpen && !drawerState.isFullscreenSuppressed && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenu.items}
          onClose={() => setContextMenu(null)}
        />
      )}
      <TooltipOverlay />
    </I18nProvider>
  );
}

export default App;
