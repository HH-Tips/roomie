import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import {
  Check,
  Copy,
  FolderOpen,
  FolderSearch,
  History,
  Pencil,
  Search,
  SquarePen,
  Trash2,
  X,
} from "lucide-react";
import {
  BitMascot,
  BitToolboxBadge,
  type BitMascotEmotion,
  type BitMascotState,
} from "@/components/BitMascot";
import { formatMessage, useI18n } from "@/lib/i18n";
import type {
  HarnessDescriptor,
  HistoryItem,
  HistorySearchHit,
  MascotDefinition,
} from "@/types";

const HISTORY_PAGE_SIZE = 40;
export const SIDEBAR_DEFAULT_WIDTH = 252;
export const SIDEBAR_MIN_WIDTH = 200;
export const SIDEBAR_MAX_WIDTH = 440;

interface WorkspaceSidebarProps {
  isOpen: boolean;
  isCompact: boolean;
  width: number;
  drawerIsOpen: boolean;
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
  onCopyCwd: () => void;
  onChangeCwd: () => void;
  onSelectHarness: (harnessId: string) => void;
  onNewChat: () => void;
  items: HistoryItem[];
  activeId: string;
  query: string;
  searchHits?: Record<string, HistorySearchHit>;
  searchFocusTick: number;
  onQueryChange: (q: string) => void;
  onSelect: (id: string) => void;
  onRename?: (id: string, nextTitle: string) => void;
  onDelete?: (id: string) => void;
  onResizeWidth: (nextWidth: number) => void;
  onResetWidth: () => void;
  onResizingChange?: (resizing: boolean) => void;
  onClose: () => void;
}

export function WorkspaceSidebar({
  isOpen,
  isCompact,
  width,
  drawerIsOpen,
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
  onCopyCwd,
  onChangeCwd,
  onSelectHarness,
  onNewChat,
  items,
  activeId,
  query,
  searchHits,
  searchFocusTick,
  onQueryChange,
  onSelect,
  onRename,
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
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const skipBlurCommitRef = useRef(false);
  const resizeStartRef = useRef<{ startX: number; startWidth: number } | null>(null);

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

  const savedItems = useMemo(
    () => items.filter((item) => item.messages.length > 0),
    [items],
  );
  const normalized = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    if (!normalized) return savedItems;
    return savedItems.filter((item) => {
      if (
        item.title.toLowerCase().includes(normalized) ||
        item.harnessId.toLowerCase().includes(normalized) ||
        item.modelId.toLowerCase().includes(normalized)
      ) {
        return true;
      }
      if (searchHits !== undefined) {
        return Boolean(searchHits[item.id]);
      }
      return item.messages.some((msg) =>
        msg.content.toLowerCase().includes(normalized),
      );
    });
  }, [normalized, savedItems, searchHits]);

  const pagedFiltered = useMemo(
    () => filtered.slice(0, visibleLimit),
    [filtered, visibleLimit],
  );
  const remainingCount = Math.max(0, filtered.length - pagedFiltered.length);

  const groups: Array<"Oggi" | "Ieri"> = ["Oggi", "Ieri"];
  const groupLabel = (group: "Oggi" | "Ieri") =>
    group === "Oggi" ? t.history.groupToday : t.history.groupYesterday;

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
              <div className={`cwd-pill${cwdCopied ? " is-copied" : ""}`}>
                <button
                  type="button"
                  className="cwd-pill-copy-btn"
                  title={t.app.copyCwdTitle}
                  aria-label={t.app.copyCwdTitle}
                  onClick={onCopyCwd}
                >
                  <FolderOpen size={12} className="cwd-pill-icon" aria-hidden="true" />
                  <span className="cwd-pill-path">{cwd}</span>
                  <span className="cwd-pill-copy" aria-hidden="true">
                    {cwdCopied ? <Check size={11} /> : <Copy size={11} />}
                  </span>
                </button>
                <button
                  type="button"
                  className="cwd-pill-change-btn"
                  title={t.app.changeCwdTitle}
                  aria-label={t.app.changeCwdTitle}
                  disabled={cwdChangeDisabled}
                  onClick={onChangeCwd}
                >
                  <FolderSearch size={12} aria-hidden="true" />
                </button>
              </div>
            )}
          </div>

          <div className="sidebar-actions">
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
          </div>

          <div className="sidebar-history-list">
            {groups.map((group) => {
              const groupItems = pagedFiltered.filter((item) => item.group === group);
              if (groupItems.length === 0) return null;
              return (
                <div key={group} className="history-group">
                  <span className="history-group-label">{groupLabel(group)}</span>
                  {groupItems.map((item) => {
                    const isEditing = editingId === item.id;
                    return (
                      <div
                        key={item.id}
                        className={`history-item-row${item.id === activeId ? " is-active" : ""}${isEditing ? " is-editing" : ""}`}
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
                                {item.unread && item.id !== activeId && (
                                  <span
                                    className="history-unread-dot"
                                    aria-hidden="true"
                                  />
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
                <History size={16} aria-hidden="true" />
                <span>{t.history.empty}</span>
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
}
