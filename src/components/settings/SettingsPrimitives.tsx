import type { ReactNode } from "react";
import type {
  DrawerSettings,
  HarnessDescriptor,
  Language,
  PermissionProfile,
  SttConfig,
  ThemeMode,
  WindowMode,
} from "@/types";

export type SettingsSection =
  | "general"
  | "harnesses"
  | "providers"
  | "mcp"
  | "skills"
  | "snippets"
  | "permissions"
  | "mascot";

export interface GeneralDraft {
  theme: ThemeMode;
  language: Language;
  windowMode: WindowMode;
  pauseHover: boolean;
  hoverDelayMs: number;
  autoHide: boolean;
  collapseHysteresisMs: number;
  adapterIdleTimeoutMins: number;
  monospaceFont: string;
  notificationsEnabled: boolean;
  hotkey: string;
  autostartEnabled: boolean;
  closeToTray: boolean;
  permissionProfile: PermissionProfile;
  defaultCwd: string;
  terminalCommand: string;
  ideCommand: string;
}

export function buildGeneralDraft(settings: DrawerSettings): GeneralDraft {
  return {
    theme: settings.theme,
    language: (settings.language ?? "en") as Language,
    windowMode: (settings.windowMode ?? "drawer") as WindowMode,
    pauseHover: settings.pauseHover,
    hoverDelayMs: settings.hoverDelayMs ?? 500,
    autoHide: settings.autoHide,
    collapseHysteresisMs: settings.collapseHysteresisMs,
    adapterIdleTimeoutMins: settings.adapterIdleTimeoutMins ?? 0,
    monospaceFont: settings.monospaceFont ?? "JetBrains Mono",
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

export function diffGeneralSettings(
  draft: GeneralDraft,
  settings: DrawerSettings,
): Partial<DrawerSettings> {
  const patch: Partial<DrawerSettings> = {};
  if (draft.theme !== settings.theme) patch.theme = draft.theme;
  if (draft.language !== (settings.language ?? "en")) patch.language = draft.language;
  if (draft.windowMode !== (settings.windowMode ?? "drawer")) {
    patch.windowMode = draft.windowMode;
  }
  if (draft.pauseHover !== settings.pauseHover) patch.pauseHover = draft.pauseHover;
  if (draft.hoverDelayMs !== (settings.hoverDelayMs ?? 500)) {
    patch.hoverDelayMs = draft.hoverDelayMs;
  }
  if (draft.autoHide !== settings.autoHide) patch.autoHide = draft.autoHide;
  if (draft.collapseHysteresisMs !== settings.collapseHysteresisMs) {
    patch.collapseHysteresisMs = draft.collapseHysteresisMs;
  }
  if (draft.adapterIdleTimeoutMins !== (settings.adapterIdleTimeoutMins ?? 0)) {
    patch.adapterIdleTimeoutMins = draft.adapterIdleTimeoutMins;
  }
  const trimmedMono = draft.monospaceFont.trim() || "JetBrains Mono";
  if (trimmedMono !== (settings.monospaceFont ?? "JetBrains Mono").trim()) {
    patch.monospaceFont = trimmedMono;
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

export function isSttConfigEqual(a: SttConfig, b: SttConfig): boolean {
  return (
    a.backend === b.backend &&
    (a.whisperBinary ?? "") === (b.whisperBinary ?? "") &&
    (a.apiEndpoint ?? "") === (b.apiEndpoint ?? "") &&
    (a.model ?? "") === (b.model ?? "") &&
    (a.language ?? "") === (b.language ?? "") &&
    (a.computeDevice ?? "cpu_ram") === (b.computeDevice ?? "cpu_ram") &&
    (a.threads ?? 4) === (b.threads ?? 4)
  );
}

export const PROFILES: Array<{ id: PermissionProfile; label: string }> = [
  { id: "ask", label: "Ask" },
  { id: "auto_edit", label: "Auto-Edit" },
  { id: "full_auto", label: "Full-Auto" },
];

export function formatContextShort(tokens?: number | null): string | null {
  if (!tokens) return null;
  if (tokens % 1024 === 0) return `${tokens / 1024}K`;
  if (tokens >= 1000) return `${Math.round(tokens / 1000)}K`;
  return `${tokens}`;
}

export function harnessDotClass(h: HarnessDescriptor, enabled: boolean): string {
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

export function Toggle({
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

export function SettingsGroup({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="settings-group">
      <h3 className="settings-group-title">{title}</h3>
      <div className="settings-list">{children}</div>
    </section>
  );
}

export function SettingsRow({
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
