import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { RotateCcw, X } from "lucide-react";
import {
  BitMascot,
  type BitMascotEmotion,
  type BitMascotReaction,
  type BitMascotState,
} from "@/components/BitMascot";
import { useModalFocusTrap } from "@/hooks/useModalFocusTrap";
import { useI18n } from "@/lib/i18n";
import type { MascotDefinition } from "@/types";

const RoomieMascot3D = lazy(() =>
  import("@/components/RoomieMascot3D").then((m) => ({
    default: m.RoomieMascot3D,
  })),
);
const CustomMascot3D = lazy(() =>
  import("@/components/CustomMascot3D").then((m) => ({
    default: m.CustomMascot3D,
  })),
);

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
  initialFraming?: "portrait" | "full";
  onClose: () => void;
}

export function MascotPreviewModal({
  name,
  state,
  harnessId,
  mascot = null,
  emotion = null,
  initialFraming = "full",
  onClose,
}: MascotPreviewModalProps) {
  const { t } = useI18n();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const clickTimestampsRef = useRef<number[]>([]);
  const reactionTimerRef = useRef<number | null>(null);

  const [framing, setFraming] = useState<"portrait" | "full">(initialFraming);
  const [previewOverride, setPreviewOverride] = useState<PreviewOverride>("live");
  const [reaction, setReaction] = useState<BitMascotReaction>("none");
  const [resetOrbitTick, setResetOrbitTick] = useState(0);

  const isDefault3D = !mascot || mascot.id === "default";
  const isCustom3D = Boolean(mascot && mascot.kind === "3d" && mascot.id !== "default");
  const is3DMascot = isDefault3D || isCustom3D;

  useModalFocusTrap(dialogRef, { onEscape: onClose });

  useEffect(() => {
    return () => {
      if (reactionTimerRef.current !== null) {
        window.clearTimeout(reactionTimerRef.current);
      }
    };
  }, []);

  const handleInteract = useCallback(() => {
    const now = Date.now();
    clickTimestampsRef.current = [
      ...clickTimestampsRef.current.filter((ts) => now - ts < 1100),
      now,
    ];
    if (reactionTimerRef.current !== null) {
      window.clearTimeout(reactionTimerRef.current);
    }
    if (clickTimestampsRef.current.length >= 4) {
      setReaction("poke");
      clickTimestampsRef.current = [];
    } else {
      setReaction("happy");
    }
    reactionTimerRef.current = window.setTimeout(() => {
      setReaction("none");
    }, 1500);
  }, []);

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

  const fallback = (
    <div
      className="roomie-3d-stage"
      role="status"
      aria-label={t.mascot.loadingAriaLabel}
    >
      <div className="roomie-mascot-loader" aria-hidden="true">
        <span className="roomie-mascot-spinner" />
      </div>
    </div>
  );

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
            {is3DMascot && (
              <>
                <div className="mascot-preview-framing" role="group">
                  <button
                    type="button"
                    className={`mascot-preview-pill${framing === "full" ? " is-active" : ""}`}
                    onClick={() => setFraming("full")}
                  >
                    {t.mascot.previewFramingFull}
                  </button>
                  <button
                    type="button"
                    className={`mascot-preview-pill${framing === "portrait" ? " is-active" : ""}`}
                    onClick={() => setFraming("portrait")}
                  >
                    {t.mascot.previewFramingPortrait}
                  </button>
                </div>
                <button
                  type="button"
                  className="modal-close-btn"
                  aria-label={t.mascot.resetViewTitle}
                  title={t.mascot.resetViewTitle}
                  onClick={() => setResetOrbitTick((n) => n + 1)}
                >
                  <RotateCcw size={13} aria-hidden="true" />
                </button>
              </>
            )}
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
          {!is3DMascot ? (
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
          ) : isCustom3D && mascot ? (
            <Suspense fallback={fallback}>
              <CustomMascot3D
                mascot={mascot}
                state={effectiveState}
                harnessId={harnessId}
                emotion={effectiveEmotion}
                reaction={reaction}
                framing={framing}
                interactive
                animatePreview
                orbitable
                resetOrbitTick={resetOrbitTick}
                onInteract={handleInteract}
              />
            </Suspense>
          ) : (
            <Suspense fallback={fallback}>
              <RoomieMascot3D
                state={effectiveState}
                harnessId={harnessId}
                emotion={effectiveEmotion}
                reaction={reaction}
                framing={framing}
                interactive
                animatePreview
                orbitable
                resetOrbitTick={resetOrbitTick}
                onInteract={handleInteract}
              />
            </Suspense>
          )}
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
          {is3DMascot && (
            <span className="mascot-preview-hint">{t.mascot.previewHint}</span>
          )}
        </footer>
      </div>
    </div>,
    document.body,
  );
}
