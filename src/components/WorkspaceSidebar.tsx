import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  BookmarkPlus,
  Check,
  ChevronDown,
  Copy,
  Download,
  FolderOpen,
  FolderSearch,
  GitBranch,
  GitFork,
  History,
  MessageSquareDashed,
  Pencil,
  Pin,
  Search,
  Settings,
  SquarePen,
  Star,
  Trash2,
  X,
} from "lucide-react";
import {
  BitMascot,
  BitToolboxBadge,
  type BitMascotEmotion,
  type BitMascotState,
} from "@/components/BitMascot";
import {
  classifyHistoryGroup,
  type HistoryTimeGroup,
} from "@/lib/history";
import { formatMessage, useI18n } from "@/lib/i18n";
import type {
  GitCwdStatus,
  HarnessDescriptor,
  HistoryItem,
  HistorySearchHit,
  MascotDefinition,
  PinnedFavorite,
  RecentCwdEntry,
} from "@/types";
import { ORCHESTRATOR_HARNESS_ID } from "@/types";

const HISTORY_PAGE_SIZE = 40;
export const SIDEBAR_DEFAULT_WIDTH = 252;
export const SIDEBAR_MIN_WIDTH = 200;
export const SIDEBAR_MAX_WIDTH = 440;

interface WorkspaceSidebarProps {
  isOpen: boolean;
  isCompact: boolean;
  width: number;
  drawerIsOpen: boolean;
  contentSuspended?: boolean;
  hasHydrated?: boolean;
  activeHarness: HarnessDescriptor | undefined;
  activeHarnessId: string;
  enabledHarnesses: HarnessDescriptor[];
  bitMascotState: BitMascotState;
  activeMascotDef: MascotDefinition | null;
  activeMascotEmotion: BitMascotEmotion | null;
  bitStatusDotClass: string;
  bitStatusLabel: string;
  cwd: string;
  cwdCopied: boolean;
  cwdChangeDisabled?: boolean;
  isTemporaryCwd?: boolean;
  gitStatus?: GitCwdStatus | null;
  recentCwds?: RecentCwdEntry[];
  favorites?: PinnedFavorite[];
  onApplyFavorite?: (fav: PinnedFavorite) => void;
  onRemoveFavorite?: (id: string) => void;
  onCopyCwd: () => void;
  onChangeCwd: () => void;
  onSelectCwd?: (path: string) => void;
  onTogglePinCwd?: (path: string, pinned: boolean) => void;
  onRemoveRecentCwd?: (path: string) => void;
  onSelectHarness: (harnessId: string) => void;
  onOpenOrchestratorConfig?: () => void;
  onNewChat: () => void;
  onNewTemporaryChat: () => void;
  historyView: "saved" | "temporary";
  onHistoryViewChange: (view: "saved" | "temporary") => void;
  onClearTemporaryChats?: () => void;
  items: HistoryItem[];
  activeId: string;
  query: string;
  searchHits?: Record<string, HistorySearchHit>;
  searchFocusTick: number;
  onQueryChange: (q: string) => void;
  onSelect: (id: string) => void;
  onRename?: (id: string, nextTitle: string) => void;
  onTogglePinChat?: (id: string) => void;
  onSaveTemporaryChat?: (id: string) => void;
  onForkChat?: (id: string) => void;
  canForkHarness?: (harnessId: string) => boolean;
  onExportChat?: (id: string) => void;
  onDelete?: (id: string) => void;
  onResizeWidth: (nextWidth: number) => void;
  onResetWidth: () => void;
  onResizingChange?: (resizing: boolean) => void;
  onClose: () => void;
}

