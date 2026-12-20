import { useEffect, useState } from "react";
import { ChevronDown, ShieldAlert } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import type { DrawerActivityStatus, PermissionProfile } from "@/types";

interface CollapsedHandleProps {
  status: DrawerActivityStatus;
  pendingApprovals: number;
  permissionProfile: PermissionProfile;
  isFullscreenSuppressed: boolean;
  onMouseEnter: () => void;
  onMouseMove: () => void;
  onMouseLeave: () => void;
  onClickOpen: () => void;
}

export function CollapsedHandle({
  status,
  pendingApprovals,
  permissionProfile,
  isFullscreenSuppressed,
  onMouseEnter,
  onMouseMove,
  onMouseLeave,
  onClickOpen,
}: CollapsedHandleProps) {
  const { t } = useI18n();
  const isFullAuto = permissionProfile === "full_auto";
  const shouldKeepPillVisible = status !== "idle";
  const [hintVisible, setHintVisible] = useState(true);

  useEffect(() => {
    if (shouldKeepPillVisible) {
      setHintVisible(true);
      return;
    }
    setHintVisible(true);
    const timer = window.setTimeout(() => {
      setHintVisible(false);
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [shouldKeepPillVisible]);

  const barClass = [
    "collapsed-handle-bar",
    isFullAuto
      ? "is-full-auto"
      : status === "awaiting_approval"
        ? "is-approval"
        : status === "running"
          ? "is-running"
          : status === "completed"
            ? "is-completed"
            : permissionProfile === "auto_edit"
              ? "is-auto-edit"
              : "is-ask",
    !hintVisible && !shouldKeepPillVisible ? "is-hidden" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const dotClass = [
    "status-dot",
    isFullAuto
      ? "coral"
      : status === "awaiting_approval"
        ? "amber"
        : status === "running"
          ? "blue pulsing"
          : "green",
  ].join(" ");

  const statusText = t.collapsedHandle.status[status];
  const label =
    status === "awaiting_approval" && pendingApprovals > 0
      ? `${statusText} (${pendingApprovals})`
      : statusText;

  return (
    <div
      className="hover-zone"
      role="button"
      tabIndex={0}
      aria-label={t.collapsedHandle.openAriaLabel}
      title={
        isFullscreenSuppressed
          ? t.collapsedHandle.fullscreenSuppressedTitle
          : t.collapsedHandle.hoverOrHotkeyTitle
      }
      onMouseEnter={onMouseEnter}
      onMouseMove={onMouseMove}
      onMouseLeave={onMouseLeave}
      onClick={onClickOpen}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onClickOpen();
        }
      }}
    >
      <div className={barClass} />
      <div
        className={`collapsed-pill${isFullAuto ? " is-full-auto" : ""}${!hintVisible && !shouldKeepPillVisible ? " is-hidden" : ""}`}
        aria-hidden={!hintVisible && !shouldKeepPillVisible}
      >
        <span className={dotClass} aria-hidden="true" />
        <span>{label}</span>
        {isFullAuto && (
          <span
            title={t.collapsedHandle.fullAutoTitle}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 3,
              color: "var(--dot-coral)",
              fontFamily: "var(--font-mono)",
              fontSize: 11,
              fontWeight: 600,
            }}
          >
            <ShieldAlert size={13} aria-hidden="true" />
            FULL-AUTO
          </span>
        )}
        <ChevronDown size={14} aria-hidden="true" style={{ color: "var(--ink-muted)" }} />
      </div>
    </div>
  );
}
