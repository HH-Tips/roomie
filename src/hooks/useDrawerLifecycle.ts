import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  type SetStateAction,
} from "react";
import { ipc } from "@/lib/ipc";
import type { DrawerSettings, DrawerState, PermissionProfile } from "@/types";

export const MIN_WIDTH_PERCENT = 35;
export const MAX_WIDTH_PERCENT = 70;
export const MIN_DRAWER_WIDTH_PX = 640;

export function clampWidthPercent(value: number): number {
  return Math.min(MAX_WIDTH_PERCENT, Math.max(MIN_WIDTH_PERCENT, Math.round(value)));
}

export const NEXT_PROFILE: Record<PermissionProfile, PermissionProfile> = {
  ask: "auto_edit",
  auto_edit: "full_auto",
  full_auto: "ask",
};

export function mergeBackendDrawerState(
  prev: DrawerState,
  next: DrawerState,
): DrawerState {
  if (
    prev.isOpen === next.isOpen &&
    prev.isPinned === next.isPinned &&
    prev.isFullscreenSuppressed === next.isFullscreenSuppressed &&
    prev.isNormalWindow === next.isNormalWindow &&
    prev.supportsAnchoredDrawer === next.supportsAnchoredDrawer &&
    prev.permissionProfile === next.permissionProfile
  ) {
    return prev;
  }
  return {
    ...next,
    status: prev.status,
    pendingApprovals: prev.pendingApprovals,
  };
}

export function applyTheme(mode: DrawerSettings["theme"]): void {
  const root = document.documentElement;
  if (mode === "system") {
    const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    root.classList.toggle("dark", prefersDark);
    return;
  }
  root.classList.toggle("dark", mode === "dark");
}

interface UseDrawerLifecycleParams {
  tauriConnected: boolean;
  drawerState: DrawerState;
  setDrawerState: Dispatch<SetStateAction<DrawerState>>;
  settings: DrawerSettings;
  setSettings: Dispatch<SetStateAction<DrawerSettings>>;
  latestSettingsRef: MutableRefObject<DrawerSettings>;
  drawerShellRef: RefObject<HTMLDivElement | null>;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  isCompactViewport: boolean;
  sidebarOpen: boolean;
  setSidebarOpen: Dispatch<SetStateAction<boolean>>;
  pttState: "idle" | "recording" | "transcribing";
  isResizingSidebar: boolean;
  isDragging: boolean;
  isPickingCwdRef: MutableRefObject<boolean>;
  hasHandoff: boolean;
  onBeforeCollapse?: () => void;
}