export const WorkspaceSidebar = memo(function WorkspaceSidebar({
  isOpen,
  isCompact,
  width,
  drawerIsOpen,
  contentSuspended = false,
  hasHydrated = true,
  activeHarness,
  activeHarnessId,
  enabledHarnesses,
  bitMascotState,
  activeMascotDef,
  activeMascotEmotion,
  bitStatusDotClass,
  bitStatusLabel,
  cwd,
  cwdCopied,
  cwdChangeDisabled = false,
  isTemporaryCwd = false,
  gitStatus = null,
  recentCwds = [],
  favorites = [],
  onApplyFavorite,
  onRemoveFavorite,
  onCopyCwd,
  onChangeCwd,
  onSelectCwd,
  onTogglePinCwd,
  onRemoveRecentCwd,
  onSelectHarness,
  onOpenOrchestratorConfig,
  onNewChat,
  onNewTemporaryChat,
  historyView,
  onHistoryViewChange,
  onClearTemporaryChats,
  items,
  activeId,
  query,
  searchHits,
  searchFocusTick,
  onQueryChange,
  onSelect,
  onRename,
  onTogglePinChat,
  onSaveTemporaryChat,
  onForkChat,
  canForkHarness,
  onExportChat,
  onDelete,
  onResizeWidth,
  onResetWidth,
  onResizingChange,
  onClose,
}: WorkspaceSidebarProps) {
  const { t } = useI18n();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [visibleLimit, setVisibleLimit] = useState(HISTORY_PAGE_SIZE);
  const [isResizing, setIsResizing] = useState(false);
  const [cwdPopoverOpen, setCwdPopoverOpen] = useState(false);
  const [harnessFilter, setHarnessFilter] = useState<string>("all");
  const [onlyCurrentCwd, setOnlyCurrentCwd] = useState(false);
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const cwdPopoverRef = useRef<HTMLDivElement | null>(null);
  const skipBlurCommitRef = useRef(false);
  const resizeStartRef = useRef<{ startX: number; startWidth: number } | null>(null);

  useEffect(() => {
    if (!cwdPopoverOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        cwdPopoverRef.current &&
        !cwdPopoverRef.current.contains(e.target as Node)
      ) {
        setCwdPopoverOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setCwdPopoverOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [cwdPopoverOpen]);

  const pinnedCwds = useMemo(
    () => recentCwds.filter((e) => e.pinned),
    [recentCwds],
  );
  const unpinnedCwds = useMemo(
    () => recentCwds.filter((e) => !e.pinned),
    [recentCwds],
  );
  const currentCwdPinned = useMemo(
    () => recentCwds.some((e) => e.path === cwd && e.pinned),
    [recentCwds, cwd],
  );

  const getCwdBasename = (p: string): string => {
    const cleaned = p.replace(/[\\/]+$/, "");
    if (!cleaned) return p;
    const parts = cleaned.split(/[\\/]/);
    return parts[parts.length - 1] || p;
  };

  const clampWidth = (raw: number) => {
    const viewportCap =
      typeof window !== "undefined"
        ? Math.max(SIDEBAR_MIN_WIDTH, window.innerWidth - 320)
        : SIDEBAR_MAX_WIDTH;
    const max = Math.min(SIDEBAR_MAX_WIDTH, viewportCap);
    return Math.round(Math.min(max, Math.max(SIDEBAR_MIN_WIDTH, raw)));
  };

  const handleResizePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (isCompact || !isOpen || e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    resizeStartRef.current = { startX: e.clientX, startWidth: width };
    setIsResizing(true);
    onResizingChange?.(true);
  };

  const handleResizePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const start = resizeStartRef.current;
    if (!start) return;
    const delta = e.clientX - start.startX;
    onResizeWidth(clampWidth(start.startWidth + delta));
  };

  const handleResizePointerEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!resizeStartRef.current) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    resizeStartRef.current = null;
    setIsResizing(false);
    onResizingChange?.(false);
  };

  const handleResizeKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (isCompact || !isOpen) return;
    const step = e.shiftKey ? 32 : 12;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      onResizeWidth(clampWidth(width - step));
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      onResizeWidth(clampWidth(width + step));
    }
  };

  useEffect(() => {
    if (!isOpen) {
      setEditingId(null);
      setDraftTitle("");
    }
  }, [isOpen]);

  useEffect(() => {
    if (searchFocusTick === 0 || !isOpen) return;
    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    }, 40);
    return () => window.clearTimeout(timer);
  }, [searchFocusTick, isOpen]);

  useEffect(() => {
    setVisibleLimit(HISTORY_PAGE_SIZE);
  }, [query]);

  useEffect(() => {
    if (editingId && renameInputRef.current) {
      skipBlurCommitRef.current = false;
      renameInputRef.current.focus();
      renameInputRef.current.select();
    }
  }, [editingId]);

  const startRename = (item: HistoryItem) => {
    skipBlurCommitRef.current = false;
    setEditingId(item.id);
    setDraftTitle(item.title);
  };

  const cancelRename = () => {
    skipBlurCommitRef.current = true;
    setEditingId(null);
    setDraftTitle("");
  };

  const commitRename = (item: HistoryItem) => {
    if (skipBlurCommitRef.current) {
      skipBlurCommitRef.current = false;
      return;
    }
    const trimmed = draftTitle.trim();
    skipBlurCommitRef.current = true;
    setEditingId(null);
    setDraftTitle("");
    if (trimmed && trimmed !== item.title) {
      onRename?.(item.id, trimmed);
    }
  };

  const regularSavedItems = useMemo(
    () => items.filter((item) => !item.temporary && item.messages.length > 0),
    [items],
  );
  const tempSavedItems = useMemo(
    () => items.filter((item) => Boolean(item.temporary) && item.messages.length > 0),
    [items],
  );
  const savedItems = historyView === "temporary" ? tempSavedItems : regularSavedItems;
  const hasUnreadRegular = useMemo(
    () => regularSavedItems.some((item) => item.unread && item.id !== activeId),
    [regularSavedItems, activeId],
  );
  const hasUnreadTemp = useMemo(
    () => tempSavedItems.some((item) => item.unread && item.id !== activeId),
    [tempSavedItems, activeId],
  );
  const hasClearableTemp = useMemo(
    () => tempSavedItems.some((item) => !item.isRunning),
    [tempSavedItems],
  );
  const availableFilterHarnesses = useMemo(() => {
    const ids = new Set<string>();
    for (const item of savedItems) {
      if (item.harnessId) ids.add(item.harnessId);
    }
    return Array.from(ids);
  }, [savedItems]);
  const normalized = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    return savedItems.filter((item) => {
      if (harnessFilter !== "all" && item.harnessId !== harnessFilter) {
        return false;
      }
      if (onlyCurrentCwd && cwd && item.cwd !== cwd) {
        return false;
      }
      if (!normalized) return true;
      if (
        item.title.toLowerCase().includes(normalized) ||
        item.harnessId.toLowerCase().includes(normalized) ||
        item.modelId.toLowerCase().includes(normalized) ||
        (item.temporary && item.cwd.toLowerCase().includes(normalized))
      ) {
        return true;
      }
      if (searchHits !== undefined && !item.temporary) {
        return Boolean(searchHits[item.id]);
      }
      return item.messages.some((msg) =>
        msg.content.toLowerCase().includes(normalized),
      );
    });
  }, [normalized, savedItems, searchHits, harnessFilter, onlyCurrentCwd, cwd]);

  const pagedFiltered = useMemo(
    () => filtered.slice(0, visibleLimit),
    [filtered, visibleLimit],
  );
  const remainingCount = Math.max(0, filtered.length - pagedFiltered.length);

  const groups: HistoryTimeGroup[] =
    historyView === "temporary"
      ? ["today", "yesterday", "last7Days", "older"]
      : ["pinned", "today", "yesterday", "last7Days", "older"];
  const groupLabel = (group: HistoryTimeGroup) => {
    switch (group) {
      case "pinned":
        return t.history.groupPinned;
      case "today":
        return t.history.groupToday;
      case "yesterday":
        return t.history.groupYesterday;
      case "last7Days":
        return t.history.groupLast7Days;
      case "older":
        return t.history.groupOlder;
    }
  };

  const activeHarnessDotClass =
    activeHarness?.state === "connected"
      ? "green"
      : activeHarness?.state === "auth_required"
        ? "amber"
        : activeHarness?.available
          ? "blue"
          : "muted";

  return (
    <>
      {isCompact && isOpen && (
        <div
          className="sidebar-scrim"
          aria-hidden="true"
          onClick={onClose}
        />
      )}
      <aside
        id="workspace-sidebar"
        className={`workspace-sidebar${isOpen ? " is-open" : ""}${isCompact ? " is-compact" : ""}${isResizing ? " is-resizing" : ""}`}
        style={
          !isCompact
            ? ({ "--sidebar-width": `${width}px` } as CSSProperties)
            : undefined
        }
        aria-label={t.history.title}
        aria-hidden={!isOpen}
        inert={!isOpen ? true : undefined}
      >
        <div className="workspace-sidebar-inner">
          {isCompact && (
            <div className="sidebar-compact-head">
              <span className="sidebar-compact-title">
                <History size={14} aria-hidden="true" />
                <span>{t.history.title}</span>
              </span>
              <button
                type="button"
                className="modal-close-btn"
                aria-label={t.history.closeAriaLabel}
                onClick={onClose}
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>
          )}

          <div className="companion-card">
            <div className="companion-top">
              <div className="companion-avatar-box">
                <BitMascot
                  state={bitMascotState}
                  harnessId={activeHarnessId}
                  mascot={activeMascotDef}
                  emotion={activeMascotEmotion}
                  framing="portrait"
                  interactive={drawerIsOpen}
                />
                {bitMascotState === "tool_call" && <BitToolboxBadge />}
              </div>
              <div className="companion-meta">
                <div className="companion-name-row">
                  <span
                    className={`status-dot ${activeHarnessDotClass}`}
                    aria-hidden="true"
                  />
                  <span className="companion-name">
                    {activeHarness?.displayName ?? activeHarnessId}
                  </span>
                </div>
                <div className="companion-status-row">
                  <span className={`status-dot ${bitStatusDotClass}`} aria-hidden="true" />
                  <span className="companion-status-text">{bitStatusLabel}</span>
                </div>
                <span className="companion-proto-pill">ACP v1</span>
              </div>
            </div>

            {enabledHarnesses.length > 0 && (
              <div className="harness-switcher" role="group" aria-label={t.app.harnessLabel}>
                {enabledHarnesses.map((h) => {
                  const selected = h.id === activeHarnessId;
                  const dotClass =
                    h.state === "connected"
                      ? "green"
                      : h.available
                        ? "blue"
                        : "muted";
                  if (h.id === ORCHESTRATOR_HARNESS_ID) {
                    return (
                      <div
                        key={h.id}
                        className={`harness-chip harness-chip-orchestrator${selected ? " is-selected" : ""}`}
                      >
                        <button
                          type="button"
                          className="harness-chip-main"
                          aria-pressed={selected}
                          title={h.displayName}
                          onClick={() => onSelectHarness(h.id)}
                        >
                          <span
                            className={`status-dot ${dotClass}`}
                            aria-hidden="true"
                          />
                          <span className="harness-chip-label">{h.displayName}</span>
                        </button>
                        {onOpenOrchestratorConfig && (
                          <button
                            type="button"
                            className="harness-chip-gear-btn"
                            aria-label={t.orchestrator.configureAriaLabel}
                            title={t.orchestrator.configureTitle}
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenOrchestratorConfig();
                            }}
                          >
                            <Settings size={11} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    );
                  }
                  return (
                    <button
                      key={h.id}
                      type="button"
                      className={`harness-chip${selected ? " is-selected" : ""}`}
                      aria-pressed={selected}
                      title={
                        h.available
                          ? h.resolvedBinary ?? h.displayName
                          : formatMessage(t.app.binaryNotFoundInPath, {
                              command: h.command,
                            })
                      }
                      onClick={() => onSelectHarness(h.id)}
                    >
                      <span
                        className={`status-dot ${dotClass}`}
                        aria-hidden="true"
                      />
                      <span className="harness-chip-label">{h.displayName}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {cwd && (
              <div
                ref={cwdPopoverRef}
                className="cwd-popover-anchor"
              >
                <div className={`cwd-pill${cwdCopied ? " is-copied" : ""}${cwdPopoverOpen ? " is-open" : ""}${isTemporaryCwd ? " is-temporary" : ""}`}>
                  <button
                    type="button"
                    className="cwd-pill-copy-btn"
                    title={cwd}
                    aria-label={t.app.cwdPopoverAriaLabel}
                    aria-expanded={cwdPopoverOpen}
                    onClick={() => setCwdPopoverOpen((prev) => !prev)}
                  >
                    <FolderOpen size={12} className="cwd-pill-icon" aria-hidden="true" />
                    <span className="cwd-pill-path">{cwd}</span>
                    <ChevronDown size={11} className="cwd-pill-chevron" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="cwd-pill-change-btn"
                    title={t.app.copyCwdTitle}
                    aria-label={t.app.copyCwdTitle}
                    onClick={onCopyCwd}
                  >
                    {cwdCopied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
                  </button>
                </div>
                {gitStatus && (
                  <div
                    className={`cwd-git-badge${gitStatus.dirty ? " is-dirty" : ""}`}
                    title={
                      gitStatus.dirty
                        ? `${gitStatus.branch} (dirty)`
                        : gitStatus.branch
                    }
                  >
                    <GitBranch size={10} aria-hidden="true" />
                    <span className="cwd-git-branch">{gitStatus.branch}</span>
                    {gitStatus.dirty && (
                      <span className="cwd-git-dirty-dot" aria-hidden="true" />
                    )}
                  </div>
                )}

                {cwdPopoverOpen && (
                  <div
                    className="cwd-popover"
                    role="dialog"
                    aria-label={t.app.cwdPopoverAriaLabel}
                    data-roomie-select-open="true"
                  >
                    <div className="cwd-popover-current">
                      <span className="cwd-popover-current-path" title={cwd}>
                        {cwd}
                      </span>
                      {onTogglePinCwd && !isTemporaryCwd && (
                        <button
                          type="button"
                          className={`cwd-popover-icon-btn${currentCwdPinned ? " is-pinned" : ""}`}
                          title={formatMessage(
                            currentCwdPinned ? t.app.cwdUnpinAriaLabel : t.app.cwdPinAriaLabel,
                            { path: cwd },
                          )}
                          aria-label={formatMessage(
                            currentCwdPinned ? t.app.cwdUnpinAriaLabel : t.app.cwdPinAriaLabel,
                            { path: cwd },
                          )}
                          onClick={() => onTogglePinCwd(cwd, !currentCwdPinned)}
                        >
                          <Pin size={12} aria-hidden="true" />
                        </button>
                      )}
                    </div>

                    {pinnedCwds.length > 0 && (
                      <div className="cwd-popover-group">
                        <span className="cwd-popover-group-label">{t.app.cwdPinnedGroup}</span>
                        {pinnedCwds.map((entry) => (
                          <div
                            key={entry.path}
                            className={`cwd-popover-item${entry.path === cwd ? " is-active" : ""}`}
                          >
                            <button
                              type="button"
                              className="cwd-popover-item-main"
                              title={entry.path}
                              disabled={cwdChangeDisabled}
                              onClick={() => {
                                setCwdPopoverOpen(false);
                                if (entry.path !== cwd) {
                                  onSelectCwd?.(entry.path);
                                }
                              }}
                            >
                              <span className="cwd-popover-item-name">
                                {getCwdBasename(entry.path)}
                              </span>
                              <span className="cwd-popover-item-path">
                                {entry.path}
                              </span>
                            </button>
                            {onTogglePinCwd && (
                              <button
                                type="button"
                                className="cwd-popover-icon-btn is-pinned"
                                aria-label={formatMessage(t.app.cwdUnpinAriaLabel, { path: entry.path })}
                                onClick={() => onTogglePinCwd(entry.path, false)}
                              >
                                <Pin size={11} aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    {unpinnedCwds.length > 0 && (
                      <div className="cwd-popover-group">
                        <span className="cwd-popover-group-label">{t.app.cwdRecentGroup}</span>
                        {unpinnedCwds.map((entry) => (
                          <div
                            key={entry.path}
                            className={`cwd-popover-item${entry.path === cwd ? " is-active" : ""}`}
                          >
                            <button
                              type="button"
                              className="cwd-popover-item-main"
                              title={entry.path}
                              disabled={cwdChangeDisabled}
                              onClick={() => {
                                setCwdPopoverOpen(false);
                                if (entry.path !== cwd) {
                                  onSelectCwd?.(entry.path);
                                }
                              }}
                            >
                              <span className="cwd-popover-item-name">
                                {getCwdBasename(entry.path)}
                              </span>
                              <span className="cwd-popover-item-path">
                                {entry.path}
                              </span>
                            </button>
                            {onTogglePinCwd && (
                              <button
                                type="button"
                                className="cwd-popover-icon-btn"
                                aria-label={formatMessage(t.app.cwdPinAriaLabel, { path: entry.path })}
                                onClick={() => onTogglePinCwd(entry.path, true)}
                              >
                                <Pin size={11} aria-hidden="true" />
                              </button>
                            )}
                            {onRemoveRecentCwd && (
                              <button
                                type="button"
                                className="cwd-popover-icon-btn"
                                aria-label={formatMessage(t.app.cwdRemoveRecentAriaLabel, { path: entry.path })}
                                onClick={() => onRemoveRecentCwd(entry.path)}
                              >
                                <X size={11} aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    {pinnedCwds.length === 0 && unpinnedCwds.length === 0 && (
                      <div className="cwd-popover-empty">{t.app.cwdNoRecents}</div>
                    )}

                    <div className="cwd-popover-footer">
                      <button
                        type="button"
                        className="cwd-popover-browse-btn"
                        disabled={cwdChangeDisabled}
                        onClick={() => {
                          setCwdPopoverOpen(false);
                          onChangeCwd();
                        }}
                      >
                        <FolderSearch size={12} aria-hidden="true" />
                        <span>{t.app.cwdBrowseFolder}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {favorites.length > 0 && (
            <div className="sidebar-favorites" aria-label={t.history.favoritesLabel}>
              {favorites.map((fav) => (
                <span key={fav.id} className="favorite-chip">
                  <button
                    type="button"
                    className="favorite-chip-btn"
                    title={`${fav.harnessId} · ${fav.modelId}${fav.reasoning ? ` · ${fav.reasoning}` : ""}`}
                    onClick={() => onApplyFavorite?.(fav)}
                  >
                    <Star size={10} aria-hidden="true" />
                    <span className="favorite-chip-label">{fav.label}</span>
                  </button>
                  {onRemoveFavorite && (
                    <button
                      type="button"
                      className="favorite-chip-remove"
                      aria-label={formatMessage(t.history.removeFavoriteAriaLabel, {
                        label: fav.label,
                      })}
                      onClick={() => onRemoveFavorite(fav.id)}
                    >
                      <X size={10} aria-hidden="true" />
                    </button>
                  )}
                </span>
              ))}
            </div>
          )}

          <div className="sidebar-actions">
            <div className="sidebar-new-row">
              <button
                type="button"
                className="sidebar-new-btn"
                onClick={() => {
                  onNewChat();
                  if (isCompact) onClose();
                }}
              >
                <span className="sidebar-new-btn-left">
                  <SquarePen size={14} aria-hidden="true" />
                  <span>{t.app.newChat}</span>
                </span>
                <kbd className="kbd-hint">Ctrl+N</kbd>
              </button>
              <button
                type="button"
                className="sidebar-temp-btn"
                title={t.app.newTemporaryChatTitle}
                aria-label={t.app.newTemporaryChatTitle}
                onClick={() => {
                  onNewTemporaryChat();
                  if (isCompact) onClose();
                }}
              >
                <MessageSquareDashed size={14} aria-hidden="true" />
                <span>{t.app.newTemporaryChat}</span>
              </button>
            </div>

            <div className="sidebar-history-tabs" role="tablist" aria-label={t.history.title}>
              <button
                type="button"
                role="tab"
                aria-selected={historyView === "saved"}
                className={`sidebar-history-tab${historyView === "saved" ? " is-active" : ""}`}
                onClick={() => onHistoryViewChange("saved")}
              >
                <History size={12} aria-hidden="true" />
                <span>{t.history.tabSaved}</span>
                {hasUnreadRegular && (
                  <span className="sidebar-tab-unread-dot" aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={historyView === "temporary"}
                className={`sidebar-history-tab is-temporary${historyView === "temporary" ? " is-active" : ""}`}
                onClick={() => onHistoryViewChange("temporary")}
              >
                <MessageSquareDashed size={12} aria-hidden="true" />
                <span>{t.history.tabTemporary}</span>
                {tempSavedItems.length > 0 && (
                  <span className="sidebar-tab-count">{tempSavedItems.length}</span>
                )}
                {hasUnreadTemp && (
                  <span className="sidebar-tab-unread-dot" aria-hidden="true" />
                )}
              </button>
            </div>

            {historyView === "temporary" && (
              <div className="sidebar-temp-bar">
                <span className="sidebar-temp-hint" title={t.history.temporaryHint}>
                  {t.history.temporaryHint}
                </span>
                {hasClearableTemp && onClearTemporaryChats && (
                  <button
                    type="button"
                    className="sidebar-temp-clear-btn"
                    title={t.history.clearTemporaryTitle}
                    aria-label={t.history.clearTemporaryTitle}
                    onClick={onClearTemporaryChats}
                  >
                    <Trash2 size={10} aria-hidden="true" />
                    <span>{t.history.clearTemporary}</span>
                  </button>
                )}
              </div>
            )}

            <div className="sidebar-search-wrap">
              <Search
                size={13}
                className="sidebar-search-icon"
                aria-hidden="true"
              />
              <input
                ref={searchInputRef}
                type="search"
                className="sidebar-search"
                placeholder={t.history.searchPlaceholder}
                value={query}
                onChange={(e) => onQueryChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && query) {
                    e.preventDefault();
                    e.stopPropagation();
                    onQueryChange("");
                  }
                }}
                aria-label={t.history.searchAriaLabel}
              />
              {query ? (
                <button
                  type="button"
                  className="sidebar-search-clear"
                  aria-label={t.common.close}
                  onClick={() => {
                    onQueryChange("");
                    searchInputRef.current?.focus();
                  }}
                >
                  <X size={12} aria-hidden="true" />
                </button>
              ) : (
                <kbd className="kbd-hint sidebar-search-kbd" aria-hidden="true">
                  Ctrl+K
                </kbd>
              )}
            </div>

            {(availableFilterHarnesses.length > 1 || Boolean(cwd)) && (
              <div className="sidebar-filter-bar">
                {availableFilterHarnesses.length > 1 && (
                  <>
                    <button
                      type="button"
                      className={`sidebar-filter-chip${harnessFilter === "all" ? " is-active" : ""}`}
                      onClick={() => setHarnessFilter("all")}
                    >
                      {t.history.filterAllHarnesses}
                    </button>
                    {availableFilterHarnesses.map((hid) => (
                      <button
                        key={hid}
                        type="button"
                        className={`sidebar-filter-chip${harnessFilter === hid ? " is-active" : ""}`}
                        onClick={() =>
                          setHarnessFilter((prev) => (prev === hid ? "all" : hid))
                        }
                      >
                        {hid}
                      </button>
                    ))}
                  </>
                )}
                {cwd && (
                  <button
                    type="button"
                    className={`sidebar-filter-chip${onlyCurrentCwd ? " is-active" : ""}`}
                    onClick={() => setOnlyCurrentCwd((prev) => !prev)}
                  >
                    <FolderOpen size={10} aria-hidden="true" />
                    <span>{t.history.filterCurrentCwd}</span>
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="sidebar-history-list">
            {contentSuspended && savedItems.length > 0 && (
              <div
                className="sidebar-history-placeholder"
                role="status"
                aria-label={t.app.loadingChatAriaLabel}
              >
                <span className="roomie-panel-spinner" aria-hidden="true" />
              </div>
            )}
            {hasHydrated && (
              <div
                className={`sidebar-history-rows${
                  contentSuspended && savedItems.length > 0
                    ? " is-deferred-hidden"
                    : " is-deferred-revealed"
                }`}
              >
            {groups.map((group) => {
              const groupItems = pagedFiltered.filter(
                (item) => classifyHistoryGroup(item) === group,
              );
              if (groupItems.length === 0) return null;
              return (
                <div key={group} className="history-group">
                  <span className="history-group-label">{groupLabel(group)}</span>
                  {groupItems.map((item) => {
                    const isEditing = editingId === item.id;
                    return (
                      <div
                        key={item.id}
                        className={`history-item-row${item.id === activeId ? " is-active" : ""}${item.temporary ? " is-temporary" : ""}${isEditing ? " is-editing" : ""}`}
                      >
                        {isEditing ? (
                          <form
                            className="history-rename-form"
                            onSubmit={(e) => {
                              e.preventDefault();
                              commitRename(item);
                            }}
                          >
                            <input
                              ref={renameInputRef}
                              type="text"
                              className="history-rename-input"
                              value={draftTitle}
                              onChange={(e) => setDraftTitle(e.target.value)}
                              onBlur={() => commitRename(item)}
                              onKeyDown={(e) => {
                                if (e.key === "Escape") {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  cancelRename();
                                }
                              }}
                              aria-label={t.history.newTitleAriaLabel}
                              placeholder={t.history.titlePlaceholder}
                            />
                            <div className="history-item-actions is-visible">
                              <button
                                type="submit"
                                className="history-action-btn is-confirm"
                                aria-label={t.history.saveTitleAriaLabel}
                                title={t.history.saveTitleHint}
                                onMouseDown={(e) => e.preventDefault()}
                              >
                                <Check size={12} aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                className="history-action-btn"
                                aria-label={t.history.cancelEditAriaLabel}
                                title={t.history.cancelEditHint}
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={cancelRename}
                              >
                                <X size={12} aria-hidden="true" />
                              </button>
                            </div>
                          </form>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="history-item-main"
                              onClick={() => onSelect(item.id)}
                            >
                              <span className="history-item-title-row">
                                {item.temporary && (
                                  <MessageSquareDashed
                                    size={12}
                                    className="history-temp-icon"
                                    aria-hidden="true"
                                  />
                                )}
                                {item.disconnected ? (
                                  <span
                                    className="history-unread-dot"
                                    style={{ background: "var(--accent-amber, #f59e0b)" }}
                                    title={t.app.disconnectedBannerTitle}
                                    aria-label={t.app.disconnectedBannerTitle}
                                  />
                                ) : (
                                  item.unread &&
                                  item.id !== activeId && (
                                    <span
                                      className="history-unread-dot"
                                      aria-hidden="true"
                                    />
                                  )
                                )}
                                <span className="history-item-title">{item.title}</span>
                              </span>
                              <span className="history-item-meta">{item.meta}</span>
                              {normalized && searchHits?.[item.id]?.snippet && (
                                <span className="history-item-snippet">
                                  {searchHits[item.id].snippet}
                                </span>
                              )}
                            </button>
                            <div className="history-item-actions">
                              {item.temporary && onSaveTemporaryChat && (
                                <button
                                  type="button"
                                  className="history-action-btn is-confirm"
                                  aria-label={formatMessage(
                                    t.history.saveTempChatAriaLabel,
                                    { title: item.title },
                                  )}
                                  title={t.app.temporarySaveTitle}
                                  onClick={() => onSaveTemporaryChat(item.id)}
                                >
                                  <BookmarkPlus size={12} aria-hidden="true" />
                                </button>
                              )}
                              {!item.temporary && onTogglePinChat && (
                                <button
                                  type="button"
                                  className={`history-action-btn${item.pinned ? " is-pinned" : ""}`}
                                  aria-label={formatMessage(
                                    item.pinned
                                      ? t.history.unpinChatAriaLabel
                                      : t.history.pinChatAriaLabel,
                                    { title: item.title },
                                  )}
                                  title={
                                    item.pinned
                                      ? t.history.groupPinned
                                      : formatMessage(t.history.pinChatAriaLabel, {
                                          title: item.title,
                                        })
                                  }
                                  onClick={() => onTogglePinChat(item.id)}
                                >
                                  <Pin size={12} aria-hidden="true" />
                                </button>
                              )}
                              {onForkChat &&
                                canForkHarness?.(item.harnessId) &&
                                Boolean(item.acpSessionIds?.[item.harnessId]) && (
                                  <button
                                    type="button"
                                    className="history-action-btn"
                                    aria-label={formatMessage(
                                      t.history.forkChatAriaLabel,
                                      { title: item.title },
                                    )}
                                    title={t.app.forkSessionLabel}
                                    onClick={() => onForkChat(item.id)}
                                  >
                                    <GitFork size={12} aria-hidden="true" />
                                  </button>
                                )}
                              {onExportChat && (
                                <button
                                  type="button"
                                  className="history-action-btn"
                                  aria-label={formatMessage(
                                    t.history.exportChatAriaLabel,
                                    { title: item.title },
                                  )}
                                  title={t.app.exportMarkdownLabel}
                                  onClick={() => onExportChat(item.id)}
                                >
                                  <Download size={12} aria-hidden="true" />
                                </button>
                              )}
                              {onRename && (
                                <button
                                  type="button"
                                  className="history-action-btn"
                                  aria-label={formatMessage(t.history.renameAriaLabel, {
                                    title: item.title,
                                  })}
                                  title={t.common.rename}
                                  onClick={() => startRename(item)}
                                >
                                  <Pencil size={12} aria-hidden="true" />
                                </button>
                              )}
                              {onDelete && item.messages.length > 0 && (
                                <button
                                  type="button"
                                  className="history-action-btn is-danger"
                                  aria-label={formatMessage(t.history.deleteAriaLabel, {
                                    title: item.title,
                                  })}
                                  title={t.common.delete}
                                  onClick={() => onDelete(item.id)}
                                >
                                  <Trash2 size={12} aria-hidden="true" />
                                </button>
                              )}
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}
            {remainingCount > 0 && (
              <button
                type="button"
                className="history-load-more-btn"
                onClick={() => setVisibleLimit((prev) => prev + HISTORY_PAGE_SIZE)}
              >
                {formatMessage(t.history.showMoreChats, { count: remainingCount })}
              </button>
            )}
            {filtered.length === 0 && (
              <div className="sidebar-history-empty">
                {historyView === "temporary" ? (
                  <>
                    <MessageSquareDashed size={16} aria-hidden="true" />
                    <span>{t.history.emptyTemporary}</span>
                  </>
                ) : (
                  <>
                    <History size={16} aria-hidden="true" />
                    <span>{t.history.empty}</span>
                  </>
                )}
              </div>
            )}
              </div>
            )}
          </div>
        </div>
        {!isCompact && isOpen && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label={t.app.resizeSidebarAriaLabel}
            aria-valuemin={SIDEBAR_MIN_WIDTH}
            aria-valuemax={SIDEBAR_MAX_WIDTH}
            aria-valuenow={Math.round(width)}
            tabIndex={0}
            title={t.app.resizeSidebarTitle}
            className={`sidebar-resize-handle${isResizing ? " is-resizing" : ""}`}
            onPointerDown={handleResizePointerDown}
            onPointerMove={handleResizePointerMove}
            onPointerUp={handleResizePointerEnd}
            onPointerCancel={handleResizePointerEnd}
            onDoubleClick={onResetWidth}
            onKeyDown={handleResizeKeyDown}
          />
        )}
      </aside>
    </>
  );
});
