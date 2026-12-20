import { useEffect } from "react";
import { createPortal } from "react-dom";
import { Trash2, X } from "lucide-react";
import { useI18n } from "@/lib/i18n";

interface SkillDeleteModalProps {
  name: string;
  id: string;
  description: string;
  source?: string;
  requestedByAgent?: boolean;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function SkillDeleteModal({
  name,
  id,
  description,
  source,
  requestedByAgent = false,
  busy = false,
  onCancel,
  onConfirm,
}: SkillDeleteModalProps) {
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
        aria-labelledby="skill-delete-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="modal-header">
          <div>
            <h2 id="skill-delete-title" className="modal-title">
              {requestedByAgent ? t.skillDelete.titleAgent : t.skillDelete.titleUser}
            </h2>
            <p className="modal-subtitle">
              {t.skillDelete.subtitlePrefix}
              <code>SKILL.md</code> {t.skillDelete.subtitleSuffix}
            </p>
          </div>
          <button
            type="button"
            className="ctrl-btn icon-only"
            style={{ width: 28, height: 28 }}
            aria-label={t.skillDelete.cancelAriaLabel}
            disabled={busy}
            onClick={onCancel}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </header>

        <div className="skill-delete-details">
          <div className="skill-delete-row">
            <span className="mono-muted">{t.skillDelete.nameLabel}</span>
            <div className="skill-delete-name-group">
              <strong>{name}</strong>
              {id && id.toLowerCase() !== name.toLowerCase() && (
                <code>{id}</code>
              )}
              {source === "extra" && (
                <span className="cap-badge">{t.common.extraBadge}</span>
              )}
            </div>
          </div>
          <div className="skill-delete-row">
            <span className="mono-muted">{t.skillDelete.descriptionLabel}</span>
            <p className="skill-delete-desc">
              {description.trim() || t.skillDelete.noDescription}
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
            <span>{busy ? t.skillDelete.deleting : t.common.delete}</span>
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
