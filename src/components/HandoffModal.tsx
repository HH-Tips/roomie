import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Code2, Copy, Terminal, X } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import type { HandoffPlan } from "@/types";

interface HandoffModalProps {
  plan: HandoffPlan;
  hasLiveSession: boolean;
  onClose: () => void;
  onOpenTerminal: () => void;
  onOpenIde: () => void;
}

export function HandoffModal({
  plan,
  hasLiveSession,
  onClose,
  onOpenTerminal,
  onOpenIde,
}: HandoffModalProps) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, [onClose]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(plan.resumeCommand);
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 1600);
    } catch {
      // Clipboard non disponibile.
    }
  };

  return createPortal(
    <div
      className="modal-backdrop"
      data-roomie-modal-open="true"
      role="presentation"
      onClick={onClose}
    >
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="handoff-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="modal-header">
          <div>
            <h2 id="handoff-title" className="modal-title">
              {t.handoff.title}
            </h2>
            <p className="modal-subtitle">
              {hasLiveSession ? (
                <>
                  {t.handoff.subtitleLivePrefix} <code>session/close</code>{" "}
                  {t.handoff.subtitleLiveSuffix}
                </>
              ) : (
                t.handoff.subtitleNoSession
              )}
            </p>
          </div>
          <button
            type="button"
            className="ctrl-btn icon-only"
            style={{ width: 28, height: 28 }}
            aria-label={t.handoff.closeAriaLabel}
            onClick={onClose}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </header>

        <div className="handoff-details">
          <div className="handoff-row">
            <span className="mono-muted">{t.handoff.harnessLabel}</span>
            <code>{plan.harnessId}</code>
          </div>
          <div className="handoff-row">
            <span className="mono-muted">{t.handoff.acpSessionLabel}</span>
            <code>{hasLiveSession ? plan.sessionId : t.handoff.sessionNotStarted}</code>
          </div>
          <div className="handoff-row">
            <span className="mono-muted">cwd</span>
            <code>{plan.cwd}</code>
          </div>
        </div>

        {hasLiveSession && (
          <div className="handoff-cmd-box">
            <code className="handoff-cmd">{plan.resumeCommand}</code>
            <button
              type="button"
              className="ctrl-btn icon-only"
              style={{ width: 28, height: 28 }}
              aria-label={t.handoff.copyResumeCommandAriaLabel}
              onClick={() => void handleCopy()}
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
            </button>
          </div>
        )}

        <footer className="modal-footer">
          <button type="button" className="btn-secondary" onClick={onOpenIde}>
            <Code2 size={14} aria-hidden="true" />
            <span>{t.handoff.openInIde}</span>
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={!hasLiveSession}
            onClick={onOpenTerminal}
          >
            <Terminal size={14} aria-hidden="true" />
            <span>{t.handoff.closeAcpAndOpenTerminal}</span>
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
