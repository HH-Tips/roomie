import { useEffect } from "react";
import { createPortal } from "react-dom";
import { Check, X } from "lucide-react";
import { useI18n } from "@/lib/i18n";

interface UnsavedSettingsModalProps {
  busy?: boolean;
  error?: string | null;
  onStay: () => void;
  onDiscard: () => void;
  onApply: () => void;
}

export function UnsavedSettingsModal({
  busy = false,
  error = null,
  onStay,
  onDiscard,
  onApply,
}: UnsavedSettingsModalProps) {
  const { t } = useI18n();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (!busy) {
          onStay();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [busy, onStay]);

  return createPortal(
    <div
      className="modal-backdrop"
      data-roomie-modal-open="true"
      role="presentation"
      onClick={() => {
        if (!busy) onStay();
      }}
    >
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="unsaved-settings-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="modal-header">
          <div>
            <h2 id="unsaved-settings-title" className="modal-title">
              {t.settings.general.unsavedModalTitle}
            </h2>
            <p className="modal-subtitle">
              {t.settings.general.unsavedModalDesc}
            </p>
          </div>
          <button
            type="button"
            className="ctrl-btn icon-only"
            style={{ width: 28, height: 28 }}
            aria-label={t.settings.general.unsavedModalStay}
            disabled={busy}
            onClick={onStay}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </header>

        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}

        <footer className="modal-footer">
          <button
            type="button"
            className="btn-secondary"
            disabled={busy}
            onClick={onStay}
          >
            {t.settings.general.unsavedModalStay}
          </button>
          <button
            type="button"
            className="btn-danger"
            disabled={busy}
            onClick={onDiscard}
          >
            {t.settings.general.unsavedModalDiscardAndLeave}
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={busy}
            onClick={onApply}
          >
            <Check size={14} aria-hidden="true" />
            <span>
              {busy
                ? t.settings.general.applyingChanges
                : t.settings.general.unsavedModalApplyAndLeave}
            </span>
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
