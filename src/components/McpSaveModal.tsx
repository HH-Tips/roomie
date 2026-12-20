import { useEffect } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Check, X } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import type { McpSaveRequest } from "@/types";

interface McpSaveModalProps {
  request: McpSaveRequest;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function McpSaveModal({
  request,
  busy = false,
  onCancel,
  onConfirm,
}: McpSaveModalProps) {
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

  const isStdio = request.transport.toLowerCase() === "stdio";
  const envEntries = Object.entries(request.env);
  const headerEntries = Object.entries(request.headers);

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
        aria-labelledby="mcp-save-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="modal-header">
          <div>
            <h2 id="mcp-save-title" className="modal-title">
              {request.isUpdate ? t.mcpSave.titleUpdate : t.mcpSave.titleAdd}
            </h2>
            <p className="modal-subtitle">{t.mcpSave.subtitle}</p>
          </div>
          <button
            type="button"
            className="ctrl-btn icon-only"
            style={{ width: 28, height: 28 }}
            aria-label={t.mcpSave.cancelAriaLabel}
            disabled={busy}
            onClick={onCancel}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </header>

        {isStdio && (
          <div className="mcp-save-warning" role="note">
            <AlertTriangle size={15} aria-hidden="true" />
            <span>{t.mcpSave.stdioWarning}</span>
          </div>
        )}

        <div className="skill-delete-details">
          <div className="skill-delete-row">
            <span className="mono-muted">{t.mcpSave.idLabel}</span>
            <div className="skill-delete-name-group">
              <strong>{request.id}</strong>
              <span className="cap-badge">{request.transport}</span>
              {!request.enabled && (
                <span className="cap-badge">{t.mcpDelete.disabledBadge}</span>
              )}
            </div>
          </div>

          {isStdio ? (
            <>
              <div className="skill-delete-row">
                <span className="mono-muted">{t.mcpSave.commandLabel}</span>
                <p className="skill-delete-desc">
                  <code>{request.command || "—"}</code>
                </p>
              </div>
              {request.args.length > 0 && (
                <div className="skill-delete-row">
                  <span className="mono-muted">{t.mcpSave.argsLabel}</span>
                  <p className="skill-delete-desc">
                    <code>{request.args.join(" ")}</code>
                  </p>
                </div>
              )}
              {envEntries.length > 0 && (
                <div className="skill-delete-row">
                  <span className="mono-muted">{t.mcpSave.envLabel}</span>
                  <p className="skill-delete-desc">
                    <code>
                      {envEntries.map(([k, v]) => `${k}=${v}`).join("\n")}
                    </code>
                  </p>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="skill-delete-row">
                <span className="mono-muted">{t.mcpSave.urlLabel}</span>
                <p className="skill-delete-desc">
                  <code>{request.url || "—"}</code>
                </p>
              </div>
              {headerEntries.length > 0 && (
                <div className="skill-delete-row">
                  <span className="mono-muted">{t.mcpSave.headersLabel}</span>
                  <p className="skill-delete-desc">
                    <code>
                      {headerEntries.map(([k, v]) => `${k}: ${v}`).join("\n")}
                    </code>
                  </p>
                </div>
              )}
            </>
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
            disabled={busy}
            onClick={onConfirm}
          >
            <Check size={14} aria-hidden="true" />
            <span>
              {busy
                ? t.mcpSave.saving
                : request.isUpdate
                  ? t.mcpSave.confirmUpdate
                  : t.mcpSave.confirmAdd}
            </span>
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
