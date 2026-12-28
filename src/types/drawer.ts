import type {
  AvailableCommand,
  ConfigOption,
  OrchestratorAgentRole,
  OrchestratorMode,
  OrchestratorPhase,
  OrchestratorSessionPair,
  PermissionRequestItem,
  ToolCallRecord,
  TurnUsage,
  UserQuestionRequest,
} from "./acp";

/** Stato operativo aggregato del drawer e dell'handle collassato. */
export type DrawerActivityStatus =
  | "idle"
  | "running"
  | "awaiting_approval"
  | "completed";

/** Profilo permessi ACP v1 (protocollo cooperativo, non sandbox OS). */
export type PermissionProfile = "ask" | "auto_edit" | "full_auto";

/** Tema interfaccia. */
export type ThemeMode = "dark" | "light" | "system";

/** Lingua interfaccia supportata (inglese predefinito). */
export type Language = "en" | "it";

/** Modalità finestra: drawer ancorato in alto oppure finestra nativa con bordi di sistema. */
export type WindowMode = "drawer" | "window";

/** Tab principale nel drawer. */
export type DrawerTab = "chat" | "settings";

/** Configurazione comportamento drawer rispecchiata dal backend Rust. */
export interface DrawerSettings {
  autoHide: boolean;
  hoverDelayMs: number;
  collapseHysteresisMs: number;
  overlayHistory: boolean;
  theme: ThemeMode;
  language: Language;
  windowMode?: WindowMode;
  hotkey: string;
  widthPercent: number;
  heightPx: number;
  pauseHover: boolean;
  permissionProfile: PermissionProfile;
  notificationsEnabled: boolean;
  autostartEnabled: boolean;
  /** In modalità finestra nativa, il tasto di chiusura mantiene roomie nel system tray. */
  closeToTray?: boolean;
  /** Opt-in: espone all'agente un tool MCP `capture_screen` che esclude la finestra roomie. */
  screenCaptureEnabled: boolean;
  monospaceFont: string;
  /** Minuti di inattività dopo cui arrestare automaticamente gli adapter ACP idle (0 = disabilitato). */
  adapterIdleTimeoutMins?: number;
  defaultCwd: string;
  terminalCommand: string;
  ideCommand: string;
  disabledHarnesses: string[];
  harnessOrder: string[];
  /** Ultimo modello selezionato/utilizzato per ciascun harness (`harnessId -> modelId`). */
  lastModels: Record<string, string>;
  /** Ultime opzioni di configurazione ACP (es. modello, livello di reasoning) per ciascun harness. */
  lastConfigOptions: Record<string, Record<string, string>>;
  activeMascot: string;
}

/** Stato live esposto dal backend Rust via IPC/eventi. */
export interface DrawerState {
  isOpen: boolean;
  isPinned: boolean;
  isFullscreenSuppressed: boolean;
  /** True quando la finestra è in modalità normale decorata dal sistema (es. GNOME Wayland). */
  isNormalWindow?: boolean;
  /** True quando il sistema/compositor corrente supporta l'ancoraggio al bordo superiore. */
  supportsAnchoredDrawer?: boolean;
  status: DrawerActivityStatus;
  pendingApprovals: number;
  permissionProfile: PermissionProfile;
}

/** Citazione/risposta a un messaggio precedente (stile WhatsApp). */
export interface ReplyQuote {
  messageId: string;
  role: "assistant" | "user";
  excerpt: string;
}

/** Allegato strutturato visualizzato sopra il messaggio. */
export interface MessageAttachment {
  id: string;
  name: string;
  kind: "file" | "file_ref" | "image";
  mimeType?: string;
  sizeBytes?: number;
  relativePath?: string;
  /** Anteprima immagine compatta (data URL) per visualizzazione sopra il messaggio. */
  previewDataUrl?: string;
}

/** Riepilogo compatto telemetria a fine turno. */
export interface TurnTelemetry {
  durationMs?: number;
  toolCallsCount?: number;
  usage?: TurnUsage;
}

