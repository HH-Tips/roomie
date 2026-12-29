import { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Pencil,
  Plug,
  Plus,
  RotateCcw,
  Settings,
  ShieldAlert,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import {
  harnessDotClass,
  Toggle,
} from "@/components/settings/SettingsPrimitives";
import { parseCommandArgs } from "@/lib/commandArgs";
import { formatMessage, useI18n } from "@/lib/i18n";
import { formatIpcError, ipc, isTauriRuntime } from "@/lib/ipc";
import {
  formatOrchestratorPairLabel,
  isOrchestratorConfigured,
} from "@/lib/orchestrator";
import type {
  BootstrapCheckResult,
  CustomAdapterConfig,
  DrawerSettings,
  HarnessDescriptor,
  OpencodeFallbackStatus,
  OrchestratorConfig,
} from "@/types";
import { ORCHESTRATOR_HARNESS_ID } from "@/types";

interface HarnessesSettingsProps {
  settings: DrawerSettings;
  harnesses: HarnessDescriptor[];
  customAdapters: CustomAdapterConfig[];
  orchestratorConfig: OrchestratorConfig;
  opencodeDbPath: string;
  opencodeBootstrapCheck: BootstrapCheckResult | null;
  opencodeFallbackStatus: OpencodeFallbackStatus;
  onUpdate: (patch: Partial<DrawerSettings>) => Promise<void> | void;
  onUpdateOrchestratorConfig: (next: OrchestratorConfig) => Promise<void>;
  onOpenOrchestratorConfig: () => void;
  onInitializeHarness: (harnessId: string) => Promise<void>;
  onSaveCustomAdapter: (adapter: CustomAdapterConfig) => Promise<void>;
  onDeleteCustomAdapter: (id: string) => Promise<void>;
  onApplyOpencodeFallback: () => Promise<void>;
  onRevertOpencodeFallback: () => Promise<void>;
}

const RESERVED_HARNESS_IDS = new Set([
  "opencode",
  "agy",
  "codex",
  "claude_code",
  ORCHESTRATOR_HARNESS_ID,
]);

function parseEnvLines(
  raw: string,
  invalidLineTemplate: string,
): { env: Record<string, string>; error?: string } {
  const env: Record<string, string> = {};
  for (const rawLine of raw.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) {
      return {
        env: {},
        error: formatMessage(invalidLineTemplate, { line }),
      };
    }
    const key = line.slice(0, eq).trim();
    const val = line.slice(eq + 1).trim();
    if (!key) {
      return {
        env: {},
        error: formatMessage(invalidLineTemplate, { line }),
      };
    }
    env[key] = val;
  }
  return { env };
}

function formatEnvLines(env: Record<string, string>): string {
  return Object.entries(env)
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");
}

