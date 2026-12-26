import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { formatMessage, useI18n } from "@/lib/i18n";
import type {
  DrawerActivityStatus,
  HarnessDescriptor,
  MascotDefinition,
  PixelRect,
} from "@/types";
import type { BitMascotEmotion } from "@/lib/mascotEmotion";

const RoomieMascot3D = lazy(() =>
  import("./RoomieMascot3D").then((m) => ({ default: m.RoomieMascot3D })),
);

export type { BitMascotEmotion };

export type BitMascotState =
  | "idle"
  | "listening"
  | "thinking"
  | "tool_call"
  | "permission"
  | "full_auto"
  | "done"
  | "error";

export type BitMascotReaction = "none" | "happy" | "poke";

interface HarnessAccent {
  accent: string;
  accentDark: string;
}

const HARNESS_ACCENTS: Record<string, HarnessAccent> = {
  opencode: { accent: "#10b981", accentDark: "#059669" },
  agy: { accent: "#6366f1", accentDark: "#4f46e5" },
  codex: { accent: "#0ea5e9", accentDark: "#0284c7" },
  claude_code: { accent: "#e07a5f", accentDark: "#c85a3d" },
  claude: { accent: "#e07a5f", accentDark: "#c85a3d" },
};

const DEFAULT_ACCENT: HarnessAccent = {
  accent: "#10b981",
  accentDark: "#059669",
};

export function getBitHarnessAccent(harnessId: string): HarnessAccent {
  return HARNESS_ACCENTS[harnessId] ?? DEFAULT_ACCENT;
}

export function resolveBitMascotState(params: {
  isRunning: boolean;
  hasActiveToolCall?: boolean;
  isFullAuto: boolean;
  pendingApprovalsCount: number;
  drawerStatus: DrawerActivityStatus;
  harness?: Pick<HarnessDescriptor, "available" | "state">;
  isListening?: boolean;
  hasRecentError?: boolean;
}): BitMascotState {
  const {
    isRunning,
    hasActiveToolCall = false,
    isFullAuto,
    pendingApprovalsCount,
    drawerStatus,
    harness,
    isListening = false,
    hasRecentError = false,
  } = params;

  if (isListening) return "listening";
  if (pendingApprovalsCount > 0 || drawerStatus === "awaiting_approval") {
    return "permission";
  }
  if (hasRecentError || harness?.state === "error") return "error";
  if (isRunning && hasActiveToolCall) return "tool_call";
  if (isRunning) return "thinking";
  if (drawerStatus === "completed") return "done";
  if (drawerStatus === "running") return "thinking";
  if (harness?.state === "disconnected" || (harness && !harness.available)) {
    return "error";
  }
  if (isFullAuto) return "full_auto";
  return "idle";
}

function resolveMascotFill(fill: string, harness: HarnessAccent): string {
  if (fill === "$accent") return harness.accent;
  if (fill === "$accentDark") return harness.accentDark;
  if (/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(fill)) {
    return fill;
  }
  return harness.accent;
}

function renderPixelRects(
  rects: PixelRect[],
  harness: HarnessAccent,
  keyPrefix: string,
) {
  return rects.map((r, i) => (
    <rect
      key={`${keyPrefix}-${i}`}
      x={r.x}
      y={r.y}
      width={r.w}
      height={r.h}
      fill={resolveMascotFill(r.fill, harness)}
      opacity={r.opacity}
    />
  ));
}

interface BitMascotProps {
  state: BitMascotState;
  harnessId: string;
  /** Definizione mascotte attiva (se assente o "default" usa Roomie 3D integrato). */
  mascot?: MascotDefinition | null;
  /** Emozione temporanea espressa dall'agente attivo tramite `:emotion:`. */
  emotion?: BitMascotEmotion | null;
  /** Inquadratura per la mascotte 3D predefinita (`portrait` o `full`). */
  framing?: "portrait" | "full";
  /** Mantiene attiva l'animazione anche in anteprime non interattive (es. Impostazioni). */
  animatePreview?: boolean;
  /** Versione compatta (senza micro-icone fluttuanti né interazione). */
  compact?: boolean;
  /** Abilita eye-tracking, blink e reazioni al click (solo per il corpo principale). */
  interactive?: boolean;
  className?: string;
}