/** Proposta di piano prodotta dall'orchestratore in modalità Plan. */
export interface OrchestratorPlanProposal {
  planId: string;
  summary: string;
  plan: string;
  verification?: string | null;
  iteration: number;
  orchestratorHarnessId: string;
  orchestratorModelId: string;
  executorHarnessId: string;
  executorModelId: string;
  status: "pending" | "approved" | "rejected";
}

/** Messaggio arricchito nella chat con tool call, diff e richieste permessi ACP v1. */
export interface ChatMessage {
  id: string;
  role: "assistant" | "user";
  content: string;
  thought?: string;
  error?: string;
  loadingLabel?: string;
  timestamp: string;
  streaming?: boolean;
  compacted?: boolean;
  retryStatus?: { attempt?: number; maxAttempts?: number; message?: string };
  replyTo?: ReplyQuote;
  toolCalls?: ToolCallRecord[];
  /** True quando la prima tool call del messaggio è avvenuta dopo del testo. */
  toolCallsAfterText?: boolean;
  permissionRequest?: PermissionRequestItem;
  questionRequest?: UserQuestionRequest;
  attachments?: Array<MessageAttachment | string>;
  telemetry?: TurnTelemetry;
  /** Metadati ruolo per chat in modalità orchestratore cross-harness. */
  agentRole?: OrchestratorAgentRole;
  agentPhase?: OrchestratorPhase;
  agentHarnessId?: string;
  agentModelId?: string;
  agentIteration?: number;
  planProposal?: OrchestratorPlanProposal;
}

/** Prompt accodato mentre un turno è in corso. */
export interface QueuedPrompt {
  id: string;
  text: string;
  attachments: Array<{
    id: string;
    name: string;
    kind: "file" | "file_ref" | "image";
    mimeType: string;
    sizeBytes?: number;
    dataUrl?: string;
    thumbnailDataUrl?: string;
    textContent?: string;
    uri?: string;
    relativePath?: string;
    absolutePath?: string;
  }>;
  replyTo?: ReplyQuote | null;
}

/** Template prompt / comando `/` personalizzato dall'utente. */
export interface PromptSnippet {
  id: string;
  trigger: string;
  title: string;
  content: string;
  showInStarter: boolean;
}

/** Sessione persistente visualizzata nei tab paralleli e nella cronologia. */
export interface HistoryItem {
  id: string;
  group: "Oggi" | "Ieri";
  title: string;
  meta: string;
  harnessId: string;
  modelId: string;
  cwd: string;
  pinned?: boolean;
  createdAt?: number;
  updatedAt?: number;
  disconnected?: boolean;
  isRunning?: boolean;
  unread?: boolean;
  configOptions?: ConfigOption[];
  availableCommands?: AvailableCommand[];
  /** Mappa persistita `harnessId -> sessionId` ACP per riagganciare la sessione dopo un riavvio. */
  acpSessionIds?: Record<string, string>;
  /** Harness che avevano già una sessione ma non hanno visto i turni più recenti (cross-harness). */
  contextDirtyHarnesses?: string[];
  /** Opt-in per singola chat: abilita il tool MCP `capture_screen` (disattivato di default). */
  screenCaptureEnabled?: boolean;
  /** Modalità corrente quando `harnessId === "orchestrator"` (`plan` | `build`). */
  orchestratorMode?: OrchestratorMode;
  /** Sessioni ACP reali associate ai ruoli Orchestratore ed Esecutore. */
  orchestratorSessions?: OrchestratorSessionPair;
  /** Chat temporanea: non viene salvata su `roomie.db` / `history.json`. */
  temporary?: boolean;
  /** Directory temporanea gestita da `roomie` assegnata alla chat temporanea. */
  tempCwd?: string;
  messages: ChatMessage[];
}

export interface HistorySearchHit {
  sessionId: string;
  messageId?: string | null;
  snippet: string;
}

export interface ErrorPayload {
  code: string;
  message: string;
}
