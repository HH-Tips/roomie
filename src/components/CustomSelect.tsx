import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";
import { useI18n } from "@/lib/i18n";

export interface SelectOption {
  value: string;
  label: string;
}

interface CustomSelectProps {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  className?: string;
  menuClassName?: string;
  ariaLabel?: string;
  placeholder?: string;
  disabled?: boolean;
}

export function CustomSelect({
  value,
  options,
  onChange,
  className,
  menuClassName,
  ariaLabel,
  placeholder,
  disabled = false,
}: CustomSelectProps) {
  const { t } = useI18n();
  const resolvedPlaceholder = placeholder ?? t.common.selectPlaceholder;
  const listboxId = useId();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLUListElement | null>(null);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const [menuStyle, setMenuStyle] = useState<CSSProperties>({});

  const selectedIndex = options.findIndex((o) => o.value === value);
  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : undefined;

  useEffect(() => {
    if (disabled || options.length === 0) {
      setOpen(false);
      setActiveIndex(-1);
      return;
    }
    setActiveIndex((prev) =>
      prev >= options.length ? options.length - 1 : prev,
    );
  }, [disabled, options.length]);

  const updatePosition = () => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const margin = 8;
    const gap = 4;
    const maxAllowedWidth = Math.max(120, window.innerWidth - margin * 2);
    const width = Math.min(maxAllowedWidth, Math.max(rect.width, 168));
    const left = Math.max(
      margin,
      Math.min(rect.left, window.innerWidth - width - margin),
    );
    const spaceBelow = window.innerHeight - rect.bottom - margin - gap;
    const spaceAbove = rect.top - margin - gap;
    const openUpward = spaceBelow < 160 && spaceAbove > spaceBelow;

    if (openUpward) {
      setMenuStyle({
        position: "fixed",
        left: `${Math.round(left)}px`,
        bottom: `${Math.round(window.innerHeight - rect.top + gap)}px`,
        width: `${Math.round(width)}px`,
        maxHeight: `${Math.min(280, Math.max(96, Math.floor(spaceAbove)))}px`,
      });
    } else {
      setMenuStyle({
        position: "fixed",
        left: `${Math.round(left)}px`,
        top: `${Math.round(rect.bottom + gap)}px`,
        width: `${Math.round(width)}px`,
        maxHeight: `${Math.min(280, Math.max(96, Math.floor(spaceBelow)))}px`,
      });
    }
  };

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, options.length]);

  useEffect(() => {
    if (!open) return;
    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (
        triggerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    const handleScroll = (e: Event) => {
      if (
        menuRef.current &&
        e.target instanceof Node &&
        menuRef.current.contains(e.target)
      ) {
        return;
      }
      const trigger = triggerRef.current;
      if (!trigger) {
        setOpen(false);
        return;
      }
      const rect = trigger.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > window.innerHeight) {
        setOpen(false);
        return;
      }
      // Riposiziona il menu invece di chiuderlo: evita la chiusura immediata su WebKitGTK
      // quando il click o il focus generano uno scroll minimo nel contenitore padre.
      updatePosition();
    };

    const handleResize = () => {
      updatePosition();
    };

    document.addEventListener("mousedown", handleMouseDown, true);
    document.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("scroll", handleScroll, true);
    window.addEventListener("resize", handleResize);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown, true);
      document.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("scroll", handleScroll, true);
      window.removeEventListener("resize", handleResize);
    };
  }, [open]);

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    const menu = menuRef.current;
    const el = menu?.querySelector<HTMLElement>(
      `[data-option-index="${activeIndex}"]`,
    );
    if (!menu || !el) return;
    // Scorre solo la lista interna senza mai muovere i contenitori padre.
    const elTop = el.offsetTop;
    const elBottom = elTop + el.offsetHeight;
    if (elTop < menu.scrollTop) {
      menu.scrollTop = elTop;
    } else if (elBottom > menu.scrollTop + menu.clientHeight) {
      menu.scrollTop = elBottom - menu.clientHeight;
    }
  }, [open, activeIndex]);

  const toggleOpen = () => {
    if (disabled || options.length === 0) return;
    setOpen((prev) => {
      const next = !prev;
      if (next) {
        setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0);
      }
      return next;
    });
  };

  const selectOption = (nextValue: string) => {
    onChange(nextValue);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleTriggerKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (disabled || options.length === 0) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0);
        return;
      }
      const delta = e.key === "ArrowDown" ? 1 : -1;
      setActiveIndex((prev) => {
        const start = prev >= 0 ? prev : 0;
        return (start + delta + options.length) % options.length;
      });
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (open && activeIndex >= 0 && options[activeIndex]) {
        selectOption(options[activeIndex].value);
      } else {
        toggleOpen();
      }
    } else if (e.key === "Tab" && open) {
      setOpen(false);
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        disabled={disabled || options.length === 0}
        className={`custom-select-trigger${open ? " is-open" : ""}${className ? ` ${className}` : ""}`}
        onClick={toggleOpen}
        onKeyDown={handleTriggerKeyDown}
      >
        <span className="custom-select-value" title={selectedOption?.label ?? resolvedPlaceholder}>
          {selectedOption?.label ?? resolvedPlaceholder}
        </span>
        <ChevronDown
          size={13}
          aria-hidden="true"
          className={`custom-select-chevron${open ? " is-open" : ""}`}
        />
      </button>

      {open &&
        createPortal(
          <ul
            ref={menuRef}
            id={listboxId}
            role="listbox"
            data-roomie-select-open="true"
            aria-label={ariaLabel}
            className={`custom-select-menu${menuClassName ? ` ${menuClassName}` : ""}`}
            style={menuStyle}
          >
            {options.map((opt, idx) => {
              const selected = opt.value === value;
              const active = idx === activeIndex;
              return (
                <li
                  key={opt.value}
                  role="option"
                  aria-selected={selected}
                  data-option-index={idx}
                  className={`custom-select-option${selected ? " is-selected" : ""}${active ? " is-active" : ""}`}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onMouseDown={(e) => {
                    if (e.button !== 0) return;
                    e.preventDefault();
                    selectOption(opt.value);
                  }}
                >
                  <span className="custom-select-option-label" title={opt.label}>
                    {opt.label}
                  </span>
                  {selected && (
                    <Check size={12} aria-hidden="true" className="custom-select-check" />
                  )}
                </li>
              );
            })}
          </ul>,
          document.body,
        )}
    </>
  );
}
