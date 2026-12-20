import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Save, ShieldAlert, X } from "lucide-react";
import { BitMascot, type BitMascotEmotion, type BitMascotState } from "@/components/BitMascot";
import { useI18n } from "@/lib/i18n";
import { formatIpcError } from "@/lib/ipc";
import type { MascotDefinition, MascotEyes, PixelRect } from "@/types";

interface MascotEditModalProps {
  mascot: MascotDefinition;
  harnessId: string;
  busy?: boolean;
  onCancel: () => void;
  onSave: (updated: MascotDefinition) => Promise<void>;
}

const VALID_FILL_RE = /^(?:\$accent|\$accentDark|#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8}))$/;

function validateRectArray(label: string, raw: unknown, gridSize: number): string | null {
  if (!Array.isArray(raw)) {
    return `${label} must be an array of rectangles.`;
  }
  if (raw.length > 256) {
    return `${label} exceeds 256 rectangles.`;
  }
  for (let i = 0; i < raw.length; i++) {
    const r = raw[i] as Record<string, unknown> | null;
    if (!r || typeof r !== "object") {
      return `${label}[${i}] must be an object.`;
    }
    const { x, y, w, h, fill, opacity } = r;
    if (
      typeof x !== "number" || !Number.isFinite(x) ||
      typeof y !== "number" || !Number.isFinite(y) ||
      typeof w !== "number" || !Number.isFinite(w) || w <= 0 ||
      typeof h !== "number" || !Number.isFinite(h) || h <= 0
    ) {
      return `${label}[${i}] has invalid coordinates or dimensions.`;
    }
    if (
      x < -1 ||
      y < -1 ||
      x > gridSize ||
      y > gridSize ||
      w > gridSize + 2 ||
      h > gridSize + 2 ||
      x + w > gridSize + 1 ||
      y + h > gridSize + 1
    ) {
      return `${label}[${i}] is outside grid bounds (0..${gridSize}).`;
    }
    if (typeof fill !== "string" || !VALID_FILL_RE.test(fill)) {
      return `${label}[${i}] has invalid color "${String(fill)}". Use hex or $accent / $accentDark.`;
    }
    if (
      opacity !== undefined &&
      (typeof opacity !== "number" || !Number.isFinite(opacity) || opacity < 0 || opacity > 1)
    ) {
      return `${label}[${i}] opacity must be between 0 and 1.`;
    }
  }
  return null;
}

function buildEditableGeometryJson(mascot: MascotDefinition): string {
  return JSON.stringify(
    {
      gridSize: mascot.gridSize,
      body: mascot.body,
      front: mascot.front ?? [],
      eyes: mascot.eyes ?? {},
    },
    null,
    2,
  );
}

export function MascotEditModal({
  mascot,
  harnessId,
  busy = false,
  onCancel,
  onSave,
}: MascotEditModalProps) {
  const { t } = useI18n();
  const [name, setName] = useState(mascot.name);
  const [description, setDescription] = useState(mascot.description);
  const [useDefaultOverlays, setUseDefaultOverlays] = useState(
    mascot.useDefaultOverlays !== false,
  );
  const [geometryText, setGeometryText] = useState(() =>
    buildEditableGeometryJson(mascot),
  );
  const [previewMode, setPreviewMode] = useState<string>("idle");
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (!busy) {
          onCancel();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [busy, onCancel]);

  const parsed = useMemo<{
    def: MascotDefinition | null;
    error: string | null;
  }>(() => {
    let raw: unknown;
    try {
      raw = JSON.parse(geometryText);
    } catch (err) {
      return {
        def: null,
        error: err instanceof Error ? err.message : t.settings.mascot.invalidJson,
      };
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return { def: null, error: t.settings.mascot.invalidJson };
    }
    const obj = raw as Record<string, unknown>;
    if (
      obj.gridSize !== undefined &&
      (typeof obj.gridSize !== "number" || !Number.isFinite(obj.gridSize))
    ) {
      return { def: null, error: "gridSize must be a finite number between 16 and 32." };
    }
    const gridSize =
      typeof obj.gridSize === "number" ? Math.round(obj.gridSize) : mascot.gridSize;
    if (gridSize < 16 || gridSize > 32) {
      return { def: null, error: "gridSize must be between 16 and 32." };
    }
    const bodyErr = validateRectArray("body", obj.body, gridSize);
    if (bodyErr) return { def: null, error: bodyErr };
    if ((obj.body as unknown[]).length === 0) {
      return { def: null, error: "body cannot be empty." };
    }
    if (obj.front !== undefined) {
      const frontErr = validateRectArray("front", obj.front, gridSize);
      if (frontErr) return { def: null, error: frontErr };
    }
    const eyesObj = (obj.eyes ?? {}) as Record<string, unknown>;
    if (typeof eyesObj !== "object" || eyesObj === null || Array.isArray(eyesObj)) {
      return { def: null, error: "eyes must be an object." };
    }
    const eyeKeys = [
      "idle",
      "blink",
      "happy",
      "poke",
      "sad",
      "cry",
      "confused",
      "love",
      "error",
    ] as const;
    const cleanEyes: MascotEyes = {};
    for (const key of eyeKeys) {
      if (eyesObj[key] !== undefined && eyesObj[key] !== null) {
        const err = validateRectArray(`eyes.${key}`, eyesObj[key], gridSize);
        if (err) return { def: null, error: err };
        cleanEyes[key] = eyesObj[key] as PixelRect[];
      }
    }

    return {
      def: {
        id: mascot.id,
        name: name.trim() || mascot.name,
        description: description.trim(),
        source: "custom",
        gridSize,
        body: obj.body as PixelRect[],
        front: (obj.front as PixelRect[]) ?? [],
        eyes: cleanEyes,
        useDefaultOverlays,
      },
      error: null,
    };
  }, [description, geometryText, mascot.id, mascot.gridSize, mascot.name, name, t.settings.mascot.invalidJson, useDefaultOverlays]);

  const previewState: BitMascotState =
    previewMode === "thinking" ||
    previewMode === "permission" ||
    previewMode === "listening" ||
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
            className="ctrl-btn icon-only"
            style={{ width: 28, height: 28 }}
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
                />
              </div>
              <div className="mascot-preview-pills">
                {(["idle", "happy", "thinking", "permission", "full_auto", "love"] as const).map(
                  (mode) => (
                    <button
                      key={mode}
                      type="button"
                      className={`mascot-preview-pill${previewMode === mode ? " is-active" : ""}`}
                      onClick={() => setPreviewMode(mode)}
                    >
                      {t.settings.mascot.previewStates[mode]}
                    </button>
                  ),
                )}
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
              <label className="mascot-checkbox-row">
                <input
                  type="checkbox"
                  checked={useDefaultOverlays}
                  onChange={(e) => setUseDefaultOverlays(e.target.checked)}
                />
                <span>{t.settings.mascot.useDefaultOverlaysLabel}</span>
              </label>
            </div>
          </div>

          <label className="mascot-field">
            <span className="mono-muted">{t.settings.mascot.jsonLabel}</span>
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
