import { useState } from "react";
import { ChevronDown, ChevronUp, Plug } from "lucide-react";
import {
  harnessDotClass,
  Toggle,
} from "@/components/settings/SettingsPrimitives";
import { formatMessage, useI18n } from "@/lib/i18n";
import { formatIpcError } from "@/lib/ipc";
import type { DrawerSettings, HarnessDescriptor } from "@/types";

interface HarnessesSettingsProps {
  settings: DrawerSettings;
  harnesses: HarnessDescriptor[];
  opencodeDbPath: string;
  onUpdate: (patch: Partial<DrawerSettings>) => Promise<void> | void;
  onInitializeHarness: (harnessId: string) => Promise<void>;
}

export function HarnessesSettings({
  settings,
  harnesses,
  opencodeDbPath,
  onUpdate,
  onInitializeHarness,
}: HarnessesSettingsProps) {
  const { t } = useI18n();
  const [connectingHarness, setConnectingHarness] = useState<string | null>(null);
  const [harnessNotice, setHarnessNotice] = useState<Record<string, string>>({});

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
        })
      )}
    </div>
  );
}