export function useDrawerLifecycle({
  tauriConnected,
  drawerState,
  setDrawerState,
  settings,
  setSettings,
  latestSettingsRef,
  drawerShellRef,
  inputRef,
  isCompactViewport,
  sidebarOpen,
  setSidebarOpen,
  pttState,
  isResizingSidebar,
  isDragging,
  isPickingCwdRef,
  hasHandoff,
  onBeforeCollapse,
}: UseDrawerLifecycleParams) {
  const [isResizing, setIsResizing] = useState(false);
  const [resizeSide, setResizeSide] = useState<"left" | "right" | "bottom" | null>(
    null,
  );
  const hoverTimerRef = useRef<number | null>(null);
  const collapseTimerRef = useRef<number | null>(null);
  const focusTimerRef = useRef<number | null>(null);
  const resizeStartRef = useRef<{
    side: "left" | "right" | "bottom";
    startX: number;
    startY: number;
    startWidthPx: number;
    startHeight: number;
  } | null>(null);
  const resizeMaxHeightRef = useRef<number | null>(null);

  const clearTimers = () => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    if (collapseTimerRef.current !== null) {
      window.clearTimeout(collapseTimerRef.current);
      collapseTimerRef.current = null;
    }
    if (focusTimerRef.current !== null) {
      window.clearTimeout(focusTimerRef.current);
      focusTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      clearTimers();
    };
  }, []);

  useEffect(() => {
    if (drawerState.isFullscreenSuppressed && hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  }, [drawerState.isFullscreenSuppressed]);

  useEffect(() => {
    if (
      (drawerState.isPinned || pttState !== "idle" || isDragging || hasHandoff) &&
      collapseTimerRef.current !== null
    ) {
      window.clearTimeout(collapseTimerRef.current);
      collapseTimerRef.current = null;
    }
  }, [drawerState.isPinned, pttState, isDragging, hasHandoff]);

  const handleOpen = async () => {
    clearTimers();
    setDrawerState((prev) => (prev.isOpen ? prev : { ...prev, isOpen: true }));
    if (!tauriConnected) {
      return;
    }
    focusTimerRef.current = window.setTimeout(() => {
      focusTimerRef.current = null;
      inputRef.current?.focus({ preventScroll: true });
    }, 40);
    try {
      const next = await ipc.setDrawerOpen(true);
      setDrawerState((prev) => mergeBackendDrawerState(prev, next));
    } catch {
      // Keep optimistic state; backend event stream will reconcile if needed.
    }
  };

  const handleCollapse = async () => {
    if (drawerState.isNormalWindow) return;
    clearTimers();
    onBeforeCollapse?.();
    if (isCompactViewport) setSidebarOpen(false);
    setDrawerState((prev) => (!prev.isOpen ? prev : { ...prev, isOpen: false }));
    if (!tauriConnected) {
      return;
    }
    try {
      const next = await ipc.setDrawerOpen(false);
      setDrawerState((prev) => mergeBackendDrawerState(prev, next));
    } catch {
      // Keep optimistic state; backend event stream will reconcile if needed.
    }
  };

  const handleTogglePin = async () => {
    const nextPinned = !drawerState.isPinned;
    if (nextPinned && collapseTimerRef.current !== null) {
      window.clearTimeout(collapseTimerRef.current);
      collapseTimerRef.current = null;
    }
    if (!tauriConnected) {
      setDrawerState((prev) => ({ ...prev, isPinned: nextPinned }));
      return;
    }
    try {
      const next = await ipc.setDrawerPinned(nextPinned);
      setDrawerState((prev) => ({
        ...mergeBackendDrawerState(prev, next),
        isPinned: nextPinned,
      }));
    } catch {
      // Keep current state if backend call fails.
    }
  };

  const handleCyclePermission = async () => {
    const prevProfile = drawerState.permissionProfile;
    const prevSettings = latestSettingsRef.current;
    const nextProfile = NEXT_PROFILE[prevProfile];
    const nextSettings: DrawerSettings = {
      ...prevSettings,
      permissionProfile: nextProfile,
    };
    latestSettingsRef.current = nextSettings;
    setSettings(nextSettings);
    if (!tauriConnected) {
      setDrawerState((prev) => ({ ...prev, permissionProfile: nextProfile }));
      return;
    }
    try {
      const next = await ipc.setPermissionProfile(nextProfile);
      setDrawerState((prev) => ({
        ...mergeBackendDrawerState(prev, next),
        permissionProfile: nextProfile,
      }));
    } catch {
      latestSettingsRef.current = prevSettings;
      setSettings(prevSettings);
    }
  };

  const scheduleHoverOpen = () => {
    if (
      drawerState.isOpen ||
      settings.pauseHover ||
      drawerState.isFullscreenSuppressed
    ) {
      return;
    }
    if (collapseTimerRef.current !== null) {
      window.clearTimeout(collapseTimerRef.current);
      collapseTimerRef.current = null;
    }
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
    }
    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = null;
      void handleOpen();
    }, settings.hoverDelayMs);
  };

  const handleHandleMouseEnter = () => {
    scheduleHoverOpen();
  };

  const handleHandleMouseMove = () => {
    scheduleHoverOpen();
  };

  const handleHandleMouseLeave = () => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  };

  const handleDrawerMouseEnter = () => {
    if (collapseTimerRef.current !== null) {
      window.clearTimeout(collapseTimerRef.current);
      collapseTimerRef.current = null;
    }
  };

  const handleDrawerMouseLeave = () => {
    if (collapseTimerRef.current !== null) {
      window.clearTimeout(collapseTimerRef.current);
      collapseTimerRef.current = null;
    }
    if (
      drawerState.isNormalWindow ||
      !drawerState.isOpen ||
      drawerState.isPinned ||
      !settings.autoHide ||
      (isCompactViewport && sidebarOpen) ||
      pttState !== "idle" ||
      isResizing ||
      isResizingSidebar ||
      isDragging ||
      isPickingCwdRef.current ||
      hasHandoff ||
      Boolean(document.querySelector('[data-roomie-modal-open="true"]')) ||
      Boolean(document.querySelector('[data-roomie-select-open="true"]')) ||
      Boolean(document.querySelector('[data-roomie-context-menu="true"]'))
    ) {
      return;
    }
    collapseTimerRef.current = window.setTimeout(() => {
      collapseTimerRef.current = null;
      void handleCollapse();
    }, settings.collapseHysteresisMs);
  };

  const handleResizeStart = (
    e: ReactPointerEvent<HTMLDivElement>,
    side: "left" | "right" | "bottom",
  ) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const maxDrawerWidthPx = tauriConnected
      ? window.innerWidth
      : (window.innerWidth * MAX_WIDTH_PERCENT) / 100;
    const screenWidthPx = maxDrawerWidthPx / (MAX_WIDTH_PERCENT / 100);
    const measuredWidth = drawerShellRef.current?.getBoundingClientRect().width;
    const fallbackWidthPx = Math.min(
      maxDrawerWidthPx,
      Math.max(
        MIN_DRAWER_WIDTH_PX,
        (screenWidthPx * clampWidthPercent(settings.widthPercent)) / 100,
      ),
    );
    const currentWidthPx =
      measuredWidth && measuredWidth > 0 ? measuredWidth : fallbackWidthPx;
    resizeStartRef.current = {
      side,
      startX: e.clientX,
      startY: e.clientY,
      startWidthPx: currentWidthPx,
      startHeight: settings.heightPx,
    };
    if (side === "bottom") {
      const fallbackMaxHeight = Math.max(
        360,
        window.screen?.availHeight ? window.screen.availHeight - 40 : 1200,
      );
      resizeMaxHeightRef.current = fallbackMaxHeight;
      if (tauriConnected) {
        void ipc
          .setVerticalResize(true, settings.heightPx)
          .then((maxH) => {
            if (maxH && resizeStartRef.current?.side === "bottom") {
              resizeMaxHeightRef.current = maxH;
            }
          })
          .catch(() => undefined);
      }
    }
    setResizeSide(side);
    setIsResizing(true);
  };

  const handleResizeMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const start = resizeStartRef.current;
    if (!start) return;

    if (start.side === "bottom") {
      const minHeight = 360;
      const maxHeight =
        resizeMaxHeightRef.current ?? Math.max(minHeight, window.innerHeight - 16);
      const nextHeight = Math.min(
        maxHeight,
        Math.max(minHeight, Math.round(start.startHeight + (e.clientY - start.startY))),
      );
      setSettings((prev) => {
        const next = { ...prev, heightPx: nextHeight };
        latestSettingsRef.current = next;
        return next;
      });
      return;
    }

    const deltaX =
      start.side === "right" ? e.clientX - start.startX : start.startX - e.clientX;
    const maxDrawerWidthPx = tauriConnected
      ? window.innerWidth
      : (window.innerWidth * MAX_WIDTH_PERCENT) / 100;
    const screenWidthPx = maxDrawerWidthPx / (MAX_WIDTH_PERCENT / 100);
    const clampedPx = Math.min(
      maxDrawerWidthPx,
      Math.max(MIN_DRAWER_WIDTH_PX, start.startWidthPx + deltaX * 2),
    );
    const nextPercent = clampWidthPercent((clampedPx / screenWidthPx) * 100);
    setSettings((prev) => {
      const next = { ...prev, widthPercent: nextPercent };
      latestSettingsRef.current = next;
      return next;
    });
  };

  const handleResizeEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    const started = resizeStartRef.current;
    if (!started) return;
    resizeStartRef.current = null;
    resizeMaxHeightRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setResizeSide(null);
    setIsResizing(false);
    if (tauriConnected) {
      if (started.side === "bottom") {
        void ipc
          .updateSettings(latestSettingsRef.current)
          .catch(() =>
            ipc.setVerticalResize(false, latestSettingsRef.current.heightPx),
          );
      } else {
        void ipc.updateSettings(latestSettingsRef.current);
      }
    }
  };

  return {
    isResizing,
    resizeSide,
    clearTimers,
    handleOpen,
    handleCollapse,
    handleTogglePin,
    handleCyclePermission,
    handleHandleMouseEnter,
    handleHandleMouseMove,
    handleHandleMouseLeave,
    handleDrawerMouseEnter,
    handleDrawerMouseLeave,
    handleResizeStart,
    handleResizeMove,
    handleResizeEnd,
  };
}
