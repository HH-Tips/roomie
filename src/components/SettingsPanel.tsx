import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useState,
  type ReactNode,
} from "react";
import {
  AppWindow,
  BookOpen,
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Contrast,
  Eye,
  KeyRound,
  Languages,
  Moon,
  PanelTop,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Smile,
  Sparkles,
  Sun,
  Trash2,
} from "lucide-react";
import {
  BitMascot,
  type BitMascotEmotion,
  type BitMascotState,
} from "@/components/BitMascot";
import { CustomSelect } from "@/components/CustomSelect";
import { MascotDeleteModal } from "@/components/MascotDeleteModal";
import { MascotEditModal } from "@/components/MascotEditModal";
import { McpDeleteModal } from "@/components/McpDeleteModal";
import { SkillDeleteModal } from "@/components/SkillDeleteModal";
import { UnsavedSettingsModal } from "@/components/UnsavedSettingsModal";
import { formatMessage, LANGUAGE_OPTIONS, useI18n } from "@/lib/i18n";
import { formatIpcError } from "@/lib/ipc";
import { buildProviderEnvVarName, validateProviderBaseUrl } from "@/lib/security";
import type {
  CustomProviderConfig,
  DrawerSettings,
  HarnessDescriptor,
  Language,
  MascotDefinition,
  MascotsOverview,
  McpServerConfig,
  McpServerTransport,
  PermissionProfile,
  ProviderProtocol,
  SaveProviderResponse,
  SkillEntry,
  SkillsOverview,
  SttBackendKind,
  SttConfig,
  ThemeMode,
  WindowMode,
} from "@/types";

type SettingsSection =
  | "general"
  | "harnesses"
  | "providers"
  | "mcp"
  | "skills"
  | "mascot";

export interface SettingsPanelHandle {
  requestLeave: (action: () => void) => void;
}

interface GeneralDraft {
  theme: ThemeMode;
  language: Language;
  windowMode: WindowMode;
  pauseHover: boolean;
  autoHide: boolean;
  collapseHysteresisMs: number;
  notificationsEnabled: boolean;
  hotkey: string;
  autostartEnabled: boolean;
  closeToTray: boolean;
  permissionProfile: PermissionProfile;
  defaultCwd: string;
  terminalCommand: string;
  ideCommand: string;
}

function buildGeneralDraft(settings: DrawerSettings): GeneralDraft {
  return {
    theme: settings.theme,
    language: (settings.language ?? "en") as Language,
    windowMode: (settings.windowMode ?? "drawer") as WindowMode,
    pauseHover: settings.pauseHover,
    autoHide: settings.autoHide,
    collapseHysteresisMs: settings.collapseHysteresisMs,
    notificationsEnabled: settings.notificationsEnabled,
    hotkey: settings.hotkey,
    autostartEnabled: settings.autostartEnabled,
    closeToTray: settings.closeToTray ?? true,
    permissionProfile: settings.permissionProfile,
    defaultCwd: settings.defaultCwd,
    terminalCommand: settings.terminalCommand,
    ideCommand: settings.ideCommand,
  };
}

function diffGeneralSettings(
  draft: GeneralDraft,
  settings: DrawerSettings,
): Partial<DrawerSettings> {
  const patch: Partial<DrawerSettings> = {};
  if (draft.theme !== settings.theme) patch.theme = draft.theme;
  if (draft.language !== (settings.language ?? "en")) patch.language = draft.language;
  if (draft.windowMode !== (settings.windowMode ?? "drawer")) patch.windowMode = draft.windowMode;
  if (draft.pauseHover !== settings.pauseHover) patch.pauseHover = draft.pauseHover;
  if (draft.autoHide !== settings.autoHide) patch.autoHide = draft.autoHide;
  if (draft.collapseHysteresisMs !== settings.collapseHysteresisMs) {
    patch.collapseHysteresisMs = draft.collapseHysteresisMs;
  }
  if (draft.notificationsEnabled !== settings.notificationsEnabled) {
    patch.notificationsEnabled = draft.notificationsEnabled;
  }
  const trimmedHotkey = draft.hotkey.trim();
  if (trimmedHotkey !== settings.hotkey.trim()) patch.hotkey = trimmedHotkey;
  if (draft.autostartEnabled !== settings.autostartEnabled) {
    patch.autostartEnabled = draft.autostartEnabled;
  }
  if (draft.closeToTray !== (settings.closeToTray ?? true)) {
    patch.closeToTray = draft.closeToTray;
  }
  if (draft.permissionProfile !== settings.permissionProfile) {
    patch.permissionProfile = draft.permissionProfile;
  }
  if (draft.defaultCwd !== settings.defaultCwd) patch.defaultCwd = draft.defaultCwd;
  if (draft.terminalCommand !== settings.terminalCommand) {
    patch.terminalCommand = draft.terminalCommand;
  }
  if (draft.ideCommand !== settings.ideCommand) patch.ideCommand = draft.ideCommand;
  return patch;
}

function isSttConfigEqual(a: SttConfig, b: SttConfig): boolean {
  return (
    a.backend === b.backend &&
    (a.whisperBinary ?? "") === (b.whisperBinary ?? "") &&
    (a.apiEndpoint ?? "") === (b.apiEndpoint ?? "") &&
    (a.model ?? "") === (b.model ?? "") &&
    (a.language ?? "") === (b.language ?? "")
  );
}

interface SettingsPanelProps {
  settings: DrawerSettings;
  sidebarOpen?: boolean;
  sttConfig: SttConfig;
  sttHasApiKey: boolean;
  activeHarnessId: string;
  opencodeDbPath: string;
  harnesses: HarnessDescriptor[];
  providers: CustomProviderConfig[];
  mcpServers: McpServerConfig[];
  skillsOverview: SkillsOverview;
  mascotsOverview: MascotsOverview;
  isNormalWindow: boolean;
  supportsAnchoredDrawer: boolean;
  onUpdate: (patch: Partial<DrawerSettings>) => Promise<void> | void;
  onUpdateSttConfig: (config: SttConfig) => Promise<void>;
  onSetSttApiKey: (secret: string) => Promise<void>;
  onDeleteSttApiKey: () => Promise<void>;
  onInitializeHarness: (harnessId: string) => Promise<void>;
  onAddProvider: (
    provider: CustomProviderConfig,
    apiKey: string,
  ) => Promise<SaveProviderResponse>;
  onRefreshProviderModels: (providerId: string) => Promise<SaveProviderResponse>;
  onSetProviderModelsEnabled: (
    providerId: string,
    modelIds: string[],
    enabled: boolean,
  ) => Promise<void>;
  onDeleteProvider: (providerId: string, secretRef: string) => Promise<void>;
  onSaveMcpServer: (server: McpServerConfig) => Promise<McpServerConfig[]>;
  onSetMcpServerEnabled: (id: string, enabled: boolean) => Promise<void>;
  onDeleteMcpServer: (id: string) => Promise<void>;
  onRefreshSkills: () => Promise<void>;
  onSetSkillEnabled: (id: string, enabled: boolean) => Promise<void>;
  onAddSkillDir: (dir: string) => Promise<SkillsOverview>;
  onRemoveSkillDir: (dir: string) => Promise<void>;
  onDeleteSkill: (id: string) => Promise<void>;
  onRefreshMascots: () => Promise<void>;
  onSelectMascot: (id: string) => Promise<void>;
  onSaveMascot: (mascot: MascotDefinition) => Promise<void>;
  onDeleteMascot: (id: string) => Promise<void>;
}

const PROFILES: Array<{ id: PermissionProfile; label: string }> = [
  { id: "ask", label: "Ask" },
  { id: "auto_edit", label: "Auto-Edit" },
  { id: "full_auto", label: "Full-Auto" },
];

function parseCommandArgs(input: string): string[] {
  const args: string[] = [];
  let current = "";
  let inToken = false;
  let quote: "'" | '"' | null = null;
  let escaped = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (escaped) {
      current += ch;
      inToken = true;
      escaped = false;
      continue;
    }
    if (ch === "\\" && quote !== "'") {
      escaped = true;
      inToken = true;
      continue;
    }
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      inToken = true;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      inToken = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (inToken) {
        args.push(current);
        current = "";
        inToken = false;
      }
      continue;
    }
    current += ch;
    inToken = true;
  }
  if (escaped) {
    current += "\\";
  }
  if (inToken) {
    args.push(current);
  }
  return args;
}

function formatContextShort(tokens?: number | null): string | null {
  if (!tokens) return null;
  if (tokens % 1024 === 0) return `${tokens / 1024}K`;
  if (tokens >= 1000) return `${Math.round(tokens / 1000)}K`;
  return `${tokens}`;
}

function harnessDotClass(h: HarnessDescriptor, enabled: boolean): string {
  if (!enabled || !h.available) return "";
  switch (h.state) {
    case "connected":
      return "green";
    case "auth_required":
      return "amber";
    case "error":
      return "coral";
    default:
      return "blue";
  }
}

function Toggle({
  checked,
  label,
  compact = false,
  onChange,
}: {
  checked: boolean;
  label: string;
  compact?: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className={`toggle-switch${compact ? " is-compact" : ""}${checked ? " is-on" : ""}`}
      onClick={() => onChange(!checked)}
    >
      <span className="toggle-switch-thumb" aria-hidden="true" />
    </button>
  );
}

function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="settings-group">
      <h3 className="settings-group-title">{title}</h3>
      <div className="settings-list">{children}</div>
    </section>
  );
}

function SettingsRow({
  title,
  desc,
  stacked = false,
  children,
}: {
  title: string;
  desc?: ReactNode;
  stacked?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={`settings-row${stacked ? " stacked" : ""}`}>
      <div className="settings-row-label">
        <div className="setting-title">{title}</div>
        {desc && <div className="setting-desc">{desc}</div>}
      </div>
      <div className="settings-row-control">{children}</div>
    </div>
  );
}

