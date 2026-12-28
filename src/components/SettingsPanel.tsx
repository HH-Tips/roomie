import {
  forwardRef,
  lazy,
  Suspense,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import {
  BookOpen,
  Bot,
  Check,
  FileCode2,
  Plug,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Smile,
  Sparkles,
} from "lucide-react";
import { GeneralSettings } from "@/components/settings/GeneralSettings";
import { HarnessesSettings } from "@/components/settings/HarnessesSettings";
import { MascotSettings } from "@/components/settings/MascotSettings";
import { McpSettings } from "@/components/settings/McpSettings";
import { ProvidersSettings } from "@/components/settings/ProvidersSettings";
import {
  buildGeneralDraft,
  diffGeneralSettings,
  isSttConfigEqual,
  type GeneralDraft,
  type SettingsSection,
} from "@/components/settings/SettingsPrimitives";
import { SkillsSettings } from "@/components/settings/SkillsSettings";
import { SnippetsSettings } from "@/components/settings/SnippetsSettings";
import { PermissionsSettings } from "@/components/settings/PermissionsSettings";
import { useI18n } from "@/lib/i18n";
import { formatIpcError, ipc, isTauriRuntime } from "@/lib/ipc";
import type {
  BootstrapCheckResult,
  CustomAdapterConfig,
  CustomProviderConfig,
  DrawerSettings,
  HarnessDescriptor,
  MascotDefinition,
  MascotsOverview,
  McpServerConfig,
  OpencodeFallbackStatus,
  OrchestratorConfig,
  PermissionRuleEntry,
  PromptSnippet,
  SaveProviderResponse,
  SkillsOverview,
  SttConfig,
  WhisperDownloadProgress,
  WhisperEnvironmentStatus,
} from "@/types";

const UnsavedSettingsModal = lazy(() =>
  import("@/components/UnsavedSettingsModal").then((m) => ({
    default: m.UnsavedSettingsModal,
  })),
);

export interface SettingsPanelHandle {
  requestLeave: (action: () => void) => void;
}

interface SettingsPanelProps {
  settings: DrawerSettings;
  sidebarOpen?: boolean;
  sttConfig: SttConfig;
  sttHasApiKey: boolean;
  activeHarnessId: string;
  opencodeDbPath: string;
  opencodeBootstrapCheck: BootstrapCheckResult | null;
  opencodeFallbackStatus: OpencodeFallbackStatus;
  harnesses: HarnessDescriptor[];
  customAdapters: CustomAdapterConfig[];
  orchestratorConfig: OrchestratorConfig;
  providers: CustomProviderConfig[];
  mcpServers: McpServerConfig[];
  skillsOverview: SkillsOverview;
  snippets: PromptSnippet[];
  permissionRules: PermissionRuleEntry[];
  mascotsOverview: MascotsOverview;
  isNormalWindow: boolean;
  supportsAnchoredDrawer: boolean;
  onUpdate: (patch: Partial<DrawerSettings>) => Promise<void> | void;
  onUpdateOrchestratorConfig: (next: OrchestratorConfig) => Promise<void>;
  onOpenOrchestratorConfig: () => void;
  onUpdateSttConfig: (config: SttConfig) => Promise<void>;
  onSetSttApiKey: (secret: string) => Promise<void>;
  onDeleteSttApiKey: () => Promise<void>;
  onInitializeHarness: (harnessId: string) => Promise<void>;
  onSaveCustomAdapter: (adapter: CustomAdapterConfig) => Promise<void>;
  onDeleteCustomAdapter: (id: string) => Promise<void>;
  onApplyOpencodeFallback: () => Promise<void>;
  onRevertOpencodeFallback: () => Promise<void>;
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
  onSaveSnippet: (snippet: PromptSnippet) => Promise<void>;
  onDeleteSnippet: (id: string) => Promise<void>;
  onDeletePermissionRule: (harnessId: string, toolKind: string) => Promise<void>;
  onClearPermissionRules: () => Promise<void>;
  onRefreshMascots: () => Promise<void>;
  onSelectMascot: (id: string) => Promise<void>;
  onSaveMascot: (mascot: MascotDefinition) => Promise<void>;
  onDeleteMascot: (id: string) => Promise<void>;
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
      opencodeBootstrapCheck,
      opencodeFallbackStatus,
      harnesses,
      customAdapters,
      orchestratorConfig,
      providers,
      mcpServers,
      skillsOverview,
      snippets,
      permissionRules,
      mascotsOverview,
      isNormalWindow,
      supportsAnchoredDrawer,
      onUpdate,
      onUpdateOrchestratorConfig,
      onOpenOrchestratorConfig,
      onUpdateSttConfig,
      onSetSttApiKey,
      onDeleteSttApiKey,
      onInitializeHarness,
      onSaveCustomAdapter,
      onDeleteCustomAdapter,
      onApplyOpencodeFallback,
      onRevertOpencodeFallback,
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
      onSaveSnippet,
      onDeleteSnippet,
      onDeletePermissionRule,
      onClearPermissionRules,
      onRefreshMascots,
      onSelectMascot,
      onSaveMascot,
      onDeleteMascot,
    }: SettingsPanelProps,
    ref,
  ) {
    const { t } = useI18n();
    const [section, setSection] = useState<SettingsSection>("general");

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
      { id: "snippets", label: t.settings.sections.snippets, icon: FileCode2 },
      { id: "permissions", label: t.settings.sections.permissions, icon: ShieldCheck },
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
    const [whisperStatus, setWhisperStatus] = useState<WhisperEnvironmentStatus | null>(
      null,
    );
    const [whisperStatusLoading, setWhisperStatusLoading] = useState(false);
    const [whisperDownload, setWhisperDownload] = useState<WhisperDownloadProgress | null>(
      null,
    );
    const [whisperActionBusy, setWhisperActionBusy] = useState(false);
    const [pendingLeaveAction, setPendingLeaveAction] = useState<(() => void) | null>(
      null,
    );

    const generalPatch = diffGeneralSettings(generalDraft, settings);
    const hasSettingsDiff = Object.keys(generalPatch).length > 0;
    const hasSttDiff = !isSttConfigEqual(sttDraft, sttConfig);
    const hasGeneralChanges = hasSettingsDiff || hasSttDiff;

    const prevSettingsRef = useRef(settings);
    const prevSttRef = useRef(sttConfig);

    useEffect(() => {
      const prev = prevSettingsRef.current;
      prevSettingsRef.current = settings;
      const prevDraftDiff = diffGeneralSettings(generalDraft, prev);
      if (Object.keys(prevDraftDiff).length === 0) {
        setGeneralDraft(buildGeneralDraft(settings));
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [
      settings.theme,
      settings.language,
      settings.windowMode,
      settings.pauseHover,
      settings.autoHide,
      settings.hoverDelayMs,
      settings.collapseHysteresisMs,
      settings.monospaceFont,
      settings.adapterIdleTimeoutMins,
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
      const prev = prevSttRef.current;
      prevSttRef.current = sttConfig;
      if (isSttConfigEqual(sttDraft, prev)) {
        setSttDraft(sttConfig);
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [
      sttConfig.backend,
      sttConfig.whisperBinary,
      sttConfig.apiEndpoint,
      sttConfig.model,
      sttConfig.language,
      sttConfig.computeDevice,
      sttConfig.threads,
    ]);

    const refreshWhisperStatus = async () => {
      if (!isTauriRuntime()) return;
      setWhisperStatusLoading(true);
      try {
        const status = await ipc.getWhisperStatus();
        setWhisperStatus(status);
      } catch (err) {
        setGeneralError(formatIpcError(err));
      } finally {
        setWhisperStatusLoading(false);
      }
    };

    useEffect(() => {
      if (section !== "general" || sttDraft.backend !== "local_whisper") return;
      if (!isTauriRuntime()) return;
      let cancelled = false;
      setWhisperStatusLoading(true);
      ipc
        .getWhisperStatus()
        .then((status) => {
          if (!cancelled) setWhisperStatus(status);
        })
        .catch(() => {
          // ignore transient status errors on initial mount
        })
        .finally(() => {
          if (!cancelled) setWhisperStatusLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }, [section, sttDraft.backend]);

    useEffect(() => {
      if (!isTauriRuntime()) return;
      let unlisten: (() => void) | null = null;
      let active = true;
      ipc
        .onSttDownloadProgress((progress) => {
          if (!active) return;
          if (progress.stage === "done" || progress.stage === "cancelled") {
            setWhisperDownload(null);
          } else {
            setWhisperDownload(progress);
          }
        })
        .then((fn) => {
          if (active) {
            unlisten = fn;
          } else {
            fn();
          }
        })
        .catch(() => undefined);
      return () => {
        active = false;
        unlisten?.();
      };
    }, []);

    const updateGeneralDraft = (patch: Partial<GeneralDraft>) => {
      setGeneralNotice(null);
      setGeneralError(null);
      setGeneralDraft((prev) => ({ ...prev, ...patch }));
    };

    const updateSttDraft = (updater: (prev: SttConfig) => SttConfig) => {
      setGeneralNotice(null);
      setGeneralError(null);
      setSttDraft(updater);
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
          if (sttDraft.backend === "local_whisper") {
            void refreshWhisperStatus();
          }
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

    const handleDownloadWhisperBinary = async (preferGpu = false) => {
      if (!isTauriRuntime() || whisperActionBusy) return;
      setWhisperActionBusy(true);
      setGeneralNotice(null);
      setGeneralError(null);
      try {
        const status = await ipc.downloadWhisperBinary(preferGpu);
        setWhisperStatus(status);
        setGeneralNotice(t.settings.general.sttWhisperStageDone);
      } catch (err) {
        const msg = formatIpcError(err);
        const lowerMsg = msg.toLowerCase();
        if (!lowerMsg.includes("annullat") && !lowerMsg.includes("cancel")) {
          setGeneralError(msg);
        }
      } finally {
        setWhisperDownload(null);
        setWhisperActionBusy(false);
      }
    };

    const handleDownloadWhisperModel = async (modelId: string) => {
      if (!isTauriRuntime() || whisperActionBusy) return;
      setWhisperActionBusy(true);
      setGeneralNotice(null);
      setGeneralError(null);
      try {
        const status = await ipc.downloadWhisperModel(modelId);
        setWhisperStatus(status);
        setGeneralNotice(t.settings.general.sttWhisperStageDone);
      } catch (err) {
        const msg = formatIpcError(err);
        const lowerMsg = msg.toLowerCase();
        if (!lowerMsg.includes("annullat") && !lowerMsg.includes("cancel")) {
          setGeneralError(msg);
        }
      } finally {
        setWhisperDownload(null);
        setWhisperActionBusy(false);
      }
    };

    const handleDeleteWhisperModel = async (modelId: string) => {
      if (!isTauriRuntime() || whisperActionBusy) return;
      setWhisperActionBusy(true);
      setGeneralNotice(null);
      setGeneralError(null);
      try {
        const status = await ipc.deleteWhisperModel(modelId);
        setWhisperStatus(status);
      } catch (err) {
        setGeneralError(formatIpcError(err));
      } finally {
        setWhisperActionBusy(false);
      }
    };

    const handleCancelWhisperDownload = async () => {
      try {
        await ipc.cancelWhisperDownload();
      } catch {
        // ignore cancel errors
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
      if (id === "snippets") {
        return snippets.length > 0 ? snippets.length : null;
      }
      if (id === "permissions") {
        return permissionRules.length > 0 ? permissionRules.length : null;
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
              <GeneralSettings
                generalDraft={generalDraft}
                sttDraft={sttDraft}
                sttApiKeyDraft={sttApiKeyDraft}
                sttHasApiKey={sttHasApiKey}
                sttSaving={sttSaving}
                whisperStatus={whisperStatus}
                whisperStatusLoading={whisperStatusLoading}
                whisperDownload={whisperDownload}
                whisperActionBusy={whisperActionBusy}
                isNormalWindow={isNormalWindow}
                supportsAnchoredDrawer={supportsAnchoredDrawer}
                onUpdateGeneralDraft={updateGeneralDraft}
                onUpdateSttDraft={updateSttDraft}
                onSttApiKeyDraftChange={setSttApiKeyDraft}
                onSaveSttKey={handleSaveSttKey}
                onDeleteSttKey={handleDeleteSttKey}
                onRefreshWhisperStatus={refreshWhisperStatus}
                onDownloadWhisperBinary={handleDownloadWhisperBinary}
                onDownloadWhisperModel={handleDownloadWhisperModel}
                onDeleteWhisperModel={handleDeleteWhisperModel}
                onCancelWhisperDownload={handleCancelWhisperDownload}
              />
            )}

            {section === "harnesses" && (
              <HarnessesSettings
                settings={settings}
                harnesses={harnesses}
                customAdapters={customAdapters}
                orchestratorConfig={orchestratorConfig}
                opencodeDbPath={opencodeDbPath}
                opencodeBootstrapCheck={opencodeBootstrapCheck}
                opencodeFallbackStatus={opencodeFallbackStatus}
                onUpdate={onUpdate}
                onUpdateOrchestratorConfig={onUpdateOrchestratorConfig}
                onOpenOrchestratorConfig={onOpenOrchestratorConfig}
                onInitializeHarness={onInitializeHarness}
                onSaveCustomAdapter={onSaveCustomAdapter}
                onDeleteCustomAdapter={onDeleteCustomAdapter}
                onApplyOpencodeFallback={onApplyOpencodeFallback}
                onRevertOpencodeFallback={onRevertOpencodeFallback}
              />
            )}

            {section === "providers" && (
              <ProvidersSettings
                providers={providers}
                onAddProvider={onAddProvider}
                onRefreshProviderModels={onRefreshProviderModels}
                onSetProviderModelsEnabled={onSetProviderModelsEnabled}
                onDeleteProvider={onDeleteProvider}
              />
            )}

            {section === "mcp" && (
              <McpSettings
                mcpServers={mcpServers}
                skillsOverview={skillsOverview}
                onOpenSkills={() => setSection("skills")}
                onSaveMcpServer={onSaveMcpServer}
                onSetMcpServerEnabled={onSetMcpServerEnabled}
                onDeleteMcpServer={onDeleteMcpServer}
              />
            )}

            {section === "skills" && (
              <SkillsSettings
                skillsOverview={skillsOverview}
                onRefreshSkills={onRefreshSkills}
                onSetSkillEnabled={onSetSkillEnabled}
                onAddSkillDir={onAddSkillDir}
                onRemoveSkillDir={onRemoveSkillDir}
                onDeleteSkill={onDeleteSkill}
              />
            )}

            {section === "snippets" && (
              <SnippetsSettings
                snippets={snippets}
                onSaveSnippet={onSaveSnippet}
                onDeleteSnippet={onDeleteSnippet}
              />
            )}

            {section === "permissions" && (
              <PermissionsSettings
                rules={permissionRules}
                onDeleteRule={onDeletePermissionRule}
                onClearRules={onClearPermissionRules}
              />
            )}

            {section === "mascot" && (
              <MascotSettings
                activeHarnessId={activeHarnessId}
                mascotsOverview={mascotsOverview}
                onRefreshMascots={onRefreshMascots}
                onSelectMascot={onSelectMascot}
                onSaveMascot={onSaveMascot}
                onDeleteMascot={onDeleteMascot}
              />
            )}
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
          <Suspense fallback={null}>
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
          </Suspense>
        )}
      </div>
    );
  },
);