function formatArgsLine(args: string[]): string {
  return args
    .map((a) => (/\s|"/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a))
    .join(" ");
}

export function HarnessesSettings({
  settings,
  harnesses,
  customAdapters,
  orchestratorConfig,
  opencodeDbPath,
  opencodeBootstrapCheck,
  opencodeFallbackStatus,
  onUpdate,
  onUpdateOrchestratorConfig,
  onOpenOrchestratorConfig,
  onInitializeHarness,
  onSaveCustomAdapter,
  onDeleteCustomAdapter,
  onApplyOpencodeFallback,
  onRevertOpencodeFallback,
}: HarnessesSettingsProps) {
  const { t } = useI18n();
  const [connectingHarness, setConnectingHarness] = useState<string | null>(null);
  const [harnessNotice, setHarnessNotice] = useState<Record<string, string>>({});
  const [waitingAuthHarness, setWaitingAuthHarness] = useState<string | null>(null);
  const [fallbackBusy, setFallbackBusy] = useState(false);

  const [editingAdapterId, setEditingAdapterId] = useState<string | null>(null);
  const [adapterId, setAdapterId] = useState("");
  const [adapterName, setAdapterName] = useState("");
  const [adapterCmd, setAdapterCmd] = useState("");
  const [adapterArgs, setAdapterArgs] = useState("");
  const [adapterEnv, setAdapterEnv] = useState("");
  const [adapterResume, setAdapterResume] = useState("");
  const [adapterError, setAdapterError] = useState<string | null>(null);
  const [adapterNotice, setAdapterNotice] = useState<string | null>(null);
  const [adapterSaving, setAdapterSaving] = useState(false);

  const authPollTimerRef = useRef<number | null>(null);
  const authPollDeadlineRef = useRef<number>(0);

  const clearAuthWait = () => {
    if (authPollTimerRef.current !== null) {
      window.clearInterval(authPollTimerRef.current);
      authPollTimerRef.current = null;
    }
    setWaitingAuthHarness(null);
  };

  useEffect(() => {
    return () => {
      if (authPollTimerRef.current !== null) {
        window.clearInterval(authPollTimerRef.current);
      }
    };
  }, []);

  const onInitializeHarnessRef = useRef(onInitializeHarness);
  onInitializeHarnessRef.current = onInitializeHarness;

  useEffect(() => {
    if (!waitingAuthHarness) return;
    const target = harnesses.find((h) => h.id === waitingAuthHarness);
    if (target?.state === "connected") {
      setHarnessNotice((prev) => ({
        ...prev,
        [waitingAuthHarness]: t.settings.harnesses.handshakeCompleted,
      }));
      clearAuthWait();
      return;
    }
    const recheck = () => {
      if (Date.now() > authPollDeadlineRef.current) {
        clearAuthWait();
        return;
      }
      void onInitializeHarnessRef.current(waitingAuthHarness).catch(() => undefined);
    };
    const onFocus = () => recheck();
    window.addEventListener("focus", onFocus);
    authPollTimerRef.current = window.setInterval(recheck, 4000);
    return () => {
      window.removeEventListener("focus", onFocus);
      if (authPollTimerRef.current !== null) {
        window.clearInterval(authPollTimerRef.current);
        authPollTimerRef.current = null;
      }
    };
  }, [waitingAuthHarness, harnesses, t.settings.harnesses.handshakeCompleted]);

  const customAdapterMap = new Map(customAdapters.map((a) => [a.id, a]));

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

  const handleLaunchTerminalAuth = async (harnessId: string) => {
    try {
      const cmd = await ipc.launchTerminalAuth(
        harnessId,
        settings.defaultCwd || undefined,
      );
      setHarnessNotice((prev) => ({
        ...prev,
        [harnessId]: `${formatMessage(t.settings.harnesses.terminalAuthLaunched, { command: cmd })} ${t.settings.harnesses.waitingForTerminalAuth}`,
      }));
      authPollDeadlineRef.current = Date.now() + 120_000;
      setWaitingAuthHarness(harnessId);
    } catch (err) {
      setHarnessNotice((prev) => ({
        ...prev,
        [harnessId]: formatIpcError(err),
      }));
    }
  };

  const resetAdapterForm = () => {
    setEditingAdapterId(null);
    setAdapterId("");
    setAdapterName("");
    setAdapterCmd("");
    setAdapterArgs("");
    setAdapterEnv("");
    setAdapterResume("");
    setAdapterError(null);
  };

  const startEditAdapter = (cfg: CustomAdapterConfig) => {
    setEditingAdapterId(cfg.id);
    setAdapterId(cfg.id);
    setAdapterName(cfg.displayName);
    setAdapterCmd(cfg.command);
    setAdapterArgs(formatArgsLine(cfg.args ?? []));
    setAdapterEnv(formatEnvLines(cfg.env ?? {}));
    setAdapterResume(cfg.resumeTemplate ?? "");
    setAdapterError(null);
    setAdapterNotice(null);
  };

  const handleSaveAdapter = async () => {
    setAdapterError(null);
    setAdapterNotice(null);
    const trimmedId = adapterId.trim();
    if (!trimmedId || !/^[A-Za-z0-9_-]+$/.test(trimmedId)) {
      setAdapterError(t.settings.harnesses.customAdapterInvalidIdError);
      return;
    }
    if (!editingAdapterId && RESERVED_HARNESS_IDS.has(trimmedId.toLowerCase())) {
      setAdapterError(t.settings.harnesses.customAdapterReservedIdError);
      return;
    }
    if (!adapterName.trim()) {
      setAdapterError(t.settings.harnesses.customAdapterNameRequiredError);
      return;
    }
    if (!adapterCmd.trim()) {
      setAdapterError(t.settings.harnesses.customAdapterCommandRequiredError);
      return;
    }
    const { env, error: envError } = parseEnvLines(
      adapterEnv,
      t.settings.harnesses.customAdapterInvalidEnvLineError,
    );
    if (envError) {
      setAdapterError(envError);
      return;
    }

    setAdapterSaving(true);
    try {
      await onSaveCustomAdapter({
        id: trimmedId,
        displayName: adapterName.trim(),
        command: adapterCmd.trim(),
        args: parseCommandArgs(adapterArgs),
        env,
        ...(adapterResume.trim() ? { resumeTemplate: adapterResume.trim() } : {}),
      });
      setAdapterNotice(
        formatMessage(t.settings.harnesses.customAdapterSavedNotice, {
          id: trimmedId,
        }),
      );
      resetAdapterForm();
    } catch (err) {
      setAdapterError(formatIpcError(err));
    } finally {
      setAdapterSaving(false);
    }
  };

  const handleDeleteAdapter = async (id: string) => {
    setAdapterError(null);
    setAdapterNotice(null);
    try {
      await onDeleteCustomAdapter(id);
      if (editingAdapterId === id) {
        resetAdapterForm();
      }
      setAdapterNotice(
        formatMessage(t.settings.harnesses.customAdapterDeletedNotice, { id }),
      );
    } catch (err) {
      setAdapterError(formatIpcError(err));
    }
  };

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

  return (
    <div className="settings-stack">
      <header className="settings-section-header">
        <h2 className="settings-section-title">{t.settings.sections.harnesses}</h2>
        <p className="settings-intro">{t.settings.harnesses.intro}</p>
      </header>

      <div
        className={`harness-card${orchestratorConfig.enabled ? "" : " is-disabled"}`}
      >
        <div className="harness-card-head">
          <div className="harness-title-group">
            <span
              className={`status-dot ${orchestratorConfig.enabled && isOrchestratorConfigured(orchestratorConfig) ? "blue" : "muted"}`}
              aria-hidden="true"
            />
            <strong>{t.orchestrator.name}</strong>
            <span className="cap-badge accent">cross-harness</span>
          </div>
          <div className="provider-actions">
            <button
              type="button"
              className="btn-secondary is-compact"
              onClick={onOpenOrchestratorConfig}
            >
              <Settings size={12} aria-hidden="true" />
              <span>{t.orchestrator.settingsConfigureButton}</span>
            </button>
            <Toggle
              label={t.orchestrator.name}
              checked={orchestratorConfig.enabled}
              onChange={(next) =>
                void onUpdateOrchestratorConfig({
                  ...orchestratorConfig,
                  enabled: next,
                })
              }
            />
          </div>
        </div>
        <div className="harness-card-body">
          <p className="setting-desc">{t.orchestrator.settingsIntro}</p>
          <p className="mono-muted" style={{ marginTop: 6 }}>
            {isOrchestratorConfigured(orchestratorConfig)
              ? formatMessage(t.orchestrator.settingsPairSummary, {
                  pair: formatOrchestratorPairLabel(orchestratorConfig),
                })
              : t.orchestrator.settingsNotConfigured}
          </p>
        </div>
      </div>

      {displayHarnesses.length === 0 ? (
        <div className="settings-list">
          <div className="settings-row">
            <div className="setting-desc">{t.settings.harnesses.empty}</div>
          </div>
        </div>
      ) : (
        displayHarnesses.map((h) => {
          const isEnabled = !disabledSet.has(h.id);
          const activeIndex = isEnabled ? activeIds.indexOf(h.id) : -1;
          const customCfg = customAdapterMap.get(h.id);
          const hasTerminalAuth = h.capabilities.authMethods.some(
            (m) =>
              (m.kind === "terminal-auth" || Boolean(m.command)) &&
              Boolean(m.command?.trim()),
          );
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
          const showOpencodeFallback =
            h.id === "opencode" &&
            (opencodeFallbackStatus.active ||
              (opencodeBootstrapCheck !== null &&
                !opencodeBootstrapCheck.ok &&
                opencodeBootstrapCheck.fallbackAvailable));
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
                  {customCfg && (
                    <span className="cap-badge">
                      {t.settings.harnesses.customBadge}
                    </span>
                  )}
                </div>
                <div className="provider-actions">
                  <span className="mono-muted">{statusLabel}</span>
                  {customCfg && (
                    <>
                      <button
                        type="button"
                        className="harness-order-btn"
                        aria-label={t.settings.harnesses.editCustomAdapter}
                        title={t.settings.harnesses.editCustomAdapter}
                        onClick={() => startEditAdapter(customCfg)}
                      >
                        <Pencil size={12} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="harness-order-btn"
                        aria-label={t.settings.harnesses.deleteCustomAdapter}
                        title={t.settings.harnesses.deleteCustomAdapter}
                        onClick={() => void handleDeleteAdapter(customCfg.id)}
                      >
                        <Trash2 size={12} aria-hidden="true" />
                      </button>
                    </>
                  )}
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

              {showOpencodeFallback && (
                <div className="harness-callout">
                  <div className="harness-callout-head">
                    <ShieldAlert size={13} aria-hidden="true" />
                    <strong>{t.settings.harnesses.opencodeFallbackTitle}</strong>
                  </div>
                  <p className="setting-desc">
                    {opencodeFallbackStatus.active
                      ? formatMessage(t.settings.harnesses.opencodeFallbackActiveDesc, {
                          path: opencodeFallbackStatus.configPath,
                          ids: opencodeFallbackStatus.managedProviderIds.join(", "),
                        })
                      : t.settings.harnesses.opencodeFallbackDesc}
                  </p>
                  <div className="harness-card-footer">
                    {opencodeFallbackStatus.active ? (
                      <button
                        type="button"
                        className="btn-secondary"
                        disabled={fallbackBusy}
                        onClick={() => {
                          setFallbackBusy(true);
                          void onRevertOpencodeFallback().finally(() =>
                            setFallbackBusy(false),
                          );
                        }}
                      >
                        <RotateCcw size={12} aria-hidden="true" />
                        <span>{t.settings.harnesses.opencodeFallbackRevert}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn-primary is-compact"
                        disabled={fallbackBusy}
                        onClick={() => {
                          setFallbackBusy(true);
                          void onApplyOpencodeFallback().finally(() =>
                            setFallbackBusy(false),
                          );
                        }}
                      >
                        <span>{t.settings.harnesses.opencodeFallbackEnable}</span>
                      </button>
                    )}
                  </div>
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
                  {isTauriRuntime() && hasTerminalAuth && (
                    <button
                      type="button"
                      className={
                        h.state === "auth_required"
                          ? "btn-primary is-compact"
                          : "btn-secondary"
                      }
                      onClick={() => void handleLaunchTerminalAuth(h.id)}
                    >
                      <Terminal size={12} aria-hidden="true" />
                      <span>{t.settings.harnesses.signInInTerminal}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })
      )}

      <div className="settings-group">
        <div className="settings-group-title">
          {t.settings.harnesses.customAdaptersGroupTitle}
        </div>
        <div className="settings-list">
          <div className="settings-row stacked">
            <div className="setting-desc">
              {t.settings.harnesses.customAdaptersIntro}
            </div>
            <div className="form-grid-2">
              <input
                type="text"
                className="text-input mono"
                disabled={Boolean(editingAdapterId)}
                placeholder={t.settings.harnesses.customAdapterIdPlaceholder}
                aria-label={t.settings.harnesses.customAdapterIdPlaceholder}
                value={adapterId}
                onChange={(e) => setAdapterId(e.target.value)}
              />
              <input
                type="text"
                className="text-input"
                placeholder={t.settings.harnesses.customAdapterNamePlaceholder}
                aria-label={t.settings.harnesses.customAdapterNamePlaceholder}
                value={adapterName}
                onChange={(e) => setAdapterName(e.target.value)}
              />
              <input
                type="text"
                className="text-input mono"
                placeholder={t.settings.harnesses.customAdapterCommandPlaceholder}
                aria-label={t.settings.harnesses.customAdapterCommandPlaceholder}
                value={adapterCmd}
                onChange={(e) => setAdapterCmd(e.target.value)}
              />
              <input
                type="text"
                className="text-input mono"
                placeholder={t.settings.harnesses.customAdapterArgsPlaceholder}
                aria-label={t.settings.harnesses.customAdapterArgsPlaceholder}
                value={adapterArgs}
                onChange={(e) => setAdapterArgs(e.target.value)}
              />
              <input
                type="text"
                className="text-input mono"
                style={{ gridColumn: "1 / -1" }}
                placeholder={t.settings.harnesses.customAdapterResumePlaceholder}
                aria-label={t.settings.harnesses.customAdapterResumePlaceholder}
                value={adapterResume}
                onChange={(e) => setAdapterResume(e.target.value)}
              />
              <label
                className="settings-field-label"
                style={{ gridColumn: "1 / -1" }}
              >
                <span>{t.settings.harnesses.customAdapterEnvLabel}</span>
                <textarea
                  rows={2}
                  className="text-input mono"
                  placeholder="MY_API_KEY={env:MY_API_KEY}"
                  value={adapterEnv}
                  onChange={(e) => setAdapterEnv(e.target.value)}
                />
              </label>
            </div>
            {adapterError && (
              <div className="inline-error" role="alert">
                <ShieldAlert size={13} aria-hidden="true" />
                <span>{adapterError}</span>
              </div>
            )}
            {adapterNotice && <div className="inline-ok">{adapterNotice}</div>}
            <div className="provider-actions">
              <button
                type="button"
                className="btn-primary is-compact"
                disabled={adapterSaving}
                onClick={() => void handleSaveAdapter()}
              >
                <Plus size={12} aria-hidden="true" />
                <span>
                  {editingAdapterId
                    ? t.settings.harnesses.customAdapterUpdateButton
                    : t.settings.harnesses.customAdapterAddButton}
                </span>
              </button>
              {editingAdapterId && (
                <button
                  type="button"
                  className="btn-secondary is-compact"
                  onClick={resetAdapterForm}
                >
                  <X size={12} aria-hidden="true" />
                  <span>{t.common.cancel}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
