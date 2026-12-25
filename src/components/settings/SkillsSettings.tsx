import { lazy, Suspense, useState } from "react";
import { Plus, RefreshCw, ShieldAlert, Trash2 } from "lucide-react";
import {
  SettingsGroup,
  Toggle,
} from "@/components/settings/SettingsPrimitives";
import { formatMessage, useI18n } from "@/lib/i18n";
import { formatIpcError } from "@/lib/ipc";
import type { SkillEntry, SkillsOverview } from "@/types";

const SkillDeleteModal = lazy(() =>
  import("@/components/SkillDeleteModal").then((m) => ({
    default: m.SkillDeleteModal,
  })),
);

interface SkillsSettingsProps {
  skillsOverview: SkillsOverview;
  onRefreshSkills: () => Promise<void>;
  onSetSkillEnabled: (id: string, enabled: boolean) => Promise<void>;
  onAddSkillDir: (dir: string) => Promise<SkillsOverview>;
  onRemoveSkillDir: (dir: string) => Promise<void>;
  onDeleteSkill: (id: string) => Promise<void>;
}

export function SkillsSettings({
  skillsOverview,
  onRefreshSkills,
  onSetSkillEnabled,
  onAddSkillDir,
  onRemoveSkillDir,
  onDeleteSkill,
}: SkillsSettingsProps) {
  const { t } = useI18n();
  const [newSkillDir, setNewSkillDir] = useState("");
  const [skillDirError, setSkillDirError] = useState<string | null>(null);
  const [skillActionError, setSkillActionError] = useState<string | null>(null);
  const [skillToDelete, setSkillToDelete] = useState<SkillEntry | null>(null);
  const [deletingSkillId, setDeletingSkillId] = useState<string | null>(null);
  const [refreshingSkills, setRefreshingSkills] = useState(false);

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

  return (
    <>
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

      {skillToDelete && (
        <Suspense fallback={null}>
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
        </Suspense>
      )}
    </>
  );
}
