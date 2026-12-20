import { useEffect } from "react";
import { createPortal } from "react-dom";
import { Trash2, X } from "lucide-react";
import { useI18n } from "@/lib/i18n";

interface McpDeleteModalProps {
  id: string;
  transport: string;
  detail: string;
  enabled?: boolean;
  requestedByAgent?: boolean;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function McpDeleteModal({
  id,
  transport,
  detail,
  enabled = true,
  requestedByAgent = false,
  busy = false,
  onCancel,
  onConfirm,
}: McpDeleteModalProps) {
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
        aria-labelledby="mcp-delete-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="modal-header">
          <div>
            <h2 id="mcp-delete-title" className="modal-title">
              {requestedByAgent ? t.mcpDelete.titleAgent : t.mcpDelete.titleUser}
            </h2>
            <p className="modal-subtitle">{t.mcpDelete.subtitle}</p>
          </div>
          <button
            type="button"
            className="ctrl-btn icon-only"
            style={{ width: 28, height: 28 }}
            aria-label={t.mcpDelete.cancelAriaLabel}
            disabled={busy}
            onClick={onCancel}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </header>

        <div className="skill-delete-details">
          <div className="skill-delete-row">
            <span className="mono-muted">{t.mcpDelete.idLabel}</span>
            <div className="skill-delete-name-group">
              <strong>{id}</strong>
              <span className="cap-badge">{transport}</span>
              {!enabled && (
                <span className="cap-badge">{t.mcpDelete.disabledBadge}</span>
              )}
            </div>
          </div>
          {detail.trim() && (
            <div className="skill-delete-row">
              <span className="mono-muted">{t.mcpDelete.targetLabel}</span>
              <p className="skill-delete-desc">
                <code>{detail}</code>
              </p>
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
            className="btn-danger"
            disabled={busy}
            onClick={onConfirm}
          >
            <Trash2 size={14} aria-hidden="true" />
            <span>{busy ? t.mcpDelete.deleting : t.common.delete}</span>
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
