import {
  AppWindow,
  Contrast,
  Languages,
  Moon,
  PanelTop,
  Sun,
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
  WindowMode,
} from "@/types";

interface GeneralSettingsProps {
  generalDraft: GeneralDraft;
  sttDraft: SttConfig;
  sttApiKeyDraft: string;
  sttHasApiKey: boolean;
  sttSaving: boolean;
  isNormalWindow: boolean;
  supportsAnchoredDrawer: boolean;
  onUpdateGeneralDraft: (patch: Partial<GeneralDraft>) => void;
  onUpdateSttDraft: (updater: (prev: SttConfig) => SttConfig) => void;
  onSttApiKeyDraftChange: (value: string) => void;
  onSaveSttKey: () => Promise<void>;
  onDeleteSttKey: () => Promise<void>;
}

export function GeneralSettings({
  generalDraft,
  sttDraft,
  sttApiKeyDraft,
  sttHasApiKey,
  sttSaving,
  isNormalWindow,
  supportsAnchoredDrawer,
  onUpdateGeneralDraft,
  onUpdateSttDraft,
  onSttApiKeyDraftChange,
  onSaveSttKey,
  onDeleteSttKey,
}: GeneralSettingsProps) {
  const { t } = useI18n();

  const themes: Array<{ id: ThemeMode; label: string; icon: typeof Moon }> = [
    { id: "dark", label: t.settings.general.themeDark, icon: Moon },
    { id: "light", label: t.settings.general.themeLight, icon: Sun },
    { id: "system", label: t.settings.general.themeSystem, icon: Contrast },
  ];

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
                  onChange={(e) =>
                    onUpdateSttDraft((prev) => ({
                      ...prev,
                      whisperBinary: e.target.value,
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
                  placeholder="base"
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
