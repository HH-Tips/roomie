import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

export type ContextMenuEntry =
  | {
      kind: "item";
      id: string;
      label: string;
      icon?: ReactNode;
      shortcut?: string;
      disabled?: boolean;
      onSelect: () => void;
    }
  | { kind: "separator"; id: string };

interface ContextMenuProps {
  x: number;
  y: number;
  items: ContextMenuEntry[];
  onClose: () => void;
}

export function ContextMenu({ x, y, items, onClose }: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [style, setStyle] = useState<CSSProperties>({
    left: `${Math.round(x)}px`,
    top: `${Math.round(y)}px`,
    visibility: "hidden",
  });

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const margin = 8;
    const left = Math.max(
      margin,
      Math.min(x, window.innerWidth - rect.width - margin),
    );
    const top = Math.max(
      margin,
      Math.min(y, window.innerHeight - rect.height - margin),
    );
    setStyle({
      left: `${Math.round(left)}px`,
      top: `${Math.round(top)}px`,
      visibility: "visible",
    });
  }, [x, y, items]);

  useEffect(() => {
    const handleMouseDown = (e: MouseEvent) => {
      if (menuRef.current?.contains(e.target as Node | null)) {
        return;
      }
      onClose();
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    const handleBlur = () => onClose();
    const handleResize = () => onClose();

    document.addEventListener("mousedown", handleMouseDown, true);
    document.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("blur", handleBlur);
    window.addEventListener("resize", handleResize);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown, true);
      document.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("blur", handleBlur);
      window.removeEventListener("resize", handleResize);
    };
  }, [onClose]);

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      data-roomie-context-menu="true"
      className="roomie-context-menu"
      style={style}
      onContextMenu={(e) => e.preventDefault()}
    >
      {items.map((entry) => {
        if (entry.kind === "separator") {
          return <div key={entry.id} className="roomie-context-sep" role="separator" />;
        }
        return (
          <button
            key={entry.id}
            type="button"
            role="menuitem"
            disabled={entry.disabled}
            className="roomie-context-item"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              onClose();
              entry.onSelect();
            }}
          >
            <span className="roomie-context-item-left">
              {entry.icon && (
                <span className="roomie-context-item-icon" aria-hidden="true">
                  {entry.icon}
                </span>
              )}
              <span>{entry.label}</span>
            </span>
            {entry.shortcut && (
              <span className="roomie-context-shortcut">{entry.shortcut}</span>
            )}
          </button>
        );
      })}
    </div>,
    document.body,
  );
}
