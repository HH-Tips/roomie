import { useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Save, ShieldAlert, X } from "lucide-react";
import { BitMascot, type BitMascotEmotion, type BitMascotState } from "@/components/BitMascot";
import { useModalFocusTrap } from "@/hooks/useModalFocusTrap";
import { useI18n } from "@/lib/i18n";
import { formatIpcError } from "@/lib/ipc";
import {
  buildEditableGeometryJson,
  parseMascotGeometryJson,
} from "@/lib/mascotValidation";
import type { MascotDefinition } from "@/types";

interface MascotEditModalProps {
  mascot: MascotDefinition;
  harnessId: string;
  busy?: boolean;
  onCancel: () => void;
  onSave: (updated: MascotDefinition) => Promise<void>;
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

export function MascotEditModal({
  mascot,
  harnessId,
  busy = false,
  onCancel,
  onSave,
}: MascotEditModalProps) {
  const { t } = useI18n();
  const is3d = mascot.kind === "3d";
  const [name, setName] = useState(mascot.name);
  const [description, setDescription] = useState(mascot.description);
  const [useDefaultOverlays, setUseDefaultOverlays] = useState(
    mascot.useDefaultOverlays !== false,
  );
  const [geometryText, setGeometryText] = useState(() =>
    buildEditableGeometryJson(mascot),
  );
  const [previewMode, setPreviewMode] = useState<PreviewMode>("idle");
  const [submitError, setSubmitError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useModalFocusTrap(dialogRef, {
    onEscape: () => {
      if (!busy) onCancel();
    },
  });

  const parsed = useMemo(
    () =>
      parseMascotGeometryJson(
        geometryText,
        {
          id: mascot.id,
          name: name.trim() || mascot.name,
          description,
          kind: mascot.kind,
          gridSize: mascot.gridSize,
          useDefaultOverlays,
          embeddedClips: mascot.model3d?.embeddedClips,
          glbHash: mascot.model3d?.glbHash,
        },
        t.settings.mascot.invalidJson,
      ),
    [
      description,
      geometryText,
      mascot.gridSize,
      mascot.id,
      mascot.kind,
      mascot.model3d?.embeddedClips,
      mascot.model3d?.glbHash,
      mascot.name,
      name,
      t.settings.mascot.invalidJson,
      useDefaultOverlays,
    ],
  );

  const previewState: BitMascotState =
    previewMode === "idle" ||
    previewMode === "thinking" ||
    previewMode === "tool_call" ||
    previewMode === "listening" ||
    previewMode === "permission" ||
    previewMode === "full_auto" ||
    previewMode === "error" ||
    previewMode === "done"
      ? previewMode
      : "idle";
  const previewEmotion: BitMascotEmotion | null =
    previewMode === "happy" ||
    previewMode === "sad" ||
    previewMode === "cry" ||
    previewMode === "surprised" ||
    previewMode === "confused" ||
    previewMode === "love"
      ? previewMode
      : null;

  const handleSubmit = async () => {
    setSubmitError(null);
    if (!name.trim()) {
      setSubmitError(t.settings.mascot.nameRequired);
      return;
    }
    if (!parsed.def || parsed.error) {
      setSubmitError(parsed.error ?? t.settings.mascot.invalidJson);
      return;
    }
    try {
      await onSave(parsed.def);
    } catch (err) {
      setSubmitError(formatIpcError(err));
    }
  };

  return createPortal(
    <div
      className="modal-backdrop"
      data-roomie-modal-open="true"
      role="presentation"
      onClick={() => {
        if (!busy) onCancel();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="modal-card mascot-editor-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mascot-edit-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="modal-header">
          <div>
            <h2 id="mascot-edit-title" className="modal-title">
              {t.settings.mascot.editTitle}
            </h2>
            <p className="modal-subtitle">
              <code>{mascot.id}</code>
            </p>
          </div>
          <button
            type="button"
            className="modal-close-btn"
            aria-label={t.common.cancel}
            disabled={busy}
            onClick={onCancel}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </header>

        <div className="mascot-editor-body">
          <div className="mascot-editor-top">
            <div className="mascot-editor-preview-box">
              <div className="mascot-editor-preview-stage">
                <BitMascot
                  state={previewState}
                  harnessId={harnessId}
                  emotion={previewEmotion}
                  mascot={parsed.def ?? mascot}
                  animatePreview
                />
              </div>
              <div className="mascot-preview-pills">
                {PREVIEW_MODES.map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    className={`mascot-preview-pill${previewMode === mode ? " is-active" : ""}`}
                    onClick={() => setPreviewMode(mode)}
                  >
                    {t.settings.mascot.previewStates[mode]}
                  </button>
                ))}
              </div>
            </div>

            <div className="mascot-editor-fields">
              <label className="mascot-field">
                <span className="mono-muted">{t.settings.mascot.nameLabel}</span>
                <input
                  type="text"
                  className="text-input"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    setSubmitError(null);
                  }}
                />
              </label>
              <label className="mascot-field">
                <span className="mono-muted">{t.settings.mascot.descriptionLabel}</span>
                <input
                  type="text"
                  className="text-input"
                  value={description}
                  onChange={(e) => {
                    setDescription(e.target.value);
                    setSubmitError(null);
                  }}
                />
              </label>
              {!is3d && (
                <label className="mascot-checkbox-row">
                  <input
                    type="checkbox"
                    checked={useDefaultOverlays}
                    onChange={(e) => setUseDefaultOverlays(e.target.checked)}
                  />
                  <span>{t.settings.mascot.useDefaultOverlaysLabel}</span>
                </label>
              )}
            </div>
          </div>

          <label className="mascot-field">
            <span className="mono-muted">
              {is3d ? t.settings.mascot.json3dLabel : t.settings.mascot.jsonLabel}
            </span>
            <textarea
              className="mascot-json-editor mono"
              spellCheck={false}
              value={geometryText}
              onChange={(e) => {
                setGeometryText(e.target.value);
                setSubmitError(null);
              }}
            />
          </label>

          {(parsed.error || submitError) && (
            <div className="inline-error" role="alert">
              <ShieldAlert size={13} aria-hidden="true" />
              <span>{submitError ?? parsed.error}</span>
            </div>
          )}
        </div>

        <footer className="modal-footer">
          <button
            type="button"
            className="btn-secondary"
            disabled={busy}
            onClick={onCancel}
          >
            {t.common.cancel}
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={busy || !name.trim() || Boolean(parsed.error)}
            onClick={() => void handleSubmit()}
          >
            <Save size={14} aria-hidden="true" />
            <span>{busy ? t.settings.mascot.saving : t.settings.mascot.save}</span>
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
