import { useEffect, useRef, type RefObject } from "react";

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "textarea:not([disabled])",
  'input:not([disabled]):not([type="hidden"])',
  "select:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const candidates = Array.from(
    container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
  );
  return candidates.filter((el) => {
    if (el.getAttribute("aria-hidden") === "true") return false;
    if (el.closest('[aria-hidden="true"]')) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return false;
    return el.getClientRects().length > 0;
  });
}

const modalStack: symbol[] = [];

export interface UseModalFocusTrapOptions {
  active?: boolean;
  onEscape?: () => void;
}

/**
 * Traps Tab / Shift+Tab focus inside a modal dialog, handles Escape via a ref
 * (so callback updates never steal focus back), and restores focus to the
 * previously focused element when the dialog closes.
 */
export function useModalFocusTrap(
  containerRef: RefObject<HTMLElement | null>,
  options: UseModalFocusTrapOptions = {},
): void {
  const { active = true, onEscape } = options;
  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;

  useEffect(() => {
    if (!active) return;

    const token = Symbol("modal");
    modalStack.push(token);

    const previousActive =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const container = containerRef.current;
    if (container && !container.contains(document.activeElement)) {
      const autofocus = container.querySelector<HTMLElement>("[data-autofocus]");
      const initialTarget =
        autofocus ?? getFocusableElements(container)[0] ?? container;
      initialTarget.focus({ preventScroll: true });
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (modalStack[modalStack.length - 1] !== token) return;

      if (e.key === "Escape") {
        if (
          document.querySelector(
            'ul[role="listbox"].custom-select-menu[data-roomie-select-open="true"]',
          )
        ) {
          return;
        }
        if (onEscapeRef.current) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          onEscapeRef.current();
        }
        return;
      }

      if (e.key !== "Tab") return;

      const currentContainer = containerRef.current;
      if (!currentContainer) return;

      const focusable = getFocusableElements(currentContainer);
      if (focusable.length === 0) {
        e.preventDefault();
        e.stopImmediatePropagation();
        currentContainer.focus({ preventScroll: true });
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const activeEl = document.activeElement as HTMLElement | null;

      if (e.shiftKey) {
        if (!activeEl || activeEl === first || !currentContainer.contains(activeEl)) {
          e.preventDefault();
          e.stopImmediatePropagation();
          last.focus();
        }
      } else if (!activeEl || activeEl === last || !currentContainer.contains(activeEl)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        first.focus();
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
      const idx = modalStack.lastIndexOf(token);
      if (idx !== -1) {
        modalStack.splice(idx, 1);
      }
      if (previousActive && previousActive.isConnected) {
        previousActive.focus({ preventScroll: true });
      }
    };
  }, [active, containerRef]);
}
