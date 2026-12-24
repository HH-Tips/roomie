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
      className={`hover-zone${isFullscreenSuppressed ? " is-fullscreen-suppressed" : ""}`}
      role="button"
      tabIndex={isFullscreenSuppressed ? -1 : 0}
      aria-hidden={isFullscreenSuppressed || undefined}
      aria-label={t.collapsedHandle.openAriaLabel}
      title={
        isFullscreenSuppressed
          ? t.collapsedHandle.fullscreenSuppressedTitle
          : t.collapsedHandle.hoverOrHotkeyTitle
      }
      onMouseEnter={onMouseEnter}
      onMouseMove={onMouseMove}
      onMouseLeave={onMouseLeave}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onClick={() => {
        if (isFullscreenSuppressed) return;
        onClickOpen();
      }}
      onKeyDown={(e) => {
        if (isFullscreenSuppressed) return;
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
            className="collapsed-full-auto-tag"
            title={t.collapsedHandle.fullAutoTitle}
          >
            <ShieldAlert size={12} aria-hidden="true" />
            FULL-AUTO
          </span>
        )}
        <ChevronDown size={13} className="collapsed-chevron" aria-hidden="true" />
      </div>
    </div>
  );
}