export const SettingsPanel = forwardRef<SettingsPanelHandle, SettingsPanelProps>(
  function SettingsPanel(
    {
      settings,
      sidebarOpen = true,
      sttConfig,
      sttHasApiKey,
      activeHarnessId,
      opencodeDbPath,
      harnesses,
      providers,
      mcpServers,
      skillsOverview,
      mascotsOverview,
      isNormalWindow,
      supportsAnchoredDrawer,
      onUpdate,
      onUpdateSttConfig,
      onSetSttApiKey,
      onDeleteSttApiKey,
      onInitializeHarness,
      onAddProvider,
      onRefreshProviderModels,
      onSetProviderModelsEnabled,
      onDeleteProvider,
      onSaveMcpServer,
      onSetMcpServerEnabled,
      onDeleteMcpServer,
      onRefreshSkills,
      onSetSkillEnabled,
      onAddSkillDir,
      onRemoveSkillDir,
      onDeleteSkill,
      onRefreshMascots,
      onSelectMascot,
      onSaveMascot,
      onDeleteMascot,
    }: SettingsPanelProps,
    ref,
  ) {
  const { language, t } = useI18n();
  const [section, setSection] = useState<SettingsSection>("general");

  const themes: Array<{ id: ThemeMode; label: string; icon: typeof Moon }> = [
    { id: "dark", label: t.settings.general.themeDark, icon: Moon },
    { id: "light", label: t.settings.general.themeLight, icon: Sun },
    { id: "system", label: t.settings.general.themeSystem, icon: Contrast },
  ];

  const sections: Array<{
    id: SettingsSection;
    label: string;
    icon: typeof SlidersHorizontal;
  }> = [
    { id: "general", label: t.settings.sections.general, icon: SlidersHorizontal },
    { id: "harnesses", label: t.settings.sections.harnesses, icon: Bot },
    { id: "providers", label: t.settings.sections.providers, icon: Sparkles },
    { id: "mcp", label: t.settings.sections.mcp, icon: Plug },
    { id: "skills", label: t.settings.sections.skills, icon: BookOpen },
    { id: "mascot", label: t.settings.sections.mascot, icon: Smile },
  ];

  const [generalDraft, setGeneralDraft] = useState<GeneralDraft>(() =>
    buildGeneralDraft(settings),
  );
  const [sttDraft, setSttDraft] = useState<SttConfig>(sttConfig);
  const [sttApiKeyDraft, setSttApiKeyDraft] = useState("");
  const [generalSaving, setGeneralSaving] = useState(false);
  const [generalNotice, setGeneralNotice] = useState<string | null>(null);
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [sttSaving, setSttSaving] = useState(false);
  const [pendingLeaveAction, setPendingLeaveAction] = useState<(() => void) | null>(
    null,
  );

  const generalPatch = diffGeneralSettings(generalDraft, settings);
  const hasSettingsDiff = Object.keys(generalPatch).length > 0;
  const hasSttDiff = !isSttConfigEqual(sttDraft, sttConfig);
  const hasGeneralChanges = hasSettingsDiff || hasSttDiff;

  useEffect(() => {
    if (!hasSettingsDiff) {
      setGeneralDraft(buildGeneralDraft(settings));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    settings.theme,
    settings.language,
    settings.windowMode,
    settings.pauseHover,
    settings.autoHide,
    settings.collapseHysteresisMs,
    settings.notificationsEnabled,
    settings.hotkey,
    settings.autostartEnabled,
    settings.closeToTray,
    settings.permissionProfile,
    settings.defaultCwd,
    settings.terminalCommand,
    settings.ideCommand,
  ]);

  useEffect(() => {
    if (!hasSttDiff) {
      setSttDraft(sttConfig);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    sttConfig.backend,
    sttConfig.whisperBinary,
    sttConfig.apiEndpoint,
    sttConfig.model,
    sttConfig.language,
  ]);

  const updateGeneralDraft = (patch: Partial<GeneralDraft>) => {
    setGeneralNotice(null);
    setGeneralError(null);
    setGeneralDraft((prev) => ({ ...prev, ...patch }));
  };

  const handleApplyGeneral = async (): Promise<boolean> => {
    setGeneralSaving(true);
    setGeneralNotice(null);
    setGeneralError(null);
    try {
      const patch = diffGeneralSettings(generalDraft, settings);
      if (Object.keys(patch).length > 0) {
        await onUpdate(patch);
      }
      if (!isSttConfigEqual(sttDraft, sttConfig)) {
        await onUpdateSttConfig(sttDraft);
      }
      setGeneralNotice(t.settings.general.changesSaved);
      return true;
    } catch (err) {
      setGeneralError(formatIpcError(err));
      return false;
    } finally {
      setGeneralSaving(false);
    }
  };

  const handleDiscardGeneral = () => {
    setGeneralDraft(buildGeneralDraft(settings));
    setSttDraft(sttConfig);
    setGeneralNotice(null);
    setGeneralError(null);
  };

  const requestLeaveGeneral = (action: () => void) => {
    if (section === "general" && hasGeneralChanges) {
      setPendingLeaveAction(() => action);
      return;
    }
    action();
  };

  useImperativeHandle(
    ref,
    () => ({
      requestLeave: requestLeaveGeneral,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [section, hasGeneralChanges],
  );

  const handleSaveSttKey = async () => {
    const trimmed = sttApiKeyDraft.trim();
    if (!trimmed) return;
    setSttSaving(true);
    setGeneralNotice(null);
    setGeneralError(null);
    try {
      await onSetSttApiKey(trimmed);
      setSttApiKeyDraft("");
      setGeneralNotice(t.settings.general.sttApiKeySaved);
    } catch (err) {
      setGeneralError(formatIpcError(err));
    } finally {
      setSttSaving(false);
    }
  };

  const handleDeleteSttKey = async () => {
    setSttSaving(true);
    setGeneralNotice(null);
    setGeneralError(null);
    try {
      await onDeleteSttApiKey();
    } catch (err) {
      setGeneralError(formatIpcError(err));
    } finally {
      setSttSaving(false);
    }
  };

  // Stato form Provider Remoti
  const [pId, setPId] = useState("");
  const [pName, setPName] = useState("");
  const [pProtocol, setPProtocol] = useState<ProviderProtocol>("openai-compatible");
  const [pBaseUrl, setPBaseUrl] = useState("https://api.openai.com/v1");
  const [pModelId, setPModelId] = useState("");
  const [pApiKey, setPApiKey] = useState("");
  const [pError, setPError] = useState<string | null>(null);
  const [pNotice, setPNotice] = useState<string | null>(null);
  const [savingProvider, setSavingProvider] = useState(false);
  const [refreshingProviderId, setRefreshingProviderId] = useState<string | null>(null);
  const [expandedProviders, setExpandedProviders] = useState<Record<string, boolean>>({});
  const [providerModelFilter, setProviderModelFilter] = useState<Record<string, string>>({});

  const [connectingHarness, setConnectingHarness] = useState<string | null>(null);
  const [harnessNotice, setHarnessNotice] = useState<Record<string, string>>({});

  // Stato form User MCP
  const [mcpId, setMcpId] = useState("");
  const [mcpTransport, setMcpTransport] = useState<McpServerTransport>("stdio");
  const [mcpCommand, setMcpCommand] = useState("");
  const [mcpArgs, setMcpArgs] = useState("");
  const [mcpEnvText, setMcpEnvText] = useState("");
  const [mcpUrl, setMcpUrl] = useState("");
  const [mcpHeadersText, setMcpHeadersText] = useState("");
  const [mcpError, setMcpError] = useState<string | null>(null);
  const [mcpNotice, setMcpNotice] = useState<string | null>(null);
  const [savingMcp, setSavingMcp] = useState(false);

  // Stato gestione Roomie Skills
  const [newSkillDir, setNewSkillDir] = useState("");
  const [skillDirError, setSkillDirError] = useState<string | null>(null);
  const [skillActionError, setSkillActionError] = useState<string | null>(null);
  const [skillToDelete, setSkillToDelete] = useState<SkillEntry | null>(null);
  const [deletingSkillId, setDeletingSkillId] = useState<string | null>(null);
  const [refreshingSkills, setRefreshingSkills] = useState(false);

  // Stato conferma eliminazione server MCP
  const [mcpToDelete, setMcpToDelete] = useState<McpServerConfig | null>(null);
  const [deletingMcpId, setDeletingMcpId] = useState<string | null>(null);

  // Stato gestione Mascotte
  const [mascotPreviewMode, setMascotPreviewMode] = useState<
    "idle" | "happy" | "thinking" | "permission" | "full_auto" | "love"
  >("idle");
  const [refreshingMascots, setRefreshingMascots] = useState(false);
  const [mascotActionError, setMascotActionError] = useState<string | null>(null);
  const [mascotToEdit, setMascotToEdit] = useState<MascotDefinition | null>(null);
  const [savingMascot, setSavingMascot] = useState(false);
  const [mascotToDelete, setMascotToDelete] = useState<MascotDefinition | null>(null);
  const [deletingMascotId, setDeletingMascotId] = useState<string | null>(null);

  const handleRefreshMascotsClick = async () => {
    setRefreshingMascots(true);
    setMascotActionError(null);
    try {
      await onRefreshMascots();
    } catch (err) {
      setMascotActionError(formatIpcError(err));
    } finally {
      setRefreshingMascots(false);
    }
  };

  const handleSelectMascotClick = async (id: string) => {
    setMascotActionError(null);
    try {
      await onSelectMascot(id);
    } catch (err) {
      setMascotActionError(formatIpcError(err));
    }
  };

  const handleSaveMascotSubmit = async (updated: MascotDefinition) => {
    setSavingMascot(true);
    setMascotActionError(null);
    try {
      await onSaveMascot(updated);
      setMascotToEdit(null);
    } finally {
      setSavingMascot(false);
    }
  };

  const handleConfirmDeleteMascot = async () => {
    if (!mascotToDelete) return;
    setMascotActionError(null);
    setDeletingMascotId(mascotToDelete.id);
    try {
      await onDeleteMascot(mascotToDelete.id);
      setMascotToDelete(null);
    } catch (err) {
      setMascotActionError(formatIpcError(err));
      setMascotToDelete(null);
    } finally {
      setDeletingMascotId(null);
    }
  };

  const handleDeleteProviderClick = async (providerId: string, secretRef: string) => {
    setPError(null);
    setPNotice(null);
    try {
      await onDeleteProvider(providerId, secretRef);
    } catch (err) {
      setPError(formatIpcError(err));
    }
  };

  const handleToggleMcpEnabled = async (id: string, enabled: boolean) => {
    setMcpError(null);
    setMcpNotice(null);
    try {
      await onSetMcpServerEnabled(id, enabled);
    } catch (err) {
      setMcpError(formatIpcError(err));
    }
  };

  const handleConfirmDeleteMcp = async () => {
    if (!mcpToDelete) return;
    setMcpError(null);
    setDeletingMcpId(mcpToDelete.id);
    try {
      await onDeleteMcpServer(mcpToDelete.id);
      setMcpToDelete(null);
    } catch (err) {
      setMcpError(formatIpcError(err));
      setMcpToDelete(null);
    } finally {
      setDeletingMcpId(null);
    }
  };

  const handleRefreshSkillsClick = async () => {
    setRefreshingSkills(true);
    setSkillDirError(null);
    setSkillActionError(null);
    try {
      await onRefreshSkills();
    } catch (err) {
      setSkillActionError(formatIpcError(err));
    } finally {
      setRefreshingSkills(false);
    }
  };

  const handleToggleSkillEnabled = async (id: string, enabled: boolean) => {
    setSkillActionError(null);
    try {
      await onSetSkillEnabled(id, enabled);
    } catch (err) {
      setSkillActionError(formatIpcError(err));
    }
  };

  const handleRemoveSkillDirClick = async (dir: string) => {
    setSkillDirError(null);
    try {
      await onRemoveSkillDir(dir);
    } catch (err) {
      setSkillDirError(formatIpcError(err));
    }
  };

  const handleConfirmDeleteSkill = async () => {
    if (!skillToDelete) return;
    setSkillActionError(null);
    setDeletingSkillId(skillToDelete.id);
    try {
      await onDeleteSkill(skillToDelete.id);
      setSkillToDelete(null);
    } catch (err) {
      setSkillActionError(formatIpcError(err));
      setSkillToDelete(null);
    } finally {
      setDeletingSkillId(null);
    }
  };

  const handleAddSkillDirClick = async () => {
    setSkillDirError(null);
    const trimmed = newSkillDir.trim();
    if (!trimmed) {
      setSkillDirError(t.settings.skills.addDirRequiredError);
      return;
    }
    try {
      await onAddSkillDir(trimmed);
      setNewSkillDir("");
    } catch (err) {
      setSkillDirError(formatIpcError(err));
    }
  };

  const handleSaveMcp = async () => {
    setMcpError(null);
    setMcpNotice(null);

    const trimmedId = mcpId.trim();
    if (!trimmedId || !/^[a-zA-Z0-9_-]+$/.test(trimmedId)) {
      setMcpError(t.settings.mcp.idInvalidError);
      return;
    }
    const lowerId = trimmedId.toLowerCase();
    if (lowerId === "roomie-screen" || lowerId === "roomie-skills") {
      setMcpError(t.settings.mcp.reservedIdError);
      return;
    }

    const env: Record<string, string> = {};
    const headers: Record<string, string> = {};
    let parsedArgs: string[] = [];

    if (mcpTransport === "stdio") {
      if (!mcpCommand.trim()) {
        setMcpError(t.settings.mcp.stdioCommandRequiredError);
        return;
      }
      parsedArgs = parseCommandArgs(mcpArgs);
      for (const line of mcpEnvText.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const eqIdx = trimmed.indexOf("=");
        if (eqIdx <= 0) {
          setMcpError(
            formatMessage(t.settings.mcp.invalidEnvLineError, { line: trimmed }),
          );
          return;
        }
        const key = trimmed.slice(0, eqIdx).trim();
        const value = trimmed.slice(eqIdx + 1).trim();
        env[key] = value;
      }
    } else {
      const trimmedUrl = mcpUrl.trim();
      if (!trimmedUrl.startsWith("http://") && !trimmedUrl.startsWith("https://")) {
        setMcpError(t.settings.mcp.httpUrlInvalidError);
        return;
      }
      for (const line of mcpHeadersText.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const colonIdx = trimmed.indexOf(":");
        if (colonIdx <= 0) {
          setMcpError(
            formatMessage(t.settings.mcp.invalidHeaderLineError, { line: trimmed }),
          );
          return;
        }
        const key = trimmed.slice(0, colonIdx).trim();
        const value = trimmed.slice(colonIdx + 1).trim();
        headers[key] = value;
      }
    }

    const nextServer: McpServerConfig = {
      id: trimmedId,
      transport: mcpTransport,
      enabled: true,
      command: mcpTransport === "stdio" ? mcpCommand.trim() : null,
      args: parsedArgs,
      env,
      url: mcpTransport === "http" ? mcpUrl.trim() : null,
      headers,
    };

    setSavingMcp(true);
    try {
      await onSaveMcpServer(nextServer);
      setMcpId("");
      setMcpCommand("");
      setMcpArgs("");
      setMcpEnvText("");
      setMcpUrl("");
      setMcpHeadersText("");
      setMcpNotice(
        formatMessage(t.settings.mcp.savedNotice, { id: nextServer.id }),
      );
    } catch (err) {
      setMcpError(formatIpcError(err));
    } finally {
      setSavingMcp(false);
    }
  };

  const handleSaveProvider = async () => {
    setPError(null);
    setPNotice(null);

    const trimmedId = pId.trim();
    if (!trimmedId || !/^[a-zA-Z0-9_-]+$/.test(trimmedId)) {
      setPError(t.settings.providers.idInvalidError);
      return;
    }
    if (!pName.trim()) {
      setPError(t.settings.providers.nameRequiredError);
      return;
    }
    const urlError = validateProviderBaseUrl(pProtocol, pBaseUrl, language);
    if (urlError) {
      setPError(urlError);
      return;
    }

    const secretRef = `provider:${trimmedId}`;
    const nextProvider: CustomProviderConfig = {
      id: trimmedId,
      displayName: pName.trim(),
      protocol: pProtocol,
      baseUrl: pBaseUrl.trim().replace(/\/+$/, ""),
      models: pModelId.trim()
        ? [
            {
              id: pModelId.trim(),
              label: pModelId.trim(),
              supportsImages: false,
              pinned: true,
              enabled: true,
            },
          ]
        : [],
      secretRef,
      hasSecret: Boolean(pApiKey.trim()),
    };

    setSavingProvider(true);
    try {
      const res = await onAddProvider(nextProvider, pApiKey);
      setPApiKey("");
      setPId("");
      setPName("");
      setPModelId("");
      const envHint = `{env:${buildProviderEnvVarName(nextProvider.id)}}`;
      if (res.fetchWarning) {
        setPNotice(
          formatMessage(t.settings.providers.savedWithWarning, {
            id: nextProvider.id,
            envHint,
            warning: res.fetchWarning,
          }),
        );
      } else {
        setPNotice(
          formatMessage(t.settings.providers.savedAndImported, {
            id: nextProvider.id,
            count: res.importedCount,
            envHint,
          }),
        );
      }
    } catch (err) {
      setPError(
        formatIpcError(err) || t.settings.providers.validationFallbackError,
      );
    } finally {
      setSavingProvider(false);
    }
  };

  const handleRefreshProvider = async (providerId: string) => {
    setRefreshingProviderId(providerId);
    setPError(null);
    setPNotice(null);
    try {
      const res = await onRefreshProviderModels(providerId);
      setPNotice(
        res.fetchWarning
          ? res.fetchWarning
          : formatMessage(t.settings.providers.refreshedModels, {
              id: providerId,
              count: res.importedCount,
            }),
      );
    } catch (err) {
      setPError(formatIpcError(err));
    } finally {
      setRefreshingProviderId(null);
    }
  };

  const handleTestHarness = async (harnessId: string) => {
    setConnectingHarness(harnessId);
    setHarnessNotice((prev) => {
      const copy = { ...prev };
      delete copy[harnessId];
      return copy;
    });
    try {
      await onInitializeHarness(harnessId);
      setHarnessNotice((prev) => ({
        ...prev,
        [harnessId]: t.settings.harnesses.handshakeCompleted,
      }));
    } catch (err) {
      setHarnessNotice((prev) => ({
        ...prev,
        [harnessId]: formatIpcError(err),
      }));
    } finally {
      setConnectingHarness(null);
    }
  };

  const getSectionBadge = (id: SettingsSection): number | null => {
    if (id === "harnesses") {
      return harnesses.filter((h) => h.available).length;
    }
    if (id === "providers") {
      return providers.length > 0 ? providers.length : null;
    }
    if (id === "mcp") {
      const enabledCount = mcpServers.filter((m) => m.enabled).length;
      return enabledCount > 0 ? enabledCount : null;
    }
    if (id === "skills") {
      const enabledCount = skillsOverview.skills.filter((sk) => sk.enabled).length;
      return enabledCount > 0 ? enabledCount : null;
    }
    if (id === "mascot") {
      return mascotsOverview.mascots.length > 1 ? mascotsOverview.mascots.length : null;
    }
    return null;
  };

  return (
    <div
      role="tabpanel"
      id="panel-settings"
      aria-labelledby="tab-settings"
      className="settings-panel"
    >
      <nav
        id="settings-sidebar"
        className={`settings-sidebar${sidebarOpen ? "" : " is-collapsed"}`}
        role="tablist"
        aria-orientation="vertical"
        aria-label={t.settings.subnavAriaLabel}
        aria-hidden={!sidebarOpen}
      >
        <div className="settings-sidebar-heading">{t.app.tabSettings}</div>
        <div className="settings-sidebar-list">
          {sections.map((s) => {
            const Icon = s.icon;
            const badge = getSectionBadge(s.id);
            const showDirtyDot = s.id === "general" && hasGeneralChanges;
            return (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={section === s.id}
                className={`settings-subnav-btn${section === s.id ? " is-active" : ""}`}
                onClick={() => {
                  if (s.id === section) return;
                  requestLeaveGeneral(() => setSection(s.id));
                }}
              >
                <span className="settings-subnav-left">
                  <Icon size={15} className="settings-subnav-icon" aria-hidden="true" />
                  <span className="settings-subnav-label">{s.label}</span>
                </span>
                {showDirtyDot ? (
                  <span className="settings-dirty-dot" aria-hidden="true" />
                ) : badge !== null ? (
                  <span className="settings-subnav-badge">{badge}</span>
                ) : null}
              </button>
            );
          })}
        </div>
      </nav>

      <div className="settings-content-col">
      <div className="settings-scroll">
        {section === "general" && (
          <div className="settings-stack">
            <header className="settings-section-header">
              <h2 className="settings-section-title">{t.settings.sections.general}</h2>
              <p className="settings-intro">{t.settings.general.subtitle}</p>
            </header>
            <SettingsGroup title={t.settings.general.appearanceGroup}>
              <SettingsRow title={t.settings.general.themeLabel}>
                <div
                  role="radiogroup"
                  aria-label={t.settings.general.themeAriaLabel}
                  className="theme-grid"
                >
                  {themes.map(({ id, label, icon: Icon }) => (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={generalDraft.theme === id}
                      className="theme-btn"
                      onClick={() => updateGeneralDraft({ theme: id })}
                    >
                      <Icon size={13} aria-hidden="true" />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>
              </SettingsRow>

              <SettingsRow title={t.settings.general.languageLabel}>
                <div
                  role="radiogroup"
                  aria-label={t.settings.general.languageAriaLabel}
                  className="theme-grid"
                >
                  {LANGUAGE_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={generalDraft.language === opt.id}
                      className="theme-btn"
                      onClick={() => updateGeneralDraft({ language: opt.id as Language })}
                    >
                      <Languages size={13} aria-hidden="true" />
                      <span>{opt.label}</span>
                    </button>
                  ))}
                </div>
              </SettingsRow>
            </SettingsGroup>

            <SettingsGroup title={t.settings.general.drawerGroup}>
              {supportsAnchoredDrawer && (
                <SettingsRow
                  title={t.settings.general.windowModeTitle}
                  desc={t.settings.general.windowModeRestartHint}
                >
                  <div
                    role="radiogroup"
                    aria-label={t.settings.general.windowModeAriaLabel}
                    className="theme-grid"
                  >
                    {(
                      [
                        {
                          id: "drawer" as WindowMode,
                          label: t.settings.general.windowModeDrawer,
                          icon: <PanelTop size={13} aria-hidden="true" />,
                        },
                        {
                          id: "window" as WindowMode,
                          label: t.settings.general.windowModeNative,
                          icon: <AppWindow size={13} aria-hidden="true" />,
                        },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        role="radio"
                        aria-checked={generalDraft.windowMode === opt.id}
                        className="theme-btn"
                        onClick={() => updateGeneralDraft({ windowMode: opt.id })}
                      >
                        {opt.icon}
                        <span>{opt.label}</span>
                      </button>
                    ))}
                  </div>
                </SettingsRow>
              )}

              {!isNormalWindow && (
                <>
                  <SettingsRow
                    title={t.settings.general.openOnHoverTitle}
                    desc={t.settings.general.openOnHoverDesc}
                  >
                    <Toggle
                      compact
                      label={t.settings.general.openOnHoverTitle}
                      checked={!generalDraft.pauseHover}
                      onChange={(next) => updateGeneralDraft({ pauseHover: !next })}
                    />
                  </SettingsRow>

                  <SettingsRow
                    title={t.settings.general.autoHideTitle}
                    desc={t.settings.general.autoHideDesc}
                  >
                    <Toggle
                      compact
                      label={t.settings.general.autoHideTitle}
                      checked={generalDraft.autoHide}
                      onChange={(next) => updateGeneralDraft({ autoHide: next })}
                    />
                  </SettingsRow>

                  {generalDraft.autoHide && (
                    <SettingsRow
                      title={t.settings.general.collapseDelayTitle}
                      desc={`${generalDraft.collapseHysteresisMs} ms`}
                    >
                      <input
                        type="range"
                        className="range-input settings-inline-range"
                        min={150}
                        max={1000}
                        step={25}
                        value={generalDraft.collapseHysteresisMs}
                        aria-label={t.settings.general.collapseDelayAriaLabel}
                        onChange={(e) =>
                          updateGeneralDraft({
                            collapseHysteresisMs: Number(e.target.value),
                          })
                        }
                      />
                    </SettingsRow>
                  )}
                </>
              )}

              <SettingsRow
                title={t.settings.general.notificationsTitle}
                desc={t.settings.general.notificationsDesc}
              >
                <Toggle
                  compact
                  label={t.settings.general.notificationsTitle}
                  checked={generalDraft.notificationsEnabled}
                  onChange={(next) => updateGeneralDraft({ notificationsEnabled: next })}
                />
              </SettingsRow>

              <SettingsRow
                title={t.settings.general.hotkeyTitle}
                desc={t.settings.general.hotkeyDesc}
              >
                <input
                  type="text"
                  className="text-input mono settings-inline-input"
                  value={generalDraft.hotkey}
                  placeholder="Ctrl+Alt+Space"
                  aria-label={t.settings.general.hotkeyTitle}
                  onChange={(e) => updateGeneralDraft({ hotkey: e.target.value })}
                />
              </SettingsRow>

              <SettingsRow
                title={t.settings.general.autostartTitle}
                desc={t.settings.general.autostartDesc}
              >
                <Toggle
                  compact
                  label={t.settings.general.autostartTitle}
                  checked={generalDraft.autostartEnabled}
                  onChange={(next) => updateGeneralDraft({ autostartEnabled: next })}
                />
              </SettingsRow>

              <SettingsRow
                title={t.settings.general.closeToTrayTitle}
                desc={t.settings.general.closeToTrayDesc}
              >
                <Toggle
                  compact
                  label={t.settings.general.closeToTrayTitle}
                  checked={generalDraft.closeToTray}
                  onChange={(next) => updateGeneralDraft({ closeToTray: next })}
                />
              </SettingsRow>
            </SettingsGroup>

            <SettingsGroup title={t.settings.general.sttGroup}>
              <SettingsRow
                title={t.settings.general.sttBackendTitle}
                desc={t.settings.general.sttBackendDesc}
              >
                <div
                  role="radiogroup"
                  aria-label={t.settings.general.sttBackendTitle}
                  className="theme-grid"
                >
                  {(
                    [
                      { id: "local_whisper", label: t.settings.general.sttBackendLocal },
                      {
                        id: "openai_compatible_api",
                        label: t.settings.general.sttBackendOpenai,
                      },
                      { id: "disabled", label: t.settings.general.sttBackendDisabled },
                    ] as Array<{ id: SttBackendKind; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={sttDraft.backend === opt.id}
                      className="theme-btn"
                      onClick={() => {
                        setGeneralNotice(null);
                        setGeneralError(null);
                        setSttDraft((prev) => ({ ...prev, backend: opt.id }));
                      }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </SettingsRow>

              {sttDraft.backend === "local_whisper" && (
                <div className="settings-row stacked">
                  <div className="settings-compact-grid-3">
                    <label className="settings-field-label">
                      <span>{t.settings.general.sttWhisperBinaryTitle}</span>
                      <input
                        type="text"
                        className="text-input mono"
                        value={sttDraft.whisperBinary ?? ""}
                        placeholder="whisper-cli"
                        aria-label={t.settings.general.sttWhisperBinaryTitle}
                        onChange={(e) => {
                          setGeneralNotice(null);
                          setGeneralError(null);
                          setSttDraft((prev) => ({
                            ...prev,
                            whisperBinary: e.target.value,
                          }));
                        }}
                      />
                    </label>
                    <label className="settings-field-label">
                      <span>{t.settings.general.sttModelTitle}</span>
                      <input
                        type="text"
                        className="text-input mono"
                        value={sttDraft.model ?? ""}
                        placeholder="base"
                        aria-label={t.settings.general.sttModelTitle}
                        onChange={(e) => {
                          setGeneralNotice(null);
                          setGeneralError(null);
                          setSttDraft((prev) => ({ ...prev, model: e.target.value }));
                        }}
                      />
                    </label>
                    <label className="settings-field-label">
                      <span>{t.settings.general.sttLanguageTitle}</span>
                      <input
                        type="text"
                        className="text-input mono"
                        value={sttDraft.language ?? ""}
                        placeholder="auto"
                        aria-label={t.settings.general.sttLanguageTitle}
                        onChange={(e) => {
                          setGeneralNotice(null);
                          setGeneralError(null);
                          setSttDraft((prev) => ({
                            ...prev,
                            language: e.target.value,
                          }));
                        }}
                      />
                    </label>
                  </div>
                </div>
              )}

              {sttDraft.backend === "openai_compatible_api" && (
                <div className="settings-row stacked">
                  <div className="settings-compact-grid-3">
                    <label className="settings-field-label">
                      <span>{t.settings.general.sttEndpointTitle}</span>
                      <input
                        type="text"
                        className="text-input mono"
                        value={sttDraft.apiEndpoint ?? ""}
                        placeholder="https://api.openai.com/v1"
                        aria-label={t.settings.general.sttEndpointTitle}
                        onChange={(e) => {
                          setGeneralNotice(null);
                          setGeneralError(null);
                          setSttDraft((prev) => ({
                            ...prev,
                            apiEndpoint: e.target.value,
                          }));
                        }}
                      />
                    </label>
                    <label className="settings-field-label">
                      <span>{t.settings.general.sttModelTitle}</span>
                      <input
                        type="text"
                        className="text-input mono"
                        value={sttDraft.model ?? ""}
                        placeholder="whisper-1"
                        aria-label={t.settings.general.sttModelTitle}
                        onChange={(e) => {
                          setGeneralNotice(null);
                          setGeneralError(null);
                          setSttDraft((prev) => ({ ...prev, model: e.target.value }));
                        }}
                      />
                    </label>
                    <label className="settings-field-label">
                      <span>{t.settings.general.sttLanguageTitle}</span>
                      <input
                        type="text"
                        className="text-input mono"
                        value={sttDraft.language ?? ""}
                        placeholder="auto"
                        aria-label={t.settings.general.sttLanguageTitle}
                        onChange={(e) => {
                          setGeneralNotice(null);
                          setGeneralError(null);
                          setSttDraft((prev) => ({
                            ...prev,
                            language: e.target.value,
                          }));
                        }}
                      />
                    </label>
                  </div>

                  <label className="settings-field-label">
                    <span>
                      {t.settings.general.sttApiKeyTitle}
                      {sttHasApiKey ? ` — ${t.settings.general.sttApiKeySaved}` : ""}
                    </span>
                    <div className="settings-inline-row">
                      <input
                        type="password"
                        className="text-input mono"
                        value={sttApiKeyDraft}
                        placeholder={t.settings.general.sttApiKeyPlaceholder}
                        aria-label={t.settings.general.sttApiKeyTitle}
                        onChange={(e) => setSttApiKeyDraft(e.target.value)}
                      />
                      <button
                        type="button"
                        className="btn-secondary is-compact"
                        disabled={sttSaving || !sttApiKeyDraft.trim()}
                        onClick={() => void handleSaveSttKey()}
                      >
                        {t.settings.general.sttSaveKey}
                      </button>
                      {sttHasApiKey && (
                        <button
                          type="button"
                          className="btn-secondary is-compact"
                          disabled={sttSaving}
                          onClick={() => void handleDeleteSttKey()}
                        >
                          {t.settings.general.sttDeleteKey}
                        </button>
                      )}
                    </div>
                  </label>
                </div>
              )}
            </SettingsGroup>

            <SettingsGroup title={t.settings.general.sessionsGroup}>
              <SettingsRow
                title={t.settings.general.permissionProfileTitle}
                desc={t.settings.general.permissionProfileDesc}
              >
                <div
                  role="radiogroup"
                  aria-label={t.settings.general.permissionProfileAriaLabel}
                  className="theme-grid"
                >
                  {PROFILES.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      role="radio"
                      aria-checked={generalDraft.permissionProfile === p.id}
                      className={`theme-btn${p.id === "full_auto" ? " is-danger" : ""}`}
                      onClick={() => updateGeneralDraft({ permissionProfile: p.id })}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </SettingsRow>

              <SettingsRow title={t.settings.general.defaultCwdTitle}>
                <input
                  type="text"
                  className="text-input mono settings-inline-input"
                  value={generalDraft.defaultCwd}
                  placeholder={t.settings.general.defaultCwdPlaceholder}
                  aria-label={t.settings.general.defaultCwdTitle}
                  onChange={(e) => updateGeneralDraft({ defaultCwd: e.target.value })}
                />
              </SettingsRow>
            </SettingsGroup>

            <SettingsGroup title={t.settings.general.openInGroup}>
              <div className="settings-row stacked">
                <div className="settings-compact-grid-2">
                  <label className="settings-field-label">
                    <span>{t.settings.general.terminalTitle}</span>
                    <input
                      type="text"
                      className="text-input mono"
                      placeholder="auto (konsole / kitty / alacritty / wt)"
                      aria-label={t.settings.general.terminalAriaLabel}
                      value={generalDraft.terminalCommand}
                      onChange={(e) =>
                        updateGeneralDraft({ terminalCommand: e.target.value })
                      }
                    />
                  </label>
                  <label className="settings-field-label">
                    <span>{t.settings.general.ideTitle}</span>
                    <input
                      type="text"
                      className="text-input mono"
                      placeholder="code"
                      aria-label={t.settings.general.ideAriaLabel}
                      value={generalDraft.ideCommand}
                      onChange={(e) => updateGeneralDraft({ ideCommand: e.target.value })}
                    />
                  </label>
                </div>
              </div>
            </SettingsGroup>
          </div>
        )}

        {section === "harnesses" && (
          <div className="settings-stack">
            <header className="settings-section-header">
              <h2 className="settings-section-title">{t.settings.sections.harnesses}</h2>
              <p className="settings-intro">{t.settings.harnesses.intro}</p>
            </header>

            {(() => {
              const disabledList = settings.disabledHarnesses ?? [];
              const disabledSet = new Set(disabledList);
              const activeHarnesses = harnesses.filter((h) => !disabledSet.has(h.id));
              const disabledHarnesses = harnesses.filter((h) => disabledSet.has(h.id));
              const displayHarnesses = [...activeHarnesses, ...disabledHarnesses];
              const activeIds = activeHarnesses.map((h) => h.id);
              const disabledIds = disabledHarnesses.map((h) => h.id);

              const handleMoveActiveHarness = (harnessId: string, delta: -1 | 1) => {
                const idx = activeIds.indexOf(harnessId);
                const targetIdx = idx + delta;
                if (idx === -1 || targetIdx < 0 || targetIdx >= activeIds.length) return;
                const nextActive = [...activeIds];
                const [moved] = nextActive.splice(idx, 1);
                nextActive.splice(targetIdx, 0, moved);
                onUpdate({ harnessOrder: [...nextActive, ...disabledIds] });
              };

              if (displayHarnesses.length === 0) {
                return (
                  <div className="settings-list">
                    <div className="settings-row">
                      <div className="setting-desc">
                        {t.settings.harnesses.empty}
                      </div>
                    </div>
                  </div>
                );
              }

              return displayHarnesses.map((h) => {
                const isEnabled = !disabledSet.has(h.id);
                const activeIndex = isEnabled ? activeIds.indexOf(h.id) : -1;
                const handleToggleEnabled = (next: boolean) => {
                  const nextDisabled = next
                    ? disabledList.filter((id) => id !== h.id)
                    : [...disabledList, h.id];
                  onUpdate({ disabledHarnesses: nextDisabled });
                };
                const dotClass = harnessDotClass(h, isEnabled);
                const statusLabel = !isEnabled
                  ? t.settings.harnesses.disabled
                  : !h.available
                    ? t.settings.harnesses.notInstalled
                    : t.settings.harnesses.states[h.state];
                return (
                  <div
                    key={h.id}
                    className={`harness-card${isEnabled ? "" : " is-disabled"}`}
                  >
                    <div className="harness-card-head">
                      <div className="harness-title-group">
                        <span
                          className={`status-dot ${dotClass}`}
                          style={dotClass ? undefined : { background: "var(--border-strong)" }}
                          aria-hidden="true"
                        />
                        <strong>{h.displayName}</strong>
                        {h.supportsCustomModels && (
                          <span className="cap-badge accent">
                            {t.settings.harnesses.customModelsHost}
                          </span>
                        )}
                      </div>
                      <div className="provider-actions">
                        <span className="mono-muted">{statusLabel}</span>
                        {isEnabled && activeHarnesses.length > 1 && (
                          <div className="harness-order-controls">
                            <button
                              type="button"
                              className="harness-order-btn"
                              disabled={activeIndex <= 0}
                              aria-label={formatMessage(t.settings.harnesses.moveUpAriaLabel, {
                                name: h.displayName,
                              })}
                              title={t.settings.harnesses.moveUpTitle}
                              onClick={() => handleMoveActiveHarness(h.id, -1)}
                            >
                              <ChevronUp size={13} aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              className="harness-order-btn"
                              disabled={activeIndex === activeHarnesses.length - 1}
                              aria-label={formatMessage(t.settings.harnesses.moveDownAriaLabel, {
                                name: h.displayName,
                              })}
                              title={t.settings.harnesses.moveDownTitle}
                              onClick={() => handleMoveActiveHarness(h.id, 1)}
                            >
                              <ChevronDown size={13} aria-hidden="true" />
                            </button>
                          </div>
                        )}
                        <Toggle
                          label={formatMessage(t.settings.harnesses.enableAriaLabel, {
                            name: h.displayName,
                          })}
                          checked={isEnabled}
                          onChange={handleToggleEnabled}
                        />
                      </div>
                    </div>

                    <div className="setting-desc">
                      <code
                        title={
                          h.resolvedBinary ?? t.settings.harnesses.binaryNotFoundTooltip
                        }
                      >
                        {h.command} {h.args.join(" ")}
                      </code>
                    </div>

                    {h.id === "opencode" && opencodeDbPath && (
                      <div className="setting-desc">
                        {t.settings.harnesses.isolatedDbLabel} <code>{opencodeDbPath}</code>
                      </div>
                    )}

                    {(t.settings.harnesses.authHints[h.id] ?? h.authHint) && (
                      <div className="setting-desc">
                        {t.settings.harnesses.authLabel}{" "}
                        {t.settings.harnesses.authHints[h.id] ?? h.authHint}
                      </div>
                    )}

                    {harnessNotice[h.id] && (
                      <div className="setting-desc">{harnessNotice[h.id]}</div>
                    )}

                    {isEnabled && h.available && (
                      <div className="harness-card-footer">
                        <button
                          type="button"
                          className="btn-secondary"
                          disabled={connectingHarness === h.id}
                          onClick={() => void handleTestHarness(h.id)}
                        >
                          <Plug size={12} aria-hidden="true" />
                          <span>
                            {connectingHarness === h.id
                              ? t.settings.harnesses.testing
                              : t.settings.harnesses.testConnection}
                          </span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              });
            })()}
          </div>
        )}

        {section === "providers" && (
          <div className="settings-stack">
            <header className="settings-section-header">
              <h2 className="settings-section-title">{t.settings.sections.providers}</h2>
              <p className="settings-intro">{t.settings.providers.intro}</p>
            </header>

            <SettingsGroup title={t.settings.providers.groupTitle}>
              {providers.length === 0 ? (
                <div className="settings-row">
                  <div className="setting-desc">{t.settings.providers.empty}</div>
                </div>
              ) : (
                providers.map((p) => {
                  const isExpanded = Boolean(expandedProviders[p.id]);
                  const enabledCount = p.models.filter((m) => m.enabled !== false).length;
                  const totalCount = p.models.length;
                  const query = (providerModelFilter[p.id] ?? "").trim().toLowerCase();
                  const filteredModels = query
                    ? p.models.filter(
                        (m) =>
                          m.id.toLowerCase().includes(query) ||
                          m.label.toLowerCase().includes(query),
                      )
                    : p.models;
                  const isRefreshing = refreshingProviderId === p.id;

                  return (
                    <div key={p.id} className="settings-row stacked">
                      <div className="settings-row-head">
                        <div className="settings-row-label">
                          <div className="setting-title">
                            {p.displayName} <span className="mono-muted">({p.id})</span>
                          </div>
                          <div className="setting-desc">
                            <code>{p.baseUrl}</code> · {p.protocol}
                          </div>
                        </div>
                        <div className="provider-actions">
                          <span className="cap-badge accent">
                            {formatMessage(t.settings.providers.modelsCount, {
                              enabled: enabledCount,
                              total: totalCount,
                            })}
                          </span>
                          <span className="cap-badge">
                            <KeyRound size={11} aria-hidden="true" />
                            {p.hasSecret
                              ? t.settings.providers.keySaved
                              : t.settings.providers.noKey}
                          </span>
                          <button
                            type="button"
                            className="ctrl-btn icon-only"
                            style={{ width: 28, height: 28 }}
                            disabled={isRefreshing}
                            aria-label={formatMessage(t.settings.providers.refreshAriaLabel, {
                              name: p.displayName,
                            })}
                            title={t.settings.providers.refreshTitle}
                            onClick={() => void handleRefreshProvider(p.id)}
                          >
                            <RefreshCw
                              size={13}
                              className={isRefreshing ? "spin" : undefined}
                              aria-hidden="true"
                            />
                          </button>
                          {totalCount > 0 && (
                            <button
                              type="button"
                              className="ctrl-btn icon-only"
                              style={{ width: 28, height: 28 }}
                              aria-expanded={isExpanded}
                              aria-label={formatMessage(
                                isExpanded
                                  ? t.settings.providers.hideModelsAriaLabel
                                  : t.settings.providers.showModelsAriaLabel,
                                { name: p.displayName },
                              )}
                              title={
                                isExpanded
                                  ? t.settings.providers.collapseModelsTitle
                                  : t.settings.providers.manageModelsTitle
                              }
                              onClick={() =>
                                setExpandedProviders((prev) => ({
                                  ...prev,
                                  [p.id]: !prev[p.id],
                                }))
                              }
                            >
                              {isExpanded ? (
                                <ChevronUp size={14} aria-hidden="true" />
                              ) : (
                                <ChevronDown size={14} aria-hidden="true" />
                              )}
                            </button>
                          )}
                          <button
                            type="button"
                            className="ctrl-btn icon-only"
                            style={{ width: 28, height: 28 }}
                            aria-label={formatMessage(
                              t.settings.providers.removeProviderAriaLabel,
                              { name: p.displayName },
                            )}
                            title={t.settings.providers.removeProviderTitle}
                            onClick={() => void handleDeleteProviderClick(p.id, p.secretRef)}
                          >
                            <Trash2 size={13} aria-hidden="true" />
                          </button>
                        </div>
                      </div>

                      {isExpanded && totalCount > 0 && (
                        <div className="provider-models-panel">
                          <div className="provider-models-toolbar">
                            <div className="provider-models-search">
                              <Search size={12} aria-hidden="true" />
                              <input
                                type="text"
                                placeholder={t.settings.providers.filterModelsPlaceholder}
                                aria-label={formatMessage(
                                  t.settings.providers.filterModelsAriaLabel,
                                  { name: p.displayName },
                                )}
                                value={providerModelFilter[p.id] ?? ""}
                                onChange={(e) =>
                                  setProviderModelFilter((prev) => ({
                                    ...prev,
                                    [p.id]: e.target.value,
                                  }))
                                }
                              />
                            </div>
                            <button
                              type="button"
                              className="btn-secondary is-compact"
                              disabled={filteredModels.length === 0}
                              onClick={() =>
                                void onSetProviderModelsEnabled(
                                  p.id,
                                  filteredModels.map((m) => m.id),
                                  true,
                                )
                              }
                            >
                              {t.settings.providers.enableAll}
                            </button>
                            <button
                              type="button"
                              className="btn-secondary is-compact"
                              disabled={filteredModels.length === 0}
                              onClick={() =>
                                void onSetProviderModelsEnabled(
                                  p.id,
                                  filteredModels.map((m) => m.id),
                                  false,
                                )
                              }
                            >
                              {t.settings.providers.disableAll}
                            </button>
                          </div>

                          <div className="provider-models-list">
                            {filteredModels.length === 0 ? (
                              <div className="setting-desc" style={{ padding: "8px 10px" }}>
                                {t.settings.providers.noModelsMatch}
                              </div>
                            ) : (
                              filteredModels.map((m) => {
                                const ctxLabel = formatContextShort(m.contextLimit);
                                const isEnabled = m.enabled !== false;
                                return (
                                  <div key={m.id} className="provider-model-row">
                                    <div className="provider-model-meta">
                                      <span className="provider-model-id" title={m.id}>
                                        {m.label || m.id}
                                      </span>
                                      {m.label && m.label !== m.id && (
                                        <span className="mono-muted" title={m.id}>
                                          {m.id}
                                        </span>
                                      )}
                                    </div>
                                    <div className="provider-model-badges">
                                      {ctxLabel && (
                                        <span className="cap-badge">{ctxLabel}</span>
                                      )}
                                      {m.supportsImages && (
                                        <span
                                          className="cap-badge"
                                          title={t.settings.providers.supportsImagesTitle}
                                        >
                                          <Eye size={10} aria-hidden="true" />
                                          Vision
                                        </span>
                                      )}
                                      <Toggle
                                        compact
                                        label={formatMessage(
                                          t.settings.providers.injectModelAriaLabel,
                                          { id: m.id },
                                        )}
                                        checked={isEnabled}
                                        onChange={(next) =>
                                          void onSetProviderModelsEnabled(p.id, [m.id], next)
                                        }
                                      />
                                    </div>
                                  </div>
                                );
                              })
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </SettingsGroup>

            <SettingsGroup title={t.settings.providers.addGroupTitle}>
              <div className="settings-row stacked">
                <div className="form-grid-2">
                  <input
                    type="text"
                    className="text-input mono"
                    placeholder={t.settings.providers.idPlaceholder}
                    aria-label={t.settings.providers.idAriaLabel}
                    value={pId}
                    onChange={(e) => setPId(e.target.value)}
                  />
                  <input
                    type="text"
                    className="text-input"
                    placeholder={t.settings.providers.displayNamePlaceholder}
                    aria-label={t.settings.providers.displayNameAriaLabel}
                    value={pName}
                    onChange={(e) => setPName(e.target.value)}
                  />
                  <CustomSelect
                    className="text-input"
                    ariaLabel={t.settings.providers.protocolAriaLabel}
                    value={pProtocol}
                    options={[
                      { value: "openai-compatible", label: "OpenAI-compatible" },
                      { value: "anthropic-compatible", label: "Anthropic-compatible (/v1)" },
                    ]}
                    onChange={(next) => setPProtocol(next as ProviderProtocol)}
                  />
                  <input
                    type="text"
                    className="text-input mono"
                    placeholder="https://api.example.com/v1"
                    aria-label="Base URL"
                    value={pBaseUrl}
                    onChange={(e) => setPBaseUrl(e.target.value)}
                  />
                  <input
                    type="text"
                    className="text-input mono"
                    placeholder={t.settings.providers.manualModelPlaceholder}
                    aria-label={t.settings.providers.manualModelAriaLabel}
                    value={pModelId}
                    onChange={(e) => setPModelId(e.target.value)}
                  />
                  <input
                    type="password"
                    className="text-input mono"
                    placeholder={t.settings.providers.apiKeyPlaceholder}
                    aria-label={t.settings.providers.apiKeyAriaLabel}
                    value={pApiKey}
                    autoComplete="off"
                    onChange={(e) => setPApiKey(e.target.value)}
                  />
                </div>

                {pError && (
                  <div className="inline-error" role="alert">
                    <ShieldAlert size={13} aria-hidden="true" />
                    <span>{pError}</span>
                  </div>
                )}
                {pNotice && <div className="inline-ok">{pNotice}</div>}

                <div>
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={savingProvider}
                    onClick={() => void handleSaveProvider()}
                  >
                    <Plus size={14} aria-hidden="true" />
                    <span>
                      {savingProvider
                        ? t.settings.providers.saving
                        : t.settings.providers.saveAndImport}
                    </span>
                  </button>
                </div>
              </div>
            </SettingsGroup>
          </div>
        )}

        {section === "mcp" && (
          <div className="settings-stack">
            <header className="settings-section-header">
              <h2 className="settings-section-title">{t.settings.sections.mcp}</h2>
              <p className="settings-intro">
                {t.settings.mcp.introPrefix} <code>config.toml</code>
                {t.settings.mcp.introSuffix}
              </p>
            </header>

            <SettingsGroup title={t.settings.mcp.roomieGroupTitle}>
              <div className="settings-row">
                <div className="settings-row-label">
                  <div className="setting-title">
                    roomie-screen <span className="mono-muted">(capture_screen)</span>
                  </div>
                  <div className="setting-desc">{t.settings.mcp.screenDesc}</div>
                </div>
                <div className="provider-actions">
                  <span className="cap-badge accent">{t.common.defaultBadge}</span>
                  <span className="cap-badge">HTTP / stdio</span>
                </div>
              </div>

              <div className="settings-row">
                <div className="settings-row-label">
                  <div className="setting-title">
                    roomie-skills{" "}
                    <span className="mono-muted">
                      (list_skills, read_skill, create_skill, update_skill, delete_skill)
                    </span>
                  </div>
                  <div className="setting-desc">
                    {t.settings.mcp.skillsDescPrefix}
                    <code>SKILL.md</code>
                    {t.settings.mcp.skillsDescSuffix}
                  </div>
                </div>
                <div className="provider-actions">
                  <span className="cap-badge accent">
                    {formatMessage(t.settings.mcp.activeCount, {
                      enabled: skillsOverview.skills.filter((s) => s.enabled).length,
                      total: skillsOverview.skills.length,
                    })}
                  </span>
                  <button
                    type="button"
                    className="btn-secondary is-compact"
                    onClick={() => setSection("skills")}
                  >
                    {t.settings.mcp.manage}
                  </button>
                </div>
              </div>
            </SettingsGroup>

            <hr className="settings-divider" aria-hidden="true" />

            <SettingsGroup title={t.settings.mcp.userGroupTitle}>
              {mcpServers.length === 0 ? (
                <div className="settings-row">
                  <div className="setting-desc">{t.settings.mcp.empty}</div>
                </div>
              ) : (
                mcpServers.map((srv) => {
                  const summary =
                    srv.transport === "stdio"
                      ? [srv.command ?? "", ...srv.args].join(" ").trim()
                      : (srv.url ?? "");
                  return (
                    <div
                      key={srv.id}
                      className={`settings-row${srv.enabled ? "" : " is-dimmed"}`}
                    >
                      <div className="settings-row-label">
                        <div className="setting-title">
                          {srv.id}{" "}
                          <span className="cap-badge" style={{ marginLeft: 4 }}>
                            {srv.transport}
                          </span>
                        </div>
                        <div className="setting-desc">
                          <code title={summary}>{summary}</code>
                        </div>
                      </div>
                      <div className="provider-actions">
                        <Toggle
                          compact
                          label={formatMessage(t.settings.mcp.enableAriaLabel, {
                            id: srv.id,
                          })}
                          checked={srv.enabled}
                          onChange={(next) => void handleToggleMcpEnabled(srv.id, next)}
                        />
                        <button
                          type="button"
                          className="ctrl-btn icon-only"
                          style={{ width: 28, height: 28 }}
                          aria-label={formatMessage(t.settings.mcp.removeAriaLabel, {
                            id: srv.id,
                          })}
                          title={t.settings.mcp.removeTitle}
                          onClick={() => setMcpToDelete(srv)}
                        >
                          <Trash2 size={13} aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}

              <div className="settings-row stacked">
                <div className="setting-title">{t.settings.mcp.addTitle}</div>
                <div className="form-grid-2">
                  <input
                    type="text"
                    className="text-input mono"
                    placeholder={t.settings.mcp.idPlaceholder}
                    aria-label={t.settings.mcp.idAriaLabel}
                    value={mcpId}
                    onChange={(e) => setMcpId(e.target.value)}
                  />
                  <CustomSelect
                    className="text-input"
                    ariaLabel={t.settings.mcp.transportAriaLabel}
                    value={mcpTransport}
                    options={[
                      { value: "stdio", label: t.settings.mcp.transportStdio },
                      { value: "http", label: t.settings.mcp.transportHttp },
                    ]}
                    onChange={(next) => setMcpTransport(next as McpServerTransport)}
                  />

                  {mcpTransport === "stdio" ? (
                    <>
                      <input
                        type="text"
                        className="text-input mono"
                        placeholder={t.settings.mcp.commandPlaceholder}
                        aria-label={t.settings.mcp.commandAriaLabel}
                        value={mcpCommand}
                        onChange={(e) => setMcpCommand(e.target.value)}
                      />
                      <input
                        type="text"
                        className="text-input mono"
                        placeholder={t.settings.mcp.argsPlaceholder}
                        aria-label={t.settings.mcp.argsAriaLabel}
                        value={mcpArgs}
                        onChange={(e) => setMcpArgs(e.target.value)}
                      />
                      <label
                        className="settings-field-label"
                        style={{ gridColumn: "1 / -1" }}
                      >
                        <span>{t.settings.mcp.envVarsLabel}</span>
                        <textarea
                          className="text-input mono"
                          rows={2}
                          placeholder={"API_KEY={env:MY_API_KEY}"}
                          aria-label={t.settings.mcp.envVarsAriaLabel}
                          value={mcpEnvText}
                          onChange={(e) => setMcpEnvText(e.target.value)}
                        />
                      </label>
                    </>
                  ) : (
                    <>
                      <input
                        type="text"
                        className="text-input mono"
                        style={{ gridColumn: "1 / -1" }}
                        placeholder="https://example.com/mcp or http://127.0.0.1:8000/mcp"
                        aria-label={t.settings.mcp.urlAriaLabel}
                        value={mcpUrl}
                        onChange={(e) => setMcpUrl(e.target.value)}
                      />
                      <label
                        className="settings-field-label"
                        style={{ gridColumn: "1 / -1" }}
                      >
                        <span>{t.settings.mcp.headersLabel}</span>
                        <textarea
                          className="text-input mono"
                          rows={2}
                          placeholder={"Authorization: Bearer {env:MY_MCP_TOKEN}"}
                          aria-label={t.settings.mcp.headersAriaLabel}
                          value={mcpHeadersText}
                          onChange={(e) => setMcpHeadersText(e.target.value)}
                        />
                      </label>
                    </>
                  )}
                </div>

                <div className="setting-desc">
                  {t.settings.mcp.secretHintPrefix} <code>{"{env:VAR_NAME}"}</code>{" "}
                  {t.settings.mcp.secretHintSuffix}
                </div>

                {mcpError && (
                  <div className="inline-error" role="alert">
                    <ShieldAlert size={13} aria-hidden="true" />
                    <span>{mcpError}</span>
                  </div>
                )}
                {mcpNotice && <div className="inline-ok">{mcpNotice}</div>}

                <div>
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={savingMcp}
                    onClick={() => void handleSaveMcp()}
                  >
                    <Plus size={14} aria-hidden="true" />
                    <span>
                      {savingMcp ? t.settings.mcp.saving : t.settings.mcp.addButton}
                    </span>
                  </button>
                </div>
              </div>
            </SettingsGroup>
          </div>
        )}

        {section === "skills" && (
          <div className="settings-stack">
            <header className="settings-section-header">
              <h2 className="settings-section-title">{t.settings.sections.skills}</h2>
              <p className="settings-intro">
                {t.settings.skills.introPrefix}
                <code>SKILL.md</code>
                {t.settings.skills.introMiddle} <code>roomie-skills</code>{" "}
                {t.settings.skills.introSuffix}
              </p>
            </header>

            <SettingsGroup title={t.settings.skills.availableGroupTitle}>
              <div className="settings-row">
                <div className="settings-row-label">
                  <div className="setting-title">{t.settings.skills.detectedTitle}</div>
                  <div className="setting-desc">
                    {formatMessage(t.settings.skills.activeSummary, {
                      enabled: skillsOverview.skills.filter((s) => s.enabled).length,
                      total: skillsOverview.skills.length,
                    })}
                  </div>
                </div>
                <div className="provider-actions">
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={refreshingSkills}
                    onClick={() => void handleRefreshSkillsClick()}
                  >
                    <RefreshCw
                      size={12}
                      className={refreshingSkills ? "spin" : undefined}
                      aria-hidden="true"
                    />
                    <span>
                      {refreshingSkills
                        ? t.settings.skills.scanning
                        : t.settings.skills.rescan}
                    </span>
                  </button>
                </div>
              </div>

              {skillActionError && (
                <div className="settings-row">
                  <div className="inline-error" role="alert">
                    <ShieldAlert size={13} aria-hidden="true" />
                    <span>{skillActionError}</span>
                  </div>
                </div>
              )}

              {skillsOverview.skills.length === 0 ? (
                <div className="settings-row">
                  <div className="setting-desc">
                    {t.settings.skills.emptyPrefix} <code>SKILL.md</code>{" "}
                    {t.settings.skills.emptySuffix}
                  </div>
                </div>
              ) : (
                skillsOverview.skills.map((skill) => (
                  <div
                    key={skill.id}
                    className={`settings-row${skill.enabled ? "" : " is-dimmed"}`}
                  >
                    <div className="settings-row-label">
                      <div className="setting-title" title={skill.path}>
                        {skill.name}
                      </div>
                      {skill.description && (
                        <div className="setting-desc" title={skill.description}>
                          {skill.description}
                        </div>
                      )}
                    </div>
                    <div className="skill-row-actions">
                      {skill.source === "builtin" && (
                        <span
                          className="cap-badge accent"
                          title={t.settings.skills.builtinTooltip}
                        >
                          {t.common.defaultBadge}
                        </span>
                      )}
                      {skill.source === "extra" && (
                        <span className="cap-badge">{t.common.extraBadge}</span>
                      )}
                      <Toggle
                        compact
                        label={formatMessage(t.settings.skills.enableAriaLabel, {
                          name: skill.name,
                        })}
                        checked={skill.enabled}
                        onChange={(next) => void handleToggleSkillEnabled(skill.id, next)}
                      />
                      {skill.source !== "builtin" && (
                        <button
                          type="button"
                          className="ctrl-btn icon-only is-danger"
                          style={{ width: 28, height: 28 }}
                          aria-label={formatMessage(t.settings.skills.deleteAriaLabel, {
                            name: skill.name,
                          })}
                          title={t.settings.skills.deleteTitle}
                          disabled={deletingSkillId === skill.id}
                          onClick={() => setSkillToDelete(skill)}
                        >
                          <Trash2 size={13} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </SettingsGroup>

            <SettingsGroup title={t.settings.skills.dirsGroupTitle}>
              {skillsOverview.skillsDir && (
                <div className="settings-row">
                  <div className="settings-row-label">
                    <div className="setting-title">
                      <code title={skillsOverview.skillsDir}>{skillsOverview.skillsDir}</code>
                    </div>
                    <div className="setting-desc">{t.settings.skills.defaultDirDesc}</div>
                  </div>
                  <div className="provider-actions">
                    <span className="cap-badge accent">{t.common.defaultBadge}</span>
                  </div>
                </div>
              )}

              {skillsOverview.extraDirs.map((dir) => (
                <div key={dir} className="settings-row">
                  <div className="settings-row-label">
                    <div className="setting-title">
                      <code title={dir}>{dir}</code>
                    </div>
                    <div className="setting-desc">{t.settings.skills.extraDirDesc}</div>
                  </div>
                  <div className="provider-actions">
                    <button
                      type="button"
                      className="ctrl-btn icon-only"
                      style={{ width: 28, height: 28 }}
                      aria-label={formatMessage(t.settings.skills.removeDirAriaLabel, {
                        dir,
                      })}
                      title={t.settings.skills.removeDirTitle}
                      onClick={() => void handleRemoveSkillDirClick(dir)}
                    >
                      <Trash2 size={13} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ))}

              <div className="settings-row stacked">
                <div className="setting-title">{t.settings.skills.addDirTitle}</div>
                <div className="provider-models-toolbar">
                  <input
                    type="text"
                    className="text-input mono"
                    placeholder={t.settings.skills.addDirPlaceholder}
                    aria-label={t.settings.skills.addDirAriaLabel}
                    value={newSkillDir}
                    onChange={(e) => setNewSkillDir(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void handleAddSkillDirClick();
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => void handleAddSkillDirClick()}
                  >
                    <Plus size={12} aria-hidden="true" />
                    <span>{t.settings.skills.addDirButton}</span>
                  </button>
                </div>

                {skillDirError && (
                  <div className="inline-error" role="alert">
                    <ShieldAlert size={13} aria-hidden="true" />
                    <span>{skillDirError}</span>
                  </div>
                )}
              </div>
            </SettingsGroup>
          </div>
        )}

        {section === "mascot" && (() => {
          const previewState: BitMascotState =
            mascotPreviewMode === "thinking" ||
            mascotPreviewMode === "permission" ||
            mascotPreviewMode === "full_auto"
              ? mascotPreviewMode
              : "idle";
          const previewEmotion: BitMascotEmotion | null =
            mascotPreviewMode === "happy" || mascotPreviewMode === "love"
              ? mascotPreviewMode
              : null;

          return (
            <div className="settings-stack">
              <header className="settings-section-header">
                <h2 className="settings-section-title">{t.settings.sections.mascot}</h2>
                <p className="settings-intro">{t.settings.mascot.groupDesc}</p>
              </header>
              <SettingsGroup title={t.settings.mascot.groupTitle}>
                <div className="settings-row">
                  <div className="settings-row-label">
                    <div className="setting-title">
                      {t.settings.mascot.groupTitle}{" "}
                      <span className="cap-badge">{mascotsOverview.mascots.length}</span>
                    </div>
                  </div>
                  <div className="provider-actions">
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={refreshingMascots}
                      onClick={() => void handleRefreshMascotsClick()}
                    >
                      <RefreshCw
                        size={12}
                        className={refreshingMascots ? "spin" : undefined}
                        aria-hidden="true"
                      />
                      <span>
                        {refreshingMascots
                          ? t.settings.mascot.scanning
                          : t.settings.mascot.rescan}
                      </span>
                    </button>
                  </div>
                </div>

                <div className="settings-row">
                  <div className="settings-row-label">
                    <div className="setting-title" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <Sparkles size={14} aria-hidden="true" />
                      <span>{t.settings.mascot.hintTitle}</span>
                    </div>
                    <div className="setting-desc">{t.settings.mascot.hintDesc}</div>
                  </div>
                </div>

                <div className="settings-row">
                  <div className="settings-row-label">
                    <div className="setting-title">{t.settings.mascot.previewLabel}</div>
                  </div>
                  <div className="mascot-preview-pills">
                    {(
                      ["idle", "happy", "thinking", "permission", "full_auto", "love"] as const
                    ).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        className={`mascot-preview-pill${mascotPreviewMode === mode ? " is-active" : ""}`}
                        onClick={() => setMascotPreviewMode(mode)}
                      >
                        {t.settings.mascot.previewStates[mode]}
                      </button>
                    ))}
                  </div>
                </div>

                {mascotActionError && (
                  <div className="settings-row">
                    <div className="inline-error" role="alert">
                      <ShieldAlert size={13} aria-hidden="true" />
                      <span>{mascotActionError}</span>
                    </div>
                  </div>
                )}

                {mascotsOverview.mascots.length > 0 && (
                <div className="mascot-grid-wrap">
                  <div className="mascot-grid">
                    {mascotsOverview.mascots.map((m) => {
                      const isActive = m.id === mascotsOverview.activeId;
                      const isBuiltin = m.source === "builtin" || m.id === "default";
                      return (
                        <div
                          key={m.id}
                          className={`mascot-card${isActive ? " is-active" : ""}`}
                        >
                          <button
                            type="button"
                            className="mascot-card-select"
                            onClick={() => void handleSelectMascotClick(m.id)}
                          >
                            <div className="mascot-card-preview">
                              <BitMascot
                                state={previewState}
                                harnessId={activeHarnessId}
                                emotion={previewEmotion}
                                mascot={m}
                              />
                            </div>
                            <div className="mascot-card-meta">
                              <div className="mascot-card-title-row">
                                <span className="mascot-card-name">{m.name}</span>
                                {isActive && (
                                  <span className="cap-badge accent">
                                    <Check size={10} aria-hidden="true" />{" "}
                                    {t.settings.mascot.activeBadge}
                                  </span>
                                )}
                                {isBuiltin ? (
                                  <span
                                    className="cap-badge"
                                    title={t.settings.mascot.builtinTooltip}
                                  >
                                    {t.common.defaultBadge}
                                  </span>
                                ) : (
                                  <span className="cap-badge">
                                    {t.settings.mascot.customBadge}
                                  </span>
                                )}
                              </div>
                              {m.description && (
                                <div className="mascot-card-desc" title={m.description}>
                                  {m.description}
                                </div>
                              )}
                            </div>
                          </button>
                          <div className="mascot-card-actions">
                            {!isActive && (
                              <button
                                type="button"
                                className="btn-secondary"
                                onClick={() => void handleSelectMascotClick(m.id)}
                              >
                                {t.settings.mascot.selectAction}
                              </button>
                            )}
                            {!isBuiltin && (
                              <>
                                <button
                                  type="button"
                                  className="ctrl-btn icon-only"
                                  style={{ width: 28, height: 28 }}
                                  aria-label={t.settings.mascot.editAction}
                                  title={t.settings.mascot.editAction}
                                  onClick={() => setMascotToEdit(m)}
                                >
                                  <Pencil size={13} aria-hidden="true" />
                                </button>
                                <button
                                  type="button"
                                  className="ctrl-btn icon-only is-danger"
                                  style={{ width: 28, height: 28 }}
                                  aria-label={t.settings.mascot.deleteAction}
                                  title={t.settings.mascot.deleteAction}
                                  disabled={deletingMascotId === m.id}
                                  onClick={() => setMascotToDelete(m)}
                                >
                                  <Trash2 size={13} aria-hidden="true" />
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
                )}

                {mascotsOverview.mascotsDir && (
                  <div className="settings-row">
                    <div className="settings-row-label">
                      <div className="setting-desc">
                        {t.settings.mascot.dirLabel}:{" "}
                        <code title={mascotsOverview.mascotsDir}>
                          {mascotsOverview.mascotsDir}
                        </code>
                      </div>
                    </div>
                  </div>
                )}
              </SettingsGroup>
            </div>
          );
        })()}
      </div>

      {section === "general" && (
        <div className="settings-general-footer">
          <div className="settings-general-footer-status">
            {generalError ? (
              <span className="inline-error" role="alert">
                <ShieldAlert size={13} aria-hidden="true" />
                <span>{generalError}</span>
              </span>
            ) : generalNotice ? (
              <span className="inline-ok">{generalNotice}</span>
            ) : hasGeneralChanges ? (
              <span className="setting-desc">
                {t.settings.general.unsavedChangesHint}
              </span>
            ) : null}
          </div>
          <div className="settings-general-footer-actions">
            {hasGeneralChanges && (
              <button
                type="button"
                className="btn-secondary is-compact"
                disabled={generalSaving}
                onClick={handleDiscardGeneral}
              >
                {t.settings.general.discardChanges}
              </button>
            )}
            <button
              type="button"
              className="btn-primary is-compact"
              disabled={!hasGeneralChanges || generalSaving}
              onClick={() => void handleApplyGeneral()}
            >
              <Check size={13} aria-hidden="true" />
              <span>
                {generalSaving
                  ? t.settings.general.applyingChanges
                  : t.settings.general.applyChanges}
              </span>
            </button>
          </div>
        </div>
      )}
      </div>

      {pendingLeaveAction && (
        <UnsavedSettingsModal
          busy={generalSaving}
          error={generalError}
          onStay={() => {
            if (!generalSaving) setPendingLeaveAction(null);
          }}
          onDiscard={() => {
            const action = pendingLeaveAction;
            handleDiscardGeneral();
            setPendingLeaveAction(null);
            action();
          }}
          onApply={async () => {
            const action = pendingLeaveAction;
            const ok = await handleApplyGeneral();
            if (ok) {
              setPendingLeaveAction(null);
              action();
            }
          }}
        />
      )}

      {skillToDelete && (
        <SkillDeleteModal
          name={skillToDelete.name}
          id={skillToDelete.id}
          description={skillToDelete.description}
          source={skillToDelete.source}
          busy={deletingSkillId === skillToDelete.id}
          onCancel={() => {
            if (!deletingSkillId) setSkillToDelete(null);
          }}
          onConfirm={() => void handleConfirmDeleteSkill()}
        />
      )}

      {mcpToDelete && (
        <McpDeleteModal
          id={mcpToDelete.id}
          transport={mcpToDelete.transport}
          enabled={mcpToDelete.enabled}
          detail={
            mcpToDelete.transport === "stdio"
              ? [mcpToDelete.command ?? "", ...(mcpToDelete.args ?? [])]
                  .filter(Boolean)
                  .join(" ")
              : mcpToDelete.url ?? ""
          }
          busy={deletingMcpId === mcpToDelete.id}
          onCancel={() => {
            if (!deletingMcpId) setMcpToDelete(null);
          }}
          onConfirm={() => void handleConfirmDeleteMcp()}
        />
      )}

      {mascotToEdit && (
        <MascotEditModal
          key={mascotToEdit.id}
          mascot={mascotToEdit}
          harnessId={activeHarnessId}
          busy={savingMascot}
          onCancel={() => {
            if (!savingMascot) setMascotToEdit(null);
          }}
          onSave={handleSaveMascotSubmit}
        />
      )}

      {mascotToDelete && (
        <MascotDeleteModal
          id={mascotToDelete.id}
          name={mascotToDelete.name}
          description={mascotToDelete.description}
          mascot={mascotToDelete}
          harnessId={activeHarnessId}
          isActive={mascotToDelete.id === mascotsOverview.activeId}
          busy={deletingMascotId === mascotToDelete.id}
          onCancel={() => {
            if (!deletingMascotId) setMascotToDelete(null);
          }}
          onConfirm={() => void handleConfirmDeleteMascot()}
        />
      )}
    </div>
  );
});
