import { useEffect } from "react";
import { createPortal } from "react-dom";
import { Trash2, X } from "lucide-react";
import { BitMascot } from "@/components/BitMascot";
import { useI18n } from "@/lib/i18n";
import type { MascotDefinition } from "@/types";

interface MascotDeleteModalProps {
  id: string;
  name: string;
  description: string;
  mascot?: MascotDefinition | null;
  harnessId?: string;
  isActive?: boolean;
  requestedByAgent?: boolean;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function MascotDeleteModal({
  id,
  name,
  description,
  mascot = null,
  harnessId = "opencode",
  isActive = false,
  requestedByAgent = false,
  busy = false,
  onCancel,
  onConfirm,
}: MascotDeleteModalProps) {
  const { t } = useI18n();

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
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mascot-delete-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="modal-header">
          <div>
            <h2 id="mascot-delete-title" className="modal-title">
              {requestedByAgent
                ? t.mascotDelete.titleAgent
                : t.mascotDelete.titleUser}
            </h2>
            <p className="modal-subtitle">
              {isActive
                ? t.mascotDelete.subtitleActiveFallback
                : t.mascotDelete.subtitle}
            </p>
          </div>
          <button
            type="button"
            className="ctrl-btn icon-only"
            style={{ width: 28, height: 28 }}
            aria-label={t.mascotDelete.cancelAriaLabel}
            disabled={busy}
            onClick={onCancel}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </header>

        <div className="skill-delete-details">
          <div className="mascot-delete-preview-row">
            {mascot && (
              <div className="mascot-delete-preview" aria-hidden="true">
                <BitMascot
                  state="idle"
                  harnessId={harnessId}
                  mascot={mascot}
                  compact
                />
              </div>
            )}
            <div className="skill-delete-row" style={{ flex: 1 }}>
              <span className="mono-muted">{t.mascotDelete.nameLabel}</span>
              <div className="skill-delete-name-group">
                <strong>{name}</strong>
                {id && <code>{id}</code>}
                {isActive && (
                  <span className="cap-badge accent">
                    {t.settings.mascot.activeBadge}
                  </span>
                )}
              </div>
            </div>
          </div>
          <div className="skill-delete-row">
            <span className="mono-muted">{t.mascotDelete.descriptionLabel}</span>
            <p className="skill-delete-desc">
              {description.trim() || t.mascotDelete.noDescription}
            </p>
          </div>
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
            className="btn-danger"
            disabled={busy}
            onClick={onConfirm}
          >
            <Trash2 size={14} aria-hidden="true" />
            <span>{busy ? t.mascotDelete.deleting : t.common.delete}</span>
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
