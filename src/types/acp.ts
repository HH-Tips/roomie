import type { BootstrapCheckResult } from "./providers";

/** Stato connessione di un adapter ACP v1. */
export type AdapterConnectionState =
  | "stopped"
  | "starting"
  | "connected"
  | "auth_required"
  | "disconnected"
  | "error";

export interface SessionCapabilities {
  loadSession: boolean;
  resume: boolean;
  list: boolean;
  close: boolean;
  delete: boolean;
  title: boolean;
  fork: boolean;
}

export interface AuthMethod {
  id: string;
  name: string;
  kind: string;
  description?: string;
  command?: string;
}

export interface AgentCapabilities {
  protocolVersion: number;
  agentName?: string;
  agentVersion?: string;
  supportsImages: boolean;
  supportsMcpHttp?: boolean;
  session: SessionCapabilities;
  authMethods: AuthMethod[];
}

export interface ConfigOptionChoice {
  value: string;
  label: string;
  description?: string;
}

export interface ConfigOption {
  id: string;
  label: string;
  category: string;
  currentValue: string;
  options: ConfigOptionChoice[];
}

export interface AvailableCommand {
  name: string;
  description: string;
  inputHint?: string;
}

export type ContentBlock =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string }
  | { type: "resource_link"; uri: string; name: string; mimeType?: string }
  | { type: "resource"; uri: string; text: string; mimeType?: string };

export type ToolCallStatus = "pending" | "in_progress" | "completed" | "failed";

export interface DiffBlock {
  path: string;
  oldText?: string;
  newText?: string;
  unified: string;
}

export interface ToolCallRecord {
  toolCallId: string;
  title: string;
  kind: string;
  status: ToolCallStatus;
  command?: string;
  output?: string;
  diff?: DiffBlock;
}

export type PermissionDecision =
  | "allow_once"
  | "allow_always"
  | "reject_once"
  | "reject_always";

export interface PermissionRequestItem {
  requestId: string;
  sessionId: string;
  toolCallId: string;
  title: string;
  description: string;
  kind: string;
  command?: string;
  resolved?: PermissionDecision;
}

export interface PermissionRuleEntry {
  harnessId: string;
  toolKind: string;
  decision: string;
  updatedAt: number;
}

export interface TurnUsage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  contextUsed?: number;
  contextLimit?: number;
}

export interface HarnessDescriptor {
  id: string;
  displayName: string;
  priority: number;
  command: string;
  args: string[];
  supportsCustomModels: boolean;
  state: AdapterConnectionState;
  available: boolean;
  resolvedBinary?: string;
  authHint?: string;
  capabilities: AgentCapabilities;
}

export interface CreateSessionResponse {
  sessionId: string;
  harnessId: string;
  cwd: string;
  configOptions: ConfigOption[];
  availableCommands: AvailableCommand[];
  capabilities: AgentCapabilities;
  bootstrapCheck?: BootstrapCheckResult;
}

export interface RuntimeInfo {
  defaultCwd: string;
  opencodeDbPath: string;
}

export type AcpStreamEvent =
  | { kind: "session_text_delta"; sessionId: string; delta: string }
  | { kind: "session_thought_delta"; sessionId: string; delta: string }
  | { kind: "tool_call_update"; sessionId: string; toolCall: ToolCallRecord }
  | { kind: "config_options_updated"; sessionId: string; options: ConfigOption[] }
  | {
      kind: "available_commands_updated";
      sessionId: string;
      commands: AvailableCommand[];
    }
  | { kind: "session_info_updated"; sessionId: string; title: string }
  | {
      kind: "session_status_updated";
      sessionId: string;
      statusKind: "compacted" | "compacting" | "retrying" | string;
      message?: string | null;
      attempt?: number | null;
      maxAttempts?: number | null;
    }
  | { kind: "permission_requested"; request: PermissionRequestItem }
  | {
      kind: "prompt_completed";
      sessionId: string;
      stopReason: string;
      usage?: TurnUsage;
    }
  | {
      kind: "adapter_state_changed";
      harnessId: string;
      state: AdapterConnectionState;
      message?: string;
    };

export interface CustomAdapterConfig {
  id: string;
  displayName: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  resumeTemplate?: string;
}

export type McpServerTransport = "stdio" | "http";

export interface McpServerConfig {
  id: string;
  transport: McpServerTransport;
  enabled: boolean;
  command?: string | null;
  args: string[];
  env: Record<string, string>;
  url?: string | null;
  headers: Record<string, string>;
}

export interface SkillEntry {
  id: string;
  name: string;
  description: string;
  path: string;
  dir: string;
  source: string;
  enabled: boolean;
}

export interface SkillsOverview {
  skillsDir: string;
  extraDirs: string[];
  skills: SkillEntry[];
}

export interface SkillDeleteRequest {
  requestId: string;
  id: string;
  name: string;
  description: string;
  path: string;
  source: string;
}

export interface UserQuestionOption {
  label: string;
  description?: string;
}

export interface UserQuestionItem {
  id: string;
  question: string;
  options: UserQuestionOption[];
  multiSelect: boolean;
  allowCustom: boolean;
  customPlaceholder?: string;
}

export interface UserQuestionAnswer {
  questionId: string;
  selectedOptions: string[];
  customText?: string;
}

export interface UserQuestionResponse {
  cancelled: boolean;
  answers: UserQuestionAnswer[];
}

export interface UserQuestionRequest {
  requestId: string;
  chatId?: string;
  questions: UserQuestionItem[];
  resolved?: UserQuestionResponse;
}

export interface HandoffPlan {
  sessionId: string;
  harnessId: string;
  cwd: string;
  resumeCommand: string;
  closedAcpFirst: boolean;
}
