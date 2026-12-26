import { lazy, Suspense, useState } from "react";
import { Check, Pencil, RefreshCw, ShieldAlert, Sparkles, Trash2 } from "lucide-react";
import {
  BitMascot,
  type BitMascotEmotion,
  type BitMascotState,
} from "@/components/BitMascot";
import { SettingsGroup } from "@/components/settings/SettingsPrimitives";
import { useI18n } from "@/lib/i18n";
import { formatIpcError } from "@/lib/ipc";
import type { MascotDefinition, MascotsOverview } from "@/types";

const MascotEditModal = lazy(() =>
  import("@/components/MascotEditModal").then((m) => ({
    default: m.MascotEditModal,
  })),
);
const MascotDeleteModal = lazy(() =>
  import("@/components/MascotDeleteModal").then((m) => ({
    default: m.MascotDeleteModal,
  })),
);

interface MascotSettingsProps {
  activeHarnessId: string;
  mascotsOverview: MascotsOverview;
  onRefreshMascots: () => Promise<void>;
  onSelectMascot: (id: string) => Promise<void>;
  onSaveMascot: (mascot: MascotDefinition) => Promise<void>;
  onDeleteMascot: (id: string) => Promise<void>;
}

const PREVIEW_MODES = [
  "idle",
  "happy",
  "sad",
  "cry",
  "surprised",
  "confused",
  "love",
  "thinking",
  "tool_call",
  "listening",
  "permission",
  "full_auto",
  "done",
  "error",
] as const;

type PreviewMode = (typeof PREVIEW_MODES)[number];

export function MascotSettings({
  activeHarnessId,
  mascotsOverview,
  onRefreshMascots,
  onSelectMascot,
  onSaveMascot,
  onDeleteMascot,
}: MascotSettingsProps) {
  const { t } = useI18n();
  const [mascotPreviewMode, setMascotPreviewMode] = useState<PreviewMode>("idle");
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

  const previewState: BitMascotState =
    mascotPreviewMode === "idle" ||
    mascotPreviewMode === "thinking" ||
    mascotPreviewMode === "tool_call" ||
    mascotPreviewMode === "listening" ||
    mascotPreviewMode === "permission" ||
    mascotPreviewMode === "full_auto" ||
    mascotPreviewMode === "done" ||
    mascotPreviewMode === "error"
      ? mascotPreviewMode
      : "idle";
  const previewEmotion: BitMascotEmotion | null =
    mascotPreviewMode === "happy" ||
    mascotPreviewMode === "sad" ||
    mascotPreviewMode === "cry" ||
    mascotPreviewMode === "surprised" ||
    mascotPreviewMode === "confused" ||
    mascotPreviewMode === "love"
      ? mascotPreviewMode
      : null;

  const is3dMascot = (m: MascotDefinition) =>
    m.kind === "3d" || m.id === "default";
  const mascots3d = mascotsOverview.mascots.filter(is3dMascot);
  const mascots2d = mascotsOverview.mascots.filter((m) => !is3dMascot(m));

  const renderMascotCard = (m: MascotDefinition) => {
    const isActive = m.id === mascotsOverview.activeId;
    const isBuiltin =
      m.source === "builtin" || m.id === "default" || m.id === "bit";
    const is3d = is3dMascot(m);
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
              framing="portrait"
              animatePreview
            />
          </div>
          <div className="mascot-card-meta">
            <div className="mascot-card-title-row">
              <span className="mascot-card-name">{m.name}</span>
              <span className="cap-badge">
                {is3d ? t.settings.mascot.badge3d : t.settings.mascot.badge2d}
              </span>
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
  };

  return (
    <>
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
              <div
                className="setting-title"
                style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
              >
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
              {PREVIEW_MODES.map((mode) => (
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

          {mascots3d.length > 0 && (
            <div className="mascot-grid-wrap mascot-category-block">
              <div className="mascot-category-title">
                <span>{t.settings.mascot.section3dTitle}</span>
                <span className="cap-badge">{mascots3d.length}</span>
              </div>
              <div className="mascot-grid">
                {mascots3d.map(renderMascotCard)}
              </div>
            </div>
          )}

          {mascots2d.length > 0 && (
            <div className="mascot-grid-wrap mascot-category-block">
              <div className="mascot-category-title">
                <span>{t.settings.mascot.section2dTitle}</span>
                <span className="cap-badge">{mascots2d.length}</span>
              </div>
              <div className="mascot-grid">
                {mascots2d.map(renderMascotCard)}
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

      {mascotToEdit && (
        <Suspense fallback={null}>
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
        </Suspense>
      )}

      {mascotToDelete && (
        <Suspense fallback={null}>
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
        </Suspense>
      )}
    </>
  );
}
