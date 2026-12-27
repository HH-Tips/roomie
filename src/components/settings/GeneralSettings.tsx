import {
  AlertTriangle,
  AppWindow,
  CheckCircle2,
  Contrast,
  Cpu,
  Download,
  Languages,
  Moon,
  PanelTop,
  RefreshCw,
  Sun,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { CustomSelect } from "@/components/CustomSelect";
import {
  PROFILES,
  SettingsGroup,
  SettingsRow,
  Toggle,
  type GeneralDraft,
} from "@/components/settings/SettingsPrimitives";
import { formatMessage, LANGUAGE_OPTIONS, useI18n } from "@/lib/i18n";
import type {
  Language,
  SttBackendKind,
  SttConfig,
  ThemeMode,
  WhisperComputeDevice,
  WhisperDownloadProgress,
  WhisperEnvironmentStatus,
  WindowMode,
} from "@/types";

const CUSTOM_MODEL_OPTION = "__custom__";

function formatBytesMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface GeneralSettingsProps {
  generalDraft: GeneralDraft;
  sttDraft: SttConfig;
  sttApiKeyDraft: string;
  sttHasApiKey: boolean;
  sttSaving: boolean;
  whisperStatus: WhisperEnvironmentStatus | null;
  whisperStatusLoading: boolean;
  whisperDownload: WhisperDownloadProgress | null;
  whisperActionBusy: boolean;
  isNormalWindow: boolean;
  supportsAnchoredDrawer: boolean;
  onUpdateGeneralDraft: (patch: Partial<GeneralDraft>) => void;
  onUpdateSttDraft: (updater: (prev: SttConfig) => SttConfig) => void;
  onSttApiKeyDraftChange: (value: string) => void;
  onSaveSttKey: () => Promise<void>;
  onDeleteSttKey: () => Promise<void>;
  onRefreshWhisperStatus: () => Promise<void>;
  onDownloadWhisperBinary: (preferGpu?: boolean) => Promise<void>;
  onDownloadWhisperModel: (modelId: string) => Promise<void>;
  onDeleteWhisperModel: (modelId: string) => Promise<void>;
  onCancelWhisperDownload: () => Promise<void>;
}

export function GeneralSettings({
  generalDraft,
  sttDraft,
  sttApiKeyDraft,
  sttHasApiKey,
  sttSaving,
  whisperStatus,
  whisperStatusLoading,
  whisperDownload,
  whisperActionBusy,
  isNormalWindow,
  supportsAnchoredDrawer,
  onUpdateGeneralDraft,
  onUpdateSttDraft,
  onSttApiKeyDraftChange,
  onSaveSttKey,
  onDeleteSttKey,
  onRefreshWhisperStatus,
  onDownloadWhisperBinary,
  onDownloadWhisperModel,
  onDeleteWhisperModel,
  onCancelWhisperDownload,
}: GeneralSettingsProps) {
  const { t } = useI18n();

  const themes: Array<{ id: ThemeMode; label: string; icon: typeof Moon }> = [
    { id: "dark", label: t.settings.general.themeDark, icon: Moon },
    { id: "light", label: t.settings.general.themeLight, icon: Sun },
    { id: "system", label: t.settings.general.themeSystem, icon: Contrast },
  ];

  const models = whisperStatus?.models ?? [];
  const currentModelValue = (sttDraft.model ?? "base").trim();
  const matchedCatalogModel = models.find(
    (m) => m.id === currentModelValue || m.filename === currentModelValue,
  );
  const isCustomModelSelected = models.length > 0 && !matchedCatalogModel;
  const maxThreads = Math.max(1, whisperStatus?.cpuCount ?? 16);
  const activeThreads = Math.min(maxThreads, Math.max(1, sttDraft.threads ?? 4));
  const activeDevice: WhisperComputeDevice = sttDraft.computeDevice ?? "cpu_ram";

  const binaryDownloadActive = whisperDownload?.kind === "binary";
  const modelDownloadActive =
    whisperDownload?.kind === "model" &&
    matchedCatalogModel &&
    whisperDownload.targetId === matchedCatalogModel.id;

  const renderProgressLabel = (progress: WhisperDownloadProgress): string => {
    if (progress.stage === "resolving") return t.settings.general.sttWhisperStageResolving;
    if (progress.stage === "extracting") return t.settings.general.sttWhisperStageExtracting;
    if (progress.stage === "cancelled") return t.settings.general.sttWhisperStageCancelled;
    if (progress.stage === "done") return t.settings.general.sttWhisperStageDone;
    const dl = formatBytesMb(progress.downloadedBytes);
    const total = progress.totalBytes ? ` / ${formatBytesMb(progress.totalBytes)}` : "";
    const pct = progress.percent !== null && progress.percent !== undefined ? ` (${progress.percent}%)` : "";
    return `${t.settings.general.sttWhisperStageDownloading} ${dl}${total}${pct}`;
  };

  const whisperStatusLabel = (() => {
    if (whisperStatusLoading && !whisperStatus) return t.settings.general.sttWhisperChecking;
    switch (whisperStatus?.source) {
      case "path":
        return t.settings.general.sttWhisperStatusPath;
      case "managed":
        return whisperStatus.managedVersion
          ? `${t.settings.general.sttWhisperStatusManaged} (${whisperStatus.managedVersion})`
          : t.settings.general.sttWhisperStatusManaged;
      case "custom":
        return t.settings.general.sttWhisperStatusCustom;
      default:
        return t.settings.general.sttWhisperStatusMissing;
    }
  })();

  return (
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
                onClick={() => onUpdateGeneralDraft({ theme: id })}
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
                onClick={() => onUpdateGeneralDraft({ language: opt.id as Language })}
              >
                <Languages size={13} aria-hidden="true" />
                <span>{opt.label}</span>
              </button>
            ))}
          </div>
        </SettingsRow>

        <SettingsRow
          title={t.settings.general.monoFontLabel}
          desc={t.settings.general.monoFontDesc}
        >
          <>
            <input
              type="text"
              className="text-input mono settings-inline-input"
              list="roomie-mono-font-presets"
              value={generalDraft.monospaceFont}
              placeholder="JetBrains Mono"
              aria-label={t.settings.general.monoFontLabel}
              onChange={(e) => onUpdateGeneralDraft({ monospaceFont: e.target.value })}
            />
            <datalist id="roomie-mono-font-presets">
              <option value="JetBrains Mono" />
              <option value="Fira Code" />
              <option value="Cascadia Code" />
              <option value="Source Code Pro" />
              <option value="IBM Plex Mono" />
            </datalist>
          </>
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
                  onClick={() => onUpdateGeneralDraft({ windowMode: opt.id })}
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
                onChange={(next) => onUpdateGeneralDraft({ pauseHover: !next })}
              />
            </SettingsRow>

            {!generalDraft.pauseHover && (
              <SettingsRow
                title={t.settings.general.hoverDelayTitle}
                desc={`${generalDraft.hoverDelayMs} ms`}
              >
                <input
                  type="range"
                  className="range-input settings-inline-range"
                  min={100}
                  max={1500}
                  step={50}
                  value={generalDraft.hoverDelayMs}
                  aria-label={t.settings.general.hoverDelayAriaLabel}
                  onChange={(e) =>
                    onUpdateGeneralDraft({
                      hoverDelayMs: Number(e.target.value),
                    })
                  }
                />
              </SettingsRow>
            )}

            <SettingsRow
              title={t.settings.general.autoHideTitle}
              desc={t.settings.general.autoHideDesc}
            >
              <Toggle
                compact
                label={t.settings.general.autoHideTitle}
                checked={generalDraft.autoHide}
                onChange={(next) => onUpdateGeneralDraft({ autoHide: next })}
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
                    onUpdateGeneralDraft({
                      collapseHysteresisMs: Number(e.target.value),
                    })
                  }
                />
              </SettingsRow>
            )}
          </>
        )}

        <SettingsRow
          title={t.settings.general.idleShutdownTitle}
          desc={t.settings.general.idleShutdownDesc}
        >
          <CustomSelect
            className="text-input settings-inline-input"
            ariaLabel={t.settings.general.idleShutdownTitle}
            value={String(generalDraft.adapterIdleTimeoutMins)}
            options={[
              { value: "0", label: t.settings.general.idleShutdownOff },
              {
                value: "5",
                label: formatMessage(t.settings.general.idleShutdownMinutes, { mins: 5 }),
              },
              {
                value: "15",
                label: formatMessage(t.settings.general.idleShutdownMinutes, { mins: 15 }),
              },
              {
                value: "30",
                label: formatMessage(t.settings.general.idleShutdownMinutes, { mins: 30 }),
              },
              {
                value: "60",
                label: formatMessage(t.settings.general.idleShutdownMinutes, { mins: 60 }),
              },
            ]}
            onChange={(next) =>
              onUpdateGeneralDraft({ adapterIdleTimeoutMins: Number(next) || 0 })
            }
          />
        </SettingsRow>

        <SettingsRow
          title={t.settings.general.notificationsTitle}
          desc={t.settings.general.notificationsDesc}
        >
          <Toggle
            compact
            label={t.settings.general.notificationsTitle}
            checked={generalDraft.notificationsEnabled}
            onChange={(next) => onUpdateGeneralDraft({ notificationsEnabled: next })}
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
            onChange={(e) => onUpdateGeneralDraft({ hotkey: e.target.value })}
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
            onChange={(next) => onUpdateGeneralDraft({ autostartEnabled: next })}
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
            onChange={(next) => onUpdateGeneralDraft({ closeToTray: next })}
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
                onClick={() =>
                  onUpdateSttDraft((prev) => ({ ...prev, backend: opt.id }))
                }
              >
                {opt.label}
              </button>
            ))}
          </div>
        </SettingsRow>

        {sttDraft.backend === "local_whisper" && (
          <>
            <div className="settings-row stacked">
              <div className="whisper-status-bar">
                <div className="whisper-status-info">
                  <span
                    className={`whisper-status-pill${whisperStatus?.available ? " is-ok" : " is-warn"}`}
                  >
                    {whisperStatus?.available ? (
                      <CheckCircle2 size={12} aria-hidden="true" />
                    ) : (
                      <AlertTriangle size={12} aria-hidden="true" />
                    )}
                    <span>{whisperStatusLabel}</span>
                  </span>
                  {whisperStatus?.resolvedBinaryPath && (
                    <code className="whisper-path-code">
                      {whisperStatus.resolvedBinaryPath}
                    </code>
                  )}
                </div>
                <div className="whisper-status-actions">
                  <button
                    type="button"
                    className="btn-secondary is-compact"
                    disabled={whisperStatusLoading || whisperActionBusy}
                    onClick={() => void onRefreshWhisperStatus()}
                  >
                    <RefreshCw size={12} aria-hidden="true" />
                    <span>{t.settings.general.sttWhisperRefresh}</span>
                  </button>
                  {whisperStatus?.canDownloadBinary !== false && (
                    <button
                      type="button"
                      className="btn-primary is-compact"
                      disabled={whisperActionBusy}
                      onClick={() => void onDownloadWhisperBinary(false)}
                    >
                      <Download size={12} aria-hidden="true" />
                      <span>
                        {whisperStatus?.managedBinary
                          ? t.settings.general.sttWhisperReinstallBinary
                          : t.settings.general.sttWhisperDownloadBinary}
                      </span>
                    </button>
                  )}
                  {whisperStatus?.downloadGpuAvailable && (
                    <button
                      type="button"
                      className="btn-secondary is-compact"
                      disabled={whisperActionBusy}
                      onClick={() => void onDownloadWhisperBinary(true)}
                    >
                      <Zap size={12} aria-hidden="true" />
                      <span>{t.settings.general.sttWhisperDownloadGpuBinary}</span>
                    </button>
                  )}
                  {whisperStatus?.pathBinary &&
                    whisperStatus?.managedBinary &&
                    whisperStatus.source === "path" && (
                      <button
                        type="button"
                        className="btn-secondary is-compact"
                        disabled={whisperActionBusy}
                        onClick={() =>
                          onUpdateSttDraft((prev) => ({
                            ...prev,
                            whisperBinary: whisperStatus.managedBinary ?? "whisper-cli",
                          }))
                        }
                      >
                        {t.settings.general.sttWhisperUseManaged}
                      </button>
                    )}
                  {whisperStatus?.pathBinary && whisperStatus.source === "managed" && (
                    <button
                      type="button"
                      className="btn-secondary is-compact"
                      disabled={whisperActionBusy}
                      onClick={() =>
                        onUpdateSttDraft((prev) => ({
                          ...prev,
                          whisperBinary: "whisper-cli",
                        }))
                      }
                    >
                      {t.settings.general.sttWhisperUsePath}
                    </button>
                  )}
                </div>
              </div>

              {binaryDownloadActive && whisperDownload && (
                <div className="whisper-progress" role="status" aria-live="polite">
                  <div className="whisper-progress-head">
                    <span>{renderProgressLabel(whisperDownload)}</span>
                    <button
                      type="button"
                      className="btn-secondary is-compact"
                      onClick={() => void onCancelWhisperDownload()}
                    >
                      <X size={12} aria-hidden="true" />
                      <span>{t.settings.general.sttWhisperCancel}</span>
                    </button>
                  </div>
                  <div className="whisper-progress-track">
                    <div
                      className={`whisper-progress-fill${whisperDownload.percent === null || whisperDownload.percent === undefined ? " is-indeterminate" : ""}`}
                      style={
                        whisperDownload.percent !== null &&
                        whisperDownload.percent !== undefined
                          ? { width: `${whisperDownload.percent}%` }
                          : undefined
                      }
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="settings-row stacked">
              <div className="whisper-model-header">
                <div className="settings-row-label">
                  <div className="setting-title">{t.settings.general.sttModelTitle}</div>
                  {matchedCatalogModel && (
                    <div className="setting-desc">
                      {matchedCatalogModel.downloaded
                        ? t.settings.general.sttWhisperModelDownloaded
                        : t.settings.general.sttWhisperModelMissing}
                      {" · "}
                      {formatMessage(t.settings.general.sttWhisperModelMemoryHint, {
                        mb: matchedCatalogModel.memoryMb,
                      })}
                    </div>
                  )}
                </div>
                <div className="whisper-model-controls">
                  {models.length > 0 ? (
                    <CustomSelect
                      className="text-input settings-inline-input"
                      ariaLabel={t.settings.general.sttModelTitle}
                      value={
                        isCustomModelSelected
                          ? CUSTOM_MODEL_OPTION
                          : matchedCatalogModel?.id ?? currentModelValue
                      }
                      options={[
                        ...models.map((m) => ({
                          value: m.id,
                          label: `${m.downloaded ? "● " : "○ "}${m.label} (${m.sizeMb} MB)`,
                        })),
                        {
                          value: CUSTOM_MODEL_OPTION,
                          label: t.settings.general.sttWhisperModelCustomOption,
                        },
                      ]}
                      onChange={(next) => {
                        if (next === CUSTOM_MODEL_OPTION) {
                          onUpdateSttDraft((prev) => ({
                            ...prev,
                            model: isCustomModelSelected ? prev.model ?? "" : "",
                          }));
                        } else {
                          onUpdateSttDraft((prev) => ({ ...prev, model: next }));
                        }
                      }}
                    />
                  ) : (
                    <input
                      type="text"
                      className="text-input mono settings-inline-input"
                      value={sttDraft.model ?? ""}
                      placeholder="base"
                      aria-label={t.settings.general.sttModelTitle}
                      onChange={(e) =>
                        onUpdateSttDraft((prev) => ({ ...prev, model: e.target.value }))
                      }
                    />
                  )}
                  {matchedCatalogModel && !matchedCatalogModel.downloaded && (
                    <button
                      type="button"
                      className="btn-primary is-compact"
                      disabled={whisperActionBusy}
                      onClick={() => void onDownloadWhisperModel(matchedCatalogModel.id)}
                    >
                      <Download size={12} aria-hidden="true" />
                      <span>{t.settings.general.sttWhisperDownloadModel}</span>
                    </button>
                  )}
                  {matchedCatalogModel?.downloaded && (
                    <button
                      type="button"
                      className="btn-secondary is-compact"
                      disabled={whisperActionBusy}
                      aria-label={t.settings.general.sttWhisperDeleteModel}
                      title={t.settings.general.sttWhisperDeleteModel}
                      onClick={() => void onDeleteWhisperModel(matchedCatalogModel.id)}
                    >
                      <Trash2 size={12} aria-hidden="true" />
                      <span>{t.settings.general.sttWhisperDeleteModel}</span>
                    </button>
                  )}
                </div>
              </div>

              {isCustomModelSelected && (
                <label className="settings-field-label">
                  <span>{t.settings.general.sttWhisperModelCustomPathTitle}</span>
                  <input
                    type="text"
                    className="text-input mono"
                    value={sttDraft.model ?? ""}
                    placeholder={t.settings.general.sttWhisperModelCustomPathPlaceholder}
                    aria-label={t.settings.general.sttWhisperModelCustomPathTitle}
                    onChange={(e) =>
                      onUpdateSttDraft((prev) => ({ ...prev, model: e.target.value }))
                    }
                  />
                </label>
              )}

              {modelDownloadActive && whisperDownload && (
                <div className="whisper-progress" role="status" aria-live="polite">
                  <div className="whisper-progress-head">
                    <span>{renderProgressLabel(whisperDownload)}</span>
                    <button
                      type="button"
                      className="btn-secondary is-compact"
                      onClick={() => void onCancelWhisperDownload()}
                    >
                      <X size={12} aria-hidden="true" />
                      <span>{t.settings.general.sttWhisperCancel}</span>
                    </button>
                  </div>
                  <div className="whisper-progress-track">
                    <div
                      className={`whisper-progress-fill${whisperDownload.percent === null || whisperDownload.percent === undefined ? " is-indeterminate" : ""}`}
                      style={
                        whisperDownload.percent !== null &&
                        whisperDownload.percent !== undefined
                          ? { width: `${whisperDownload.percent}%` }
                          : undefined
                      }
                    />
                  </div>
                </div>
              )}
            </div>

            <SettingsRow
              title={t.settings.general.sttWhisperDeviceTitle}
              desc={
                activeDevice === "cpu_ram"
                  ? t.settings.general.sttWhisperDeviceCpuDesc
                  : t.settings.general.sttWhisperDeviceGpuDesc
              }
            >
              <div
                role="radiogroup"
                aria-label={t.settings.general.sttWhisperDeviceTitle}
                className="theme-grid"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={activeDevice === "cpu_ram"}
                  className="theme-btn"
                  onClick={() =>
                    onUpdateSttDraft((prev) => ({ ...prev, computeDevice: "cpu_ram" }))
                  }
                >
                  <Cpu size={13} aria-hidden="true" />
                  <span>{t.settings.general.sttWhisperDeviceCpu}</span>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={activeDevice === "gpu_vram"}
                  className="theme-btn"
                  onClick={() =>
                    onUpdateSttDraft((prev) => ({ ...prev, computeDevice: "gpu_vram" }))
                  }
                >
                  <Zap size={13} aria-hidden="true" />
                  <span>{t.settings.general.sttWhisperDeviceGpu}</span>
                </button>
              </div>
            </SettingsRow>

            {activeDevice === "gpu_vram" && whisperStatus?.gpuSupportedHint === false && (
              <div className="settings-row">
                <div className="whisper-warning-inline" role="alert">
                  <AlertTriangle size={13} aria-hidden="true" />
                  <span>{t.settings.general.sttWhisperDeviceGpuUnsupportedWarn}</span>
                </div>
              </div>
            )}

            <SettingsRow
              title={t.settings.general.sttWhisperThreadsTitle}
              desc={formatMessage(t.settings.general.sttWhisperThreadsDesc, {
                max: maxThreads,
              })}
            >
              <div className="whisper-threads-control">
                <input
                  type="range"
                  className="range-input settings-inline-range"
                  min={1}
                  max={maxThreads}
                  step={1}
                  value={activeThreads}
                  aria-label={t.settings.general.sttWhisperThreadsTitle}
                  onChange={(e) =>
                    onUpdateSttDraft((prev) => ({
                      ...prev,
                      threads: Number(e.target.value),
                    }))
                  }
                />
                <span className="whisper-threads-value mono">
                  {formatMessage(t.settings.general.sttWhisperThreadsValue, {
                    count: activeThreads,
                  })}
                </span>
              </div>
            </SettingsRow>

            <div className="settings-row stacked">
              <div className="settings-compact-grid-2">
                <label className="settings-field-label">
                  <span>{t.settings.general.sttLanguageTitle}</span>
                  <input
                    type="text"
                    className="text-input mono"
                    value={sttDraft.language ?? ""}
                    placeholder="auto"
                    aria-label={t.settings.general.sttLanguageTitle}
                    onChange={(e) =>
                      onUpdateSttDraft((prev) => ({
                        ...prev,
                        language: e.target.value,
                      }))
                    }
                  />
                </label>
                <label className="settings-field-label">
                  <span>{t.settings.general.sttWhisperBinaryTitle}</span>
                  <input
                    type="text"
                    className="text-input mono"
                    value={sttDraft.whisperBinary ?? ""}
                    placeholder="whisper-cli"
                    title={t.settings.general.sttWhisperBinaryOverrideHint}
                    aria-label={t.settings.general.sttWhisperBinaryTitle}
                    onChange={(e) =>
                      onUpdateSttDraft((prev) => ({
                        ...prev,
                        whisperBinary: e.target.value,
                      }))
                    }
                  />
                </label>
              </div>
            </div>
          </>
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
                  onChange={(e) =>
                    onUpdateSttDraft((prev) => ({
                      ...prev,
                      apiEndpoint: e.target.value,
                    }))
                  }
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
                  onChange={(e) =>
                    onUpdateSttDraft((prev) => ({ ...prev, model: e.target.value }))
                  }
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
                  onChange={(e) =>
                    onUpdateSttDraft((prev) => ({
                      ...prev,
                      language: e.target.value,
                    }))
                  }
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
                  onChange={(e) => onSttApiKeyDraftChange(e.target.value)}
                />
                <button
                  type="button"
                  className="btn-secondary is-compact"
                  disabled={sttSaving || !sttApiKeyDraft.trim()}
                  onClick={() => void onSaveSttKey()}
                >
                  {t.settings.general.sttSaveKey}
                </button>
                {sttHasApiKey && (
                  <button
                    type="button"
                    className="btn-secondary is-compact"
                    disabled={sttSaving}
                    onClick={() => void onDeleteSttKey()}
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
                onClick={() => onUpdateGeneralDraft({ permissionProfile: p.id })}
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
            onChange={(e) => onUpdateGeneralDraft({ defaultCwd: e.target.value })}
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
                  onUpdateGeneralDraft({ terminalCommand: e.target.value })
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
                onChange={(e) => onUpdateGeneralDraft({ ideCommand: e.target.value })}
              />
            </label>
          </div>
        </div>
      </SettingsGroup>
    </div>
  );
}
