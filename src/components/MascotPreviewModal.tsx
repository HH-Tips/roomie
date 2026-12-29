import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import {
  BitMascot,
  type BitMascotEmotion,
  type BitMascotState,
} from "@/components/BitMascot";
import { useModalFocusTrap } from "@/hooks/useModalFocusTrap";
import { useI18n } from "@/lib/i18n";
import type { MascotDefinition } from "@/types";

const PREVIEW_OVERRIDES = [
  "live",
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

type PreviewOverride = (typeof PREVIEW_OVERRIDES)[number];

interface MascotPreviewModalProps {
  name: string;
  state: BitMascotState;
  harnessId: string;
  mascot?: MascotDefinition | null;
  emotion?: BitMascotEmotion | null;
  onClose: () => void;
}

export function MascotPreviewModal({
  name,
  state,
  harnessId,
  mascot = null,
  emotion = null,
  onClose,
}: MascotPreviewModalProps) {
  const { t } = useI18n();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const [previewOverride, setPreviewOverride] = useState<PreviewOverride>("live");

  useModalFocusTrap(dialogRef, { onEscape: onClose });

  const effectiveState: BitMascotState =
    previewOverride === "idle" ||
    previewOverride === "thinking" ||
    previewOverride === "tool_call" ||
    previewOverride === "listening" ||
    previewOverride === "permission" ||
    previewOverride === "full_auto" ||
    previewOverride === "done" ||
    previewOverride === "error"
      ? previewOverride
      : previewOverride === "live"
        ? state
        : "idle";

  const effectiveEmotion: BitMascotEmotion | null =
    previewOverride === "happy" ||
    previewOverride === "sad" ||
    previewOverride === "cry" ||
    previewOverride === "surprised" ||
    previewOverride === "confused" ||
    previewOverride === "love"
      ? previewOverride
      : previewOverride === "live"
        ? emotion
        : null;

  return createPortal(
    <div
      className="modal-backdrop mascot-preview-backdrop"
      data-roomie-modal-open="true"
      role="presentation"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="modal-card mascot-preview-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mascot-preview-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="mascot-preview-header">
          <h2 id="mascot-preview-title" className="mascot-preview-title">
            {name}
          </h2>
          <div className="mascot-preview-header-actions">
            <button
              type="button"
              className="modal-close-btn"
              aria-label={t.mascot.closePreviewAriaLabel}
              onClick={onClose}
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        </header>

        <div className="mascot-preview-stage">
          <div className="mascot-preview-custom-wrap">
            <BitMascot
              state={effectiveState}
              harnessId={harnessId}
              mascot={mascot}
              emotion={effectiveEmotion}
              animatePreview
              interactive={false}
              suspended={false}
              paused={false}
            />
          </div>
        </div>

        <footer className="mascot-preview-footer">
          <div className="mascot-preview-pills">
            {PREVIEW_OVERRIDES.map((mode) => (
              <button
                key={mode}
                type="button"
                className={`mascot-preview-pill${previewOverride === mode ? " is-active" : ""}`}
                onClick={() => setPreviewOverride(mode)}
              >
                {mode === "live"
                  ? t.mascot.previewLive
                  : t.settings.mascot.previewStates[mode]}
              </button>
            ))}
          </div>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