export function BitMascot({
  state,
  harnessId,
  mascot = null,
  emotion = null,
  framing = "portrait",
  animatePreview = false,
  compact = false,
  interactive = false,
  className = "",
}: BitMascotProps) {
  const { t } = useI18n();
  const [gaze, setGaze] = useState({ x: 0, y: 0 });
  const [isBlinking, setIsBlinking] = useState(false);
  const [reaction, setReaction] = useState<BitMascotReaction>("none");

  const containerRef = useRef<HTMLDivElement | null>(null);
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null);
  const targetGazeRef = useRef({ x: 0, y: 0 });
  const currentGazeRef = useRef({ x: 0, y: 0 });
  const clickTimestampsRef = useRef<number[]>([]);
  const reactionTimerRef = useRef<number | null>(null);

  // Eye-tracking on-demand solo quando interactive è attivo e la pagina è visibile.
  useEffect(() => {
    if (!interactive) {
      lastPointerRef.current = null;
      targetGazeRef.current = { x: 0, y: 0 };
      currentGazeRef.current = { x: 0, y: 0 };
      setGaze((prev) => (prev.x === 0 && prev.y === 0 ? prev : { x: 0, y: 0 }));
      return;
    }

    let rafId: number | null = null;

    const step = () => {
      rafId = null;
      if (document.hidden) return;
      if (lastPointerRef.current) {
        const ptr = lastPointerRef.current;
        lastPointerRef.current = null;
        const el = containerRef.current;
        if (el) {
          const rect = el.getBoundingClientRect();
          const cx = rect.left + rect.width / 2;
          const cy = rect.top + rect.height / 2;
          const nx = Math.max(-1, Math.min(1, (ptr.x - cx) / 260));
          const ny = Math.max(-1, Math.min(1, (ptr.y - cy) / 220));
          targetGazeRef.current = { x: nx, y: ny };
        }
      }
      const dx = targetGazeRef.current.x - currentGazeRef.current.x;
      const dy = targetGazeRef.current.y - currentGazeRef.current.y;
      currentGazeRef.current.x += dx * 0.14;
      currentGazeRef.current.y += dy * 0.14;
      const settled = Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01;
      if (settled) {
        currentGazeRef.current.x = targetGazeRef.current.x;
        currentGazeRef.current.y = targetGazeRef.current.y;
      }
      const rx = Math.round(currentGazeRef.current.x);
      const ry = Math.round(currentGazeRef.current.y);
      setGaze((prev) =>
        prev.x === rx && prev.y === ry ? prev : { x: rx, y: ry },
      );
      if (!settled) {
        rafId = window.requestAnimationFrame(step);
      }
    };

    const scheduleStep = () => {
      if (rafId === null && !document.hidden) {
        rafId = window.requestAnimationFrame(step);
      }
    };

    const handleMouseMove = (e: MouseEvent) => {
      if (document.hidden) return;
      lastPointerRef.current = { x: e.clientX, y: e.clientY };
      scheduleStep();
    };

    const handleVisibility = () => {
      if (document.hidden && rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    window.addEventListener("mousemove", handleMouseMove, { passive: true });
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("visibilitychange", handleVisibility);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [interactive]);

  // Battito di ciglia naturale (in pausa quando interactive è false o tab nascosto).
  useEffect(() => {
    if (!interactive) {
      setIsBlinking(false);
      return;
    }

    let blinkTimer = 0;
    let openTimer = 0;
    const scheduleBlink = () => {
      const delay = 2400 + Math.random() * 3400;
      blinkTimer = window.setTimeout(() => {
        if (document.hidden) {
          scheduleBlink();
          return;
        }
        setIsBlinking(true);
        openTimer = window.setTimeout(() => {
          setIsBlinking(false);
          scheduleBlink();
        }, 140);
      }, delay);
    };
    scheduleBlink();

    return () => {
      window.clearTimeout(blinkTimer);
      window.clearTimeout(openTimer);
    };
  }, [interactive]);

  useEffect(() => {
    return () => {
      if (reactionTimerRef.current !== null) {
        window.clearTimeout(reactionTimerRef.current);
      }
    };
  }, []);

  const handleInteract = useCallback(() => {
    if (!interactive) return;
    const now = Date.now();
    clickTimestampsRef.current = [
      ...clickTimestampsRef.current.filter((t) => now - t < 1100),
      now,
    ];
    if (reactionTimerRef.current !== null) {
      window.clearTimeout(reactionTimerRef.current);
    }

    if (clickTimestampsRef.current.length >= 4) {
      setReaction("poke");
      clickTimestampsRef.current = [];
      reactionTimerRef.current = window.setTimeout(() => {
        setReaction("none");
      }, 1500);
    } else {
      setReaction("happy");
      reactionTimerRef.current = window.setTimeout(() => {
        setReaction("none");
      }, 1500);
    }
  }, [interactive]);

  const harness = getBitHarnessAccent(harnessId);
  const effectiveEmotion =
    state !== "listening" && state !== "permission" ? emotion : null;
  const isHappy =
    reaction === "happy" ||
    effectiveEmotion === "happy" ||
    (effectiveEmotion === null && state === "done");
  const isPoke = reaction === "poke" || effectiveEmotion === "surprised";
  const isSad = effectiveEmotion === "sad";
  const isCry = effectiveEmotion === "cry";
  const isConfused = effectiveEmotion === "confused";
  const isLove = effectiveEmotion === "love";
  const isThinking = state === "thinking";
  const isListening = state === "listening";
  const isPermission = state === "permission";
  const isFullAuto = state === "full_auto";
  const isError = state === "error";

  const px = isThinking ? 1 : gaze.x;
  const py = isThinking ? -1 : gaze.y;

  const animClass = compact
    ? ""
    : isHappy || isLove
      ? "bit-mascot-hop"
      : isPoke
        ? "bit-mascot-wobble"
        : "bit-mascot-breathe";

  const isCustomMascot = Boolean(mascot && mascot.id !== "default");
  const gridSize = isCustomMascot && mascot ? mascot.gridSize || 20 : 20;
  const overlayScale = gridSize / 20;
  const showOverlays = !isCustomMascot || mascot?.useDefaultOverlays !== false;

  const customEyeRects = (() => {
    if (!isCustomMascot || !mascot) return null;
    const e = mascot.eyes ?? {};
    if (isLove && e.love) return { rects: e.love, track: false };
    if (isCry && e.cry) return { rects: e.cry, track: false };
    if (isSad && e.sad) return { rects: e.sad, track: false };
    if (isConfused && e.confused) return { rects: e.confused, track: false };
    if (isPoke && e.poke) return { rects: e.poke, track: false };
    if (isHappy && e.happy) return { rects: e.happy, track: false };
    if (isError && e.error) return { rects: e.error, track: false };
    if (isBlinking && e.blink) return { rects: e.blink, track: false };
    if (e.idle) return { rects: e.idle, track: true };
    return null;
  })();

  const visorY = Math.round(gridSize * 0.4);
  const visorX = Math.max(2, Math.round(gridSize * 0.2));
  const visorW = Math.max(4, gridSize - visorX * 2);

  const labelName = isCustomMascot && mascot ? mascot.name : "Roomie";
  const statusLabel = effectiveEmotion
    ? t.mascot.emotion[effectiveEmotion]
    : t.mascot.status[state];

  const default3dFallback = (
    <div
      className={`roomie-3d-stage${isFullAuto ? " is-full-auto" : ""} ${className}`.trim()}
      aria-hidden={interactive ? true : undefined}
      aria-label={
        interactive
          ? undefined
          : formatMessage(t.mascot.ariaLabel, {
              name: labelName,
              status: statusLabel,
            })
      }
      role={interactive ? undefined : "img"}
    >
      <img
        src="/roomie-icon.png"
        alt=""
        className="roomie-mascot-fallback"
        draggable={false}
      />
    </div>
  );

  // Default Roomie mascot: crisp icon in compact mode, interactive 3D WebGL otherwise.
  if (!isCustomMascot) {
    if (compact) {
      return (
        <img
          src="/roomie-icon.png"
          alt={formatMessage(t.mascot.ariaLabel, {
            name: labelName,
            status: statusLabel,
          })}
          className={`roomie-brand-img ${className}`.trim()}
          draggable={false}
        />
      );
    }

    const mascot3d = (
      <Suspense fallback={default3dFallback}>
        <RoomieMascot3D
          state={state}
          harnessId={harnessId}
          emotion={emotion}
          reaction={reaction}
          framing={framing}
          interactive={interactive}
          animatePreview={animatePreview}
          className={className}
        />
      </Suspense>
    );

    if (!interactive) {
      return (
        <div
          className="bit-mascot-stage"
          aria-label={formatMessage(t.mascot.ariaLabel, {
            name: labelName,
            status: statusLabel,
          })}
          role="img"
        >
          {mascot3d}
        </div>
      );
    }

    return (
      <div ref={containerRef} className="bit-mascot-stage">
        <button
          type="button"
          className="bit-mascot-btn"
          onClick={handleInteract}
          title={formatMessage(t.mascot.interactTitle, { name: labelName })}
          aria-label={formatMessage(t.mascot.interactAriaLabel, {
            name: labelName,
            status: statusLabel,
          })}
        >
          {mascot3d}
        </button>
      </div>
    );
  }

  const svg = (
    <svg
      viewBox={`0 0 ${gridSize} ${gridSize}`}
      shapeRendering="crispEdges"
      className={`bit-mascot-svg ${animClass} ${className}`.trim()}
      aria-label={
        interactive
          ? undefined
          : formatMessage(t.mascot.ariaLabel, {
              name: labelName,
              status: statusLabel,
            })
      }
      aria-hidden={interactive ? true : undefined}
      role={interactive ? undefined : "img"}
    >
      <g>
        {/* Icona pixel sopra la testa in base allo stato */}
        {!compact && showOverlays && (
          <g transform={overlayScale !== 1 ? `scale(${overlayScale})` : undefined}>
            {isThinking && (
              <g fill="#a78bfa">
                <rect x="7" y="1" width="1" height="1" className="bit-mascot-dot-1" />
                <rect x="9" y="1" width="2" height="1" className="bit-mascot-dot-2" />
                <rect x="12" y="1" width="1" height="1" className="bit-mascot-dot-3" />
              </g>
            )}
            {isPermission && (
              <g>
                <rect x="8" y="0" width="4" height="3" fill="#f59e0b" />
                <rect x="9" y="3" width="2" height="1" fill="#f59e0b" />
                <rect x="9" y="1" width="2" height="1" fill="#fffbeb" />
              </g>
            )}
            {isListening && (
              <g fill="#38bdf8" className="bit-mascot-pulse">
                <rect x="2" y="8" width="1" height="4" />
                <rect x="17" y="8" width="1" height="4" />
              </g>
            )}
            {state === "done" && !effectiveEmotion && (
              <g fill="#34d399">
                <rect x="3" y="3" width="1" height="1" />
                <rect x="16" y="3" width="1" height="1" />
                <rect x="9" y="1" width="2" height="1" />
              </g>
            )}
            {isConfused && (
              <g fill="#fbbf24">
                <rect x="9" y="0" width="2" height="1" />
                <rect x="11" y="1" width="1" height="1" />
                <rect x="10" y="2" width="1" height="1" />
                <rect x="10" y="4" width="1" height="1" />
              </g>
            )}
            {isLove && (
              <g fill="#fb7185" className="bit-mascot-pulse">
                <rect x="8" y="1" width="1" height="1" />
                <rect x="11" y="1" width="1" height="1" />
                <rect x="8" y="2" width="4" height="1" />
                <rect x="9" y="3" width="2" height="1" />
              </g>
            )}
            {isCry && (
              <g fill="#38bdf8" className="bit-mascot-pulse">
                <rect x="6" y="10" width="1" height="2" />
                <rect x="13" y="10" width="1" height="2" />
                <rect x="6" y="12" width="1" height="1" opacity="0.6" />
                <rect x="13" y="12" width="1" height="1" opacity="0.6" />
              </g>
            )}
            {isError && !effectiveEmotion && (
              <g fill="#38bdf8">
                <rect x="16" y="6" width="1" height="2" />
                <rect x="15" y="8" width="2" height="1" />
              </g>
            )}
          </g>
        )}

        {isCustomMascot && mascot ? (
          <>
            <g>{renderPixelRects(mascot.body, harness, "body")}</g>
            {customEyeRects &&
              (customEyeRects.track ? (
                <g transform={`translate(${px}, ${py})`}>
                  {renderPixelRects(customEyeRects.rects, harness, "eyes")}
                </g>
              ) : (
                <g>{renderPixelRects(customEyeRects.rects, harness, "eyes")}</g>
              ))}
            {mascot.front && mascot.front.length > 0 && (
              <g>{renderPixelRects(mascot.front, harness, "front")}</g>
            )}
            {isFullAuto && (
              <g>
                <rect
                  x={visorX}
                  y={visorY}
                  width={visorW}
                  height={3}
                  fill="#f97316"
                  fillOpacity="0.45"
                />
                <rect
                  x={visorX}
                  y={visorY - 1}
                  width={visorW}
                  height={1}
                  fill="#fb923c"
                />
                <rect
                  x={visorX}
                  y={visorY + 3}
                  width={visorW}
                  height={1}
                  fill="#fb923c"
                />
              </g>
            )}
          </>
        ) : (
          <>
        {/* Antennine pixel */}
        <rect x="6" y="4" width="1" height="2" fill="#cbd5e1" />
        <rect x="13" y="4" width="1" height="2" fill="#cbd5e1" />
        <rect
          x="6"
          y="3"
          width="1"
          height="1"
          fill={isError ? "#f43f5e" : harness.accent}
        />
        <rect
          x="13"
          y="3"
          width="1"
          height="1"
          fill={isError ? "#f43f5e" : harness.accent}
        />

        {/* Contorno corpo chibi pixel */}
        <rect x="5" y="5" width="10" height="1" fill="#334155" />
        <rect x="4" y="6" width="12" height="9" fill="#f8fafc" />
        <rect x="3" y="7" width="1" height="7" fill="#334155" />
        <rect x="16" y="7" width="1" height="7" fill="#334155" />
        <rect x="4" y="6" width="1" height="1" fill="#334155" />
        <rect x="15" y="6" width="1" height="1" fill="#334155" />
        <rect x="4" y="14" width="1" height="1" fill="#334155" />
        <rect x="15" y="14" width="1" height="1" fill="#334155" />
        <rect x="5" y="15" width="10" height="1" fill="#334155" />

        {/* Sciarpa / Banda colore harness */}
        <rect x="4" y="13" width="12" height="2" fill={harness.accent} />
        <rect x="12" y="15" width="2" height="2" fill={harness.accentDark} />

        {/* Schermo facciale scuro */}
        <rect x="5" y="7" width="10" height="5" fill="#1e293b" />

        {/* Occhi pixel espressivi */}
        {isLove ? (
          <g fill="#fb7185">
            <rect x="6" y="8" width="1" height="1" />
            <rect x="8" y="8" width="1" height="1" />
            <rect x="6" y="9" width="3" height="1" />
            <rect x="7" y="10" width="1" height="1" />
            <rect x="11" y="8" width="1" height="1" />
            <rect x="13" y="8" width="1" height="1" />
            <rect x="11" y="9" width="3" height="1" />
            <rect x="12" y="10" width="1" height="1" />
          </g>
        ) : isCry ? (
          <g>
            <rect x="6" y="9" width="2" height="1" fill="#bae6fd" />
            <rect x="12" y="9" width="2" height="1" fill="#bae6fd" />
            <rect x="6" y="10" width="1" height="2" fill="#38bdf8" />
            <rect x="13" y="10" width="1" height="2" fill="#38bdf8" />
            <rect x="9" y="11" width="2" height="1" fill="#fda4af" />
          </g>
        ) : isSad ? (
          <g fill="#93c5fd">
            <rect x="6" y="9" width="2" height="1" />
            <rect x="12" y="9" width="2" height="1" />
            <rect x="9" y="10" width="2" height="1" fill="#cbd5e1" />
            <rect x="8" y="11" width="1" height="1" fill="#cbd5e1" />
            <rect x="11" y="11" width="1" height="1" fill="#cbd5e1" />
          </g>
        ) : isConfused ? (
          <g fill="#fde68a">
            <rect x="6" y="8" width="2" height="2" />
            <rect x="12" y="9" width="2" height="1" />
            <rect x="9" y="10" width="2" height="1" fill="#cbd5e1" />
          </g>
        ) : isPoke ? (
          <g fill="#fde047">
            <rect x="6" y="8" width="2" height="2" />
            <rect x="12" y="8" width="2" height="2" />
          </g>
        ) : isHappy ? (
          <g fill="#6ee7b7">
            <rect x="6" y="9" width="1" height="1" />
            <rect x="7" y="8" width="1" height="1" />
            <rect x="8" y="9" width="1" height="1" />
            <rect x="11" y="9" width="1" height="1" />
            <rect x="12" y="8" width="1" height="1" />
            <rect x="13" y="9" width="1" height="1" />
          </g>
        ) : isError ? (
          <g fill="#fda4af">
            <rect x="6" y="9" width="2" height="1" />
            <rect x="12" y="9" width="2" height="1" />
            <rect x="9" y="10" width="2" height="1" />
          </g>
        ) : isBlinking ? (
          <g fill="#fef3c7">
            <rect x="6" y="9" width="2" height="1" />
            <rect x="12" y="9" width="2" height="1" />
          </g>
        ) : (
          <g transform={`translate(${px}, ${py})`}>
            <rect x="7" y="8" width="1" height="2" fill="#fef3c7" />
            <rect x="12" y="8" width="1" height="2" fill="#fef3c7" />
          </g>
        )}

        {/* Guancette pixel */}
        <rect
          x="5"
          y="10"
          width="1"
          height="1"
          fill="#fb7185"
          opacity={isHappy ? 1 : 0.55}
        />
        <rect
          x="14"
          y="10"
          width="1"
          height="1"
          fill="#fb7185"
          opacity={isHappy ? 1 : 0.55}
        />

        {/* Visiera Full-Auto pixel */}
        {isFullAuto && (
          <g>
            <rect x="4" y="8" width="12" height="3" fill="#f97316" fillOpacity="0.45" />
            <rect x="4" y="7" width="12" height="1" fill="#fb923c" />
            <rect x="4" y="11" width="12" height="1" fill="#fb923c" />
          </g>
        )}

        {/* Piedini pixel */}
        <rect x="6" y="16" width="2" height="1" fill="#475569" />
        <rect x="12" y="16" width="2" height="1" fill="#475569" />
          </>
        )}
      </g>
    </svg>
  );

  if (!interactive) {
    return svg;
  }

  return (
    <div ref={containerRef} className="bit-mascot-stage">
      <button
        type="button"
        className="bit-mascot-btn"
        onClick={handleInteract}
        title={formatMessage(t.mascot.interactTitle, { name: labelName })}
        aria-label={formatMessage(t.mascot.interactAriaLabel, {
          name: labelName,
          status: statusLabel,
        })}
      >
        {svg}
      </button>
    </div>
  );
}

/** Icona pixel art di una toolbox rossa mostrata nell'angolo in basso a destra durante un tool call. */
export function BitToolboxBadge() {
  return (
    <svg
      viewBox="0 0 12 10"
      shapeRendering="crispEdges"
      className="avatar-toolbox-badge bit-mascot-tool"
      aria-hidden="true"
    >
      {/* Manico */}
      <rect x="4" y="0" width="4" height="1" fill="#475569" />
      <rect x="3" y="1" width="1" height="2" fill="#64748b" />
      <rect x="8" y="1" width="1" height="2" fill="#64748b" />
      <rect x="4" y="1" width="4" height="1" fill="#94a3b8" />
      {/* Corpo rosso */}
      <rect x="1" y="3" width="10" height="6" fill="#dc2626" />
      <rect x="1" y="2" width="10" height="1" fill="#7f1d1d" />
      <rect x="0" y="3" width="1" height="6" fill="#7f1d1d" />
      <rect x="11" y="3" width="1" height="6" fill="#7f1d1d" />
      <rect x="1" y="9" width="10" height="1" fill="#7f1d1d" />
      {/* Riflesso coperchio */}
      <rect x="1" y="3" width="10" height="1" fill="#f87171" />
      {/* Linea apertura coperchio */}
      <rect x="1" y="5" width="10" height="1" fill="#991b1b" />
      {/* Fibbia centrale metallica */}
      <rect x="5" y="4" width="2" height="3" fill="#e2e8f0" />
      <rect x="5" y="6" width="2" height="1" fill="#94a3b8" />
    </svg>
  );
}
