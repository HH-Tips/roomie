import { useEffect, useMemo, useRef, useState } from "react";
import { Check, History, Pencil, Search, Trash2, X } from "lucide-react";
import { formatMessage, useI18n } from "@/lib/i18n";
import type { HistoryItem, HistorySearchHit } from "@/types";

const HISTORY_PAGE_SIZE = 40;

interface HistoryDrawerProps {
  isOpen: boolean;
  items: HistoryItem[];
  activeId: string;
  query: string;
  searchHits?: Record<string, HistorySearchHit>;
  onQueryChange: (q: string) => void;
  onSelect: (id: string) => void;
  onRename?: (id: string, nextTitle: string) => void;
  onDelete?: (id: string) => void;
  onClose: () => void;
}

export function HistoryDrawer({
  isOpen,
  items,
  activeId,
  query,
  searchHits,
  onQueryChange,
  onSelect,
  onRename,
  onDelete,
  onClose,
}: HistoryDrawerProps) {
  const { t } = useI18n();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [visibleLimit, setVisibleLimit] = useState(HISTORY_PAGE_SIZE);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const skipBlurCommitRef = useRef(false);

  useEffect(() => {
    if (!isOpen) {
      setEditingId(null);
      setDraftTitle("");
      return undefined;
    }
    setVisibleLimit(HISTORY_PAGE_SIZE);
    const focusTimer = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 40);
    return () => window.clearTimeout(focusTimer);
  }, [isOpen]);

  useEffect(() => {
    setVisibleLimit(HISTORY_PAGE_SIZE);
  }, [query]);

  useEffect(() => {
    if (editingId && inputRef.current) {
      skipBlurCommitRef.current = false;
      inputRef.current.focus();
      inputRef.current.select();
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

  return (
    <>
      {isOpen && (
        <div
          className="history-scrim"
          aria-hidden="true"
          onClick={onClose}
        />
      )}
      <aside
        id="history-overlay-drawer"
        className={`history-drawer${isOpen ? " is-open" : ""}`}
        aria-labelledby="drawer-history-title"
        aria-hidden={!isOpen}
        inert={!isOpen ? true : undefined}
      >
        <header className="history-header">
          <h2 id="drawer-history-title" className="history-title">
            <History size={16} aria-hidden="true" style={{ color: "var(--dot-blue)" }} />
            <span>{t.history.title}</span>
          </h2>
          <button
            type="button"
            className="ctrl-btn icon-only"
            style={{ width: 28, height: 28, borderColor: "transparent", background: "transparent" }}
            aria-label={t.history.closeAriaLabel}
            onClick={onClose}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </header>

        <div className="history-search-wrap">
          <Search
            size={14}
            className="history-search-icon"
            aria-hidden="true"
          />
          <input
            ref={searchInputRef}
            type="search"
            className="history-search"
            placeholder={t.history.searchPlaceholder}
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            aria-label={t.history.searchAriaLabel}
          />
        </div>

        <div className="history-list">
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
                            ref={inputRef}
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
                          <div className="history-item-actions">
                            <button
                              type="submit"
                              className="history-action-btn is-confirm"
                              aria-label={t.history.saveTitleAriaLabel}
                              title={t.history.saveTitleHint}
                              onMouseDown={(e) => e.preventDefault()}
                            >
                              <Check size={13} aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              className="history-action-btn"
                              aria-label={t.history.cancelEditAriaLabel}
                              title={t.history.cancelEditHint}
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={cancelRename}
                            >
                              <X size={13} aria-hidden="true" />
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
                                <span className="history-unread-dot" aria-hidden="true" />
                              )}
                              <span className="history-item-title">{item.title}</span>
                            </span>
                            <span className="mono-muted">{item.meta}</span>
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
                                className="history-action-btn"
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
            <div style={{ padding: 12, textAlign: "center" }} className="mono-muted">
              {t.history.empty}
            </div>
          )}
        </div>
      </aside>
    </>
  );
}
