import { useEffect, useMemo, useRef, useState } from "react";
import { Command, Search, X } from "lucide-react";
import { useModalFocusTrap } from "@/hooks/useModalFocusTrap";
import { useI18n } from "@/lib/i18n";

export interface PaletteItem {
  id: string;
  group: string;
  title: string;
  subtitle?: string;
  shortcut?: string;
  keywords?: string;
  onSelect: () => void;
}

interface CommandPaletteModalProps {
  items: PaletteItem[];
  onClose: () => void;
}

export function CommandPaletteModal({
  items,
  onClose,
}: CommandPaletteModalProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useModalFocusTrap(dialogRef, { onEscape: onClose });

  useEffect(() => {
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 10);
    return () => window.clearTimeout(timer);
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => {
      const hay = `${item.group} ${item.title} ${item.subtitle ?? ""} ${item.keywords ?? ""}`.toLowerCase();
      return hay.includes(q);
    });
  }, [items, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    const activeEl = listRef.current?.querySelector<HTMLElement>(
      ".palette-item.is-active",
    );
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, filtered.length]);

  const grouped = useMemo(() => {
    const map = new Map<string, Array<{ item: PaletteItem; flatIndex: number }>>();
    filtered.forEach((item, idx) => {
      const bucket = map.get(item.group) ?? [];
      bucket.push({ item, flatIndex: idx });
      map.set(item.group, bucket);
    });
    return Array.from(map.entries());
  }, [filtered]);

  const runSelected = (index: number) => {
    const target = filtered[index];
    if (!target) return;
    onClose();
    target.onSelect();
  };

  return (
    <div
      className="modal-backdrop"
      data-roomie-modal-open="true"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={t.palette.ariaLabel}
        className="modal-card command-palette-card"
      >
        <div className="palette-search-row">
          <Search size={15} className="palette-search-icon" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            className="palette-search-input"
            placeholder={t.palette.placeholder}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                if (filtered.length > 0) {
                  setActiveIndex((prev) => (prev + 1) % filtered.length);
                }
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                if (filtered.length > 0) {
                  setActiveIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
                }
              } else if (e.key === "Enter") {
                e.preventDefault();
                runSelected(activeIndex);
              }
            }}
          />
          <button
            type="button"
            className="modal-close-btn"
            aria-label={t.common.close}
            onClick={onClose}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>

        <div ref={listRef} className="palette-list" role="listbox">
          {grouped.length === 0 ? (
            <div className="palette-empty">
              <Command size={16} aria-hidden="true" />
              <span>{t.palette.empty}</span>
            </div>
          ) : (
            grouped.map(([groupName, entries]) => (
              <div key={groupName} className="palette-group">
                <div className="palette-group-label">{groupName}</div>
                {entries.map(({ item, flatIndex }) => (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={flatIndex === activeIndex}
                    className={`palette-item${flatIndex === activeIndex ? " is-active" : ""}`}
                    onMouseEnter={() => setActiveIndex(flatIndex)}
                    onClick={() => runSelected(flatIndex)}
                  >
                    <span className="palette-item-main">
                      <span className="palette-item-title">{item.title}</span>
                      {item.subtitle && (
                        <span className="palette-item-subtitle">{item.subtitle}</span>
                      )}
                    </span>
                    {item.shortcut && (
                      <kbd className="kbd-hint">{item.shortcut}</kbd>
                    )}
                  </button>
                ))}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
