import { useEffect, useLayoutEffect, useRef, useState } from "react";

interface TooltipState {
  text: string;
  anchorRect: DOMRect;
}

const SHOW_DELAY_MS = 400;
const EDGE_MARGIN_PX = 8;
const ANCHOR_GAP_PX = 6;
const TOOLTIP_ATTR = "data-roomie-tooltip";

function extractTooltipTarget(node: EventTarget | null): { el: HTMLElement; text: string } | null {
  if (!(node instanceof Element)) return null;

  let current: Element | null = node;
  while (current) {
    if (current instanceof HTMLElement) {
      // Non mostrare tooltip in-page sull'handle collassato (maschera di input 224x14 px)
      if (current.closest(".hover-zone")) {
        const nativeTitle = current.getAttribute("title");
        if (nativeTitle) {
          current.setAttribute(TOOLTIP_ATTR, nativeTitle);
          current.removeAttribute("title");
        }
        return null;
      }

      const nativeTitle = current.getAttribute("title");
      if (nativeTitle !== null) {
        current.removeAttribute("title");
        const trimmed = nativeTitle.trim();
        if (trimmed) {
          current.setAttribute(TOOLTIP_ATTR, trimmed);
          return { el: current, text: trimmed };
        }
        current.removeAttribute(TOOLTIP_ATTR);
      }

      const savedTitle = current.getAttribute(TOOLTIP_ATTR);
      if (savedTitle) {
        return { el: current, text: savedTitle };
      }
    }
    current = current.parentElement;
  }

  return null;
}

/**
 * Sostituisce i tooltip nativi HTML (`title="..."`) con un tooltip renderizzato
 * in-page. Su Linux Wayland + gtk-layer-shell/WebKitGTK i tooltip nativi GTK
 * vengono posizionati in alto al centro invece che sul controllo hovered.
 */
export function TooltipOverlay() {
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<number | null>(null);
  const activeElRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const clearTimer = () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    const restoreTitle = (el: HTMLElement | null) => {
      if (!el) return;
      const saved = el.getAttribute(TOOLTIP_ATTR);
      if (saved !== null) {
        if (!el.hasAttribute("title")) {
          el.setAttribute("title", saved);
        }
        el.removeAttribute(TOOLTIP_ATTR);
      }
    };

    const hide = () => {
      clearTimer();
      restoreTitle(activeElRef.current);
      activeElRef.current = null;
      setTooltip(null);
      setCoords(null);
    };

    const scheduleShow = (el: HTMLElement, text: string) => {
      if (activeElRef.current === el) return;
      clearTimer();
      restoreTitle(activeElRef.current);
      activeElRef.current = el;
      setTooltip(null);
      setCoords(null);
      timerRef.current = window.setTimeout(() => {
        if (!el.isConnected) {
          hide();
          return;
        }
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) {
          hide();
          return;
        }
        setTooltip({ text, anchorRect: rect });
      }, SHOW_DELAY_MS);
    };

    const handlePointerOver = (e: PointerEvent) => {
      const target = extractTooltipTarget(e.target);
      if (!target) {
        hide();
        return;
      }
      scheduleShow(target.el, target.text);
    };

    const handlePointerOut = (e: PointerEvent) => {
      if (!activeElRef.current) return;
      const related = e.relatedTarget;
      if (related instanceof Node && activeElRef.current.contains(related)) return;
      hide();
    };

    const handleFocusIn = (e: FocusEvent) => {
      const target = extractTooltipTarget(e.target);
      if (!target) return;
      // Mostra solo per focus da tastiera (:focus-visible)
      try {
        if (!target.el.matches(":focus-visible")) return;
      } catch {
        return;
      }
      scheduleShow(target.el, target.text);
    };

    const handleFocusOut = () => hide();
    const handlePointerDown = () => hide();
    const handleScroll = (e: Event) => {
      if (!activeElRef.current) return;
      if (
        e.target === document ||
        e.target === window ||
        (e.target instanceof Element && e.target.contains(activeElRef.current))
      ) {
        hide();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") hide();
    };
    const handleWindowBlur = () => hide();

    // Rimuove eventuali title già presenti nell'handle collassato fin da subito
    document.querySelectorAll(".hover-zone [title], .hover-zone[title]").forEach((el) => {
      const t = el.getAttribute("title");
      if (t) {
        el.setAttribute(TOOLTIP_ATTR, t);
        el.removeAttribute("title");
      }
    });

    document.addEventListener("pointerover", handlePointerOver, true);
    document.addEventListener("pointerout", handlePointerOut, true);
    document.addEventListener("focusin", handleFocusIn, true);
    document.addEventListener("focusout", handleFocusOut, true);
    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("scroll", handleScroll, true);
    document.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("blur", handleWindowBlur);

    return () => {
      clearTimer();
      document.removeEventListener("pointerover", handlePointerOver, true);
      document.removeEventListener("pointerout", handlePointerOut, true);
      document.removeEventListener("focusin", handleFocusIn, true);
      document.removeEventListener("focusout", handleFocusOut, true);
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("scroll", handleScroll, true);
      document.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("blur", handleWindowBlur);
    };
  }, []);

  useLayoutEffect(() => {
    if (!tooltip || !tooltipRef.current) return;

    const tipRect = tooltipRef.current.getBoundingClientRect();
    const { anchorRect } = tooltip;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    // Preferisci sotto l'elemento; se non c'è spazio, posiziona sopra.
    let top = anchorRect.bottom + ANCHOR_GAP_PX;
    if (top + tipRect.height + EDGE_MARGIN_PX > vh) {
      const aboveTop = anchorRect.top - tipRect.height - ANCHOR_GAP_PX;
      top = aboveTop >= EDGE_MARGIN_PX ? aboveTop : Math.max(EDGE_MARGIN_PX, vh - tipRect.height - EDGE_MARGIN_PX);
    }

    let left = anchorRect.left + anchorRect.width / 2 - tipRect.width / 2;
    if (left + tipRect.width + EDGE_MARGIN_PX > vw) {
      left = vw - tipRect.width - EDGE_MARGIN_PX;
    }
    if (left < EDGE_MARGIN_PX) {
      left = EDGE_MARGIN_PX;
    }

    setCoords({ top: Math.round(top), left: Math.round(left) });
  }, [tooltip]);

  if (!tooltip) return null;

  return (
    <div
      ref={tooltipRef}
      role="tooltip"
      className="roomie-tooltip"
      style={{
        top: coords ? `${coords.top}px` : "-9999px",
        left: coords ? `${coords.left}px` : "-9999px",
        opacity: coords ? 1 : 0,
      }}
    >
      {tooltip.text}
    </div>
  );
}
