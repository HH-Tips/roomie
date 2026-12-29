import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { useDrawerSurface } from "@/lib/drawerSurface";
import { formatMessage, useI18n } from "@/lib/i18n";
import type {
  DrawerActivityStatus,
  HarnessDescriptor,
  Mascot2DAnimation,
  MascotAnimationKey,
  MascotDefinition,
  MascotMotionPreset,
  PixelRect,
} from "@/types";
import type { BitMascotEmotion } from "@/lib/mascotEmotion";

const RoomieMascot3D = lazy(() =>
  import("./RoomieMascot3D").then((m) => ({ default: m.RoomieMascot3D })),
);
const CustomMascot3D = lazy(() =>
  import("./CustomMascot3D").then((m) => ({ default: m.CustomMascot3D })),
);
const MascotPreviewModal = lazy(() =>
  import("./MascotPreviewModal").then((m) => ({ default: m.MascotPreviewModal })),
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

export const DEFAULT_2D_MOTION_BY_KEY: Record<
  MascotAnimationKey,
  Omit<Mascot2DAnimation, "frames" | "frameDurationMs" | "replaceEyes">
> = {
  idle: { motion: "breathe", durationMs: 2800, intensity: 1.0, loop: true },
  blink: { motion: "none", durationMs: 160, intensity: 1.0, loop: false },
  happy: { motion: "hop", durationMs: 900, intensity: 1.1, loop: true },
  sad: { motion: "droop", durationMs: 2200, intensity: 1.0, loop: true },
  cry: { motion: "shake", durationMs: 1000, intensity: 0.9, loop: true },
  surprised: { motion: "pop", durationMs: 550, intensity: 1.2, loop: false },
  confused: { motion: "tilt", durationMs: 1800, intensity: 1.0, loop: true },
  love: { motion: "float", durationMs: 1600, intensity: 1.1, loop: true },
  thinking: { motion: "float", durationMs: 2000, intensity: 0.9, loop: true },
  tool_call: { motion: "nod", durationMs: 950, intensity: 1.0, loop: true },
  listening: { motion: "pulse", durationMs: 1300, intensity: 1.0, loop: true },
  permission: { motion: "pop", durationMs: 850, intensity: 1.05, loop: true },
  full_auto: { motion: "vibrate", durationMs: 700, intensity: 0.85, loop: true },
  done: { motion: "hop", durationMs: 750, intensity: 1.15, loop: false },
  error: { motion: "shake", durationMs: 650, intensity: 1.2, loop: true },
};

export function resolveMascotAnimationKey(
  state: BitMascotState,
  emotion: BitMascotEmotion | null,
  isBlinking = false,
  reaction: BitMascotReaction = "none",
): MascotAnimationKey {
  if (state === "listening") return "listening";
  if (state === "permission") return "permission";
  if (reaction === "poke") return "surprised";
  if (reaction === "happy") return "happy";
  if (emotion) return emotion;
  if (state === "error") return "error";
  if (state === "tool_call") return "tool_call";
  if (state === "thinking") return "thinking";
  if (state === "done") return "done";
  if (state === "full_auto") return "full_auto";
  if (isBlinking) return "blink";
  return "idle";
}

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
  /** Inquadratura per la mascotte 3D (`portrait` o `full`). */
  framing?: "portrait" | "full";
  /** Mantiene attiva l'animazione anche in anteprime non interattive (es. Impostazioni). */
  animatePreview?: boolean;
  /** Versione compatta (senza micro-icone fluttuanti né interazione). */
  compact?: boolean;
  /** Abilita eye-tracking, blink e reazioni al click (solo per il corpo principale). */
  interactive?: boolean;
  /** Sospende/smonta il renderer 3D mostrando una rotellina di caricamento. */
  suspended?: boolean;
  /** Mette in pausa animazioni e loop RAF senza smontare il renderer. */
  paused?: boolean;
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
  suspended,
  paused,
  className = "",
}: BitMascotProps) {
  const { t } = useI18n();
  const surface = useDrawerSurface();
  const isSuspended = suspended ?? surface.suspended;
  const isPaused = paused ?? surface.paused;
  const [gaze, setGaze] = useState({ x: 0, y: 0 });
  const [isBlinking, setIsBlinking] = useState(false);
  const [frameIndex, setFrameIndex] = useState(0);
  const [previewOpen, setPreviewOpen] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null);
  const targetGazeRef = useRef({ x: 0, y: 0 });
  const currentGazeRef = useRef({ x: 0, y: 0 });

  const isDefault3D = !mascot || mascot.id === "default";
  const isCustom3D = Boolean(mascot && mascot.kind === "3d" && mascot.id !== "default");
  const is3DMascot = isDefault3D || isCustom3D;
  const isCustom2D = !is3DMascot;
  const hasPixelBody = Boolean(mascot && mascot.body && mascot.body.length > 0);
  const gridSize = isCustom2D && mascot ? mascot.gridSize || 20 : 20;
  const overlayScale = gridSize / 20;
  const showOverlays = !isCustom2D || mascot?.useDefaultOverlays !== false;

  const activeAnimKey = resolveMascotAnimationKey(state, emotion, isBlinking);
  const active2DAnim: Mascot2DAnimation = (() => {
    const preset = DEFAULT_2D_MOTION_BY_KEY[activeAnimKey];
    const custom = isCustom2D ? mascot?.animations?.[activeAnimKey] : undefined;
    if (custom) return custom;
    return { ...preset };
  })();
  const activeFrames =
    !is3DMascot && active2DAnim.frames && active2DAnim.frames.length > 0
      ? active2DAnim.frames
      : null;

  // Reset frame index when switching animation state/emotion.
  useEffect(() => {
    setFrameIndex(0);
  }, [activeAnimKey, mascot?.id]);

  // Pixel frame ticker for 2D animations with custom frames.
  useEffect(() => {
    if (
      compact ||
      is3DMascot ||
      isSuspended ||
      isPaused ||
      (!interactive && !animatePreview) ||
      !activeFrames ||
      activeFrames.length <= 1
    ) {
      return;
    }
    const reducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reducedMotion) return;

    const intervalMs = Math.max(80, Math.min(2000, active2DAnim.frameDurationMs ?? 240));
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      setFrameIndex((prev) => {
        if (prev + 1 < activeFrames.length) return prev + 1;
        return active2DAnim.loop ? 0 : prev;
      });
    }, intervalMs);

    return () => window.clearInterval(timer);
  }, [
    active2DAnim.frameDurationMs,
    active2DAnim.loop,
    activeFrames,
    animatePreview,
    compact,
    interactive,
    is3DMascot,
    isPaused,
    isSuspended,
  ]);

  // Eye-tracking on-demand solo per mascotte 2D interactive.
  useEffect(() => {
    if (!interactive || is3DMascot || isSuspended || isPaused) {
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
  }, [interactive, is3DMascot, isPaused, isSuspended]);

  // Battito di ciglia naturale (solo per mascotte 2D interactive o animatePreview).
  useEffect(() => {
    if ((!interactive && !animatePreview) || is3DMascot || isSuspended || isPaused) {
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
  }, [animatePreview, interactive, is3DMascot, isPaused, isSuspended]);

  const handleInteract = useCallback(() => {
    if (!interactive) return;
    setPreviewOpen(true);
  }, [interactive]);

  const harness = getBitHarnessAccent(harnessId);
  const effectiveEmotion =
    state !== "listening" && state !== "permission" ? emotion : null;
  const isHappy =
    effectiveEmotion === "happy" ||
    (effectiveEmotion === null && state === "done");
  const isPoke = effectiveEmotion === "surprised";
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

  const motionName: MascotMotionPreset =
    compact || isSuspended || isPaused || (!interactive && !animatePreview)
      ? "none"
      : active2DAnim.motion;
  const animClass = motionName === "none" ? "" : `bit-mascot-motion-${motionName}`;
  const animStyle: CSSProperties | undefined =
    motionName === "none"
      ? undefined
      : ({
          "--mascot-anim-duration": `${active2DAnim.durationMs}ms`,
          "--mascot-anim-intensity": String(active2DAnim.intensity),
          "--mascot-anim-iteration": active2DAnim.loop ? "infinite" : "1",
        } as CSSProperties);

  const customEyeRects = (() => {
    if (!isCustom2D || !mascot || !hasPixelBody) return null;
    const e = mascot.eyes ?? {};
    if (isListening && e.listening) return { rects: e.listening, track: false };
    if (isPermission && e.permission) return { rects: e.permission, track: false };
    if (isLove && e.love) return { rects: e.love, track: false };
    if (isCry && e.cry) return { rects: e.cry, track: false };
    if (isSad && e.sad) return { rects: e.sad, track: false };
    if (isConfused && e.confused) return { rects: e.confused, track: false };
    if (isPoke && (e.surprised ?? e.poke)) {
      return { rects: (e.surprised ?? e.poke)!, track: false };
    }
    if (isHappy && state === "done" && !effectiveEmotion && e.done) {
      return { rects: e.done, track: false };
    }
    if (isHappy && e.happy) return { rects: e.happy, track: false };
    if (isError && e.error) return { rects: e.error, track: false };
    if (state === "tool_call" && e.toolCall) return { rects: e.toolCall, track: false };
    if (isThinking && e.thinking) return { rects: e.thinking, track: false };
    if (isFullAuto && e.fullAuto) return { rects: e.fullAuto, track: false };
    if (isBlinking && e.blink) return { rects: e.blink, track: false };
    if (e.idle) return { rects: e.idle, track: true };
    return null;
  })();

  const activeFrameRects = activeFrames
    ? activeFrames[Math.min(frameIndex, activeFrames.length - 1)]
    : null;

  const labelName = mascot ? mascot.name : "Roomie";
  const statusLabel = effectiveEmotion
    ? t.mascot.emotion[effectiveEmotion]
    : t.mascot.status[state];

  const loadingStage = (
    <div
      className={`roomie-3d-stage${isFullAuto ? " is-full-auto" : ""} ${className}`.trim()}
      aria-label={interactive ? t.mascot.loadingAriaLabel : formatMessage(t.mascot.ariaLabel, {
        name: labelName,
        status: statusLabel,
      })}
      role="status"
    >
      <div className="roomie-mascot-loader" aria-hidden="true">
        <span className="roomie-mascot-spinner" />
      </div>
    </div>
  );

  const previewModal =
    interactive && previewOpen ? (
      <Suspense fallback={null}>
        <MascotPreviewModal
          name={labelName}
          state={state}
          harnessId={harnessId}
          mascot={mascot}
          emotion={emotion}
          initialFraming={framing === "portrait" ? "full" : framing}
          onClose={() => setPreviewOpen(false)}
        />
      </Suspense>
    ) : null;

  // Path 1: Default Roomie 3D mascot.
  if (isDefault3D) {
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

    const mascot3d = isSuspended ? (
      loadingStage
    ) : (
      <Suspense fallback={loadingStage}>
        <RoomieMascot3D
          state={state}
          harnessId={harnessId}
          emotion={emotion}
          framing={framing}
          interactive={interactive}
          animatePreview={animatePreview}
          paused={isPaused}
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
      <>
        <div ref={containerRef} className="bit-mascot-stage">
          <button
            type="button"
            className="bit-mascot-btn"
            onClick={handleInteract}
            title={formatMessage(t.mascot.enlargeTitle, { name: labelName })}
            aria-label={formatMessage(t.mascot.enlargeTitle, { name: labelName })}
          >
            {mascot3d}
          </button>
        </div>
        {previewModal}
      </>
    );
  }

  // Path 2: Custom 3D mascot bundle (.glb + manifest.json).
  if (isCustom3D && mascot) {
    if (compact) {
      const compactColor =
        mascot.animations3d?.[activeAnimKey]?.accentColor ?? harness.accent;
      return (
        <span
          className={`roomie-custom-3d-compact ${className}`.trim()}
          style={{ background: compactColor }}
          aria-label={formatMessage(t.mascot.ariaLabel, {
            name: labelName,
            status: statusLabel,
          })}
          role="img"
        >
          <svg
            viewBox="0 0 16 16"
            width="12"
            height="12"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            aria-hidden="true"
          >
            <path d="M8 1.5L13.5 4.7V11.3L8 14.5L2.5 11.3V4.7L8 1.5Z" />
            <path d="M2.5 4.7L8 8L13.5 4.7M8 8V14.5" />
          </svg>
        </span>
      );
    }

    const custom3dNode = isSuspended ? (
      loadingStage
    ) : (
      <Suspense fallback={loadingStage}>
        <CustomMascot3D
          mascot={mascot}
          state={state}
          harnessId={harnessId}
          emotion={emotion}
          framing={framing}
          interactive={interactive}
          animatePreview={animatePreview}
          paused={isPaused}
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
          {custom3dNode}
        </div>
      );
    }

    return (
      <>
        <div ref={containerRef} className="bit-mascot-stage">
          <button
            type="button"
            className="bit-mascot-btn"
            onClick={handleInteract}
            title={formatMessage(t.mascot.enlargeTitle, { name: labelName })}
            aria-label={formatMessage(t.mascot.enlargeTitle, { name: labelName })}
          >
            {custom3dNode}
          </button>
        </div>
        {previewModal}
      </>
    );
  }

  // Path 3: 2D pixel-art mascot (built-in Bit and custom 2D bundles).
  const svg = (
    <svg
      viewBox={`0 0 ${gridSize} ${gridSize}`}
      shapeRendering="crispEdges"
      className={`bit-mascot-svg ${animClass} ${className}`.trim()}
      style={animStyle}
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

        {isCustom2D && mascot && hasPixelBody ? (
          <>
            <g>{renderPixelRects(mascot.body, harness, "body")}</g>
            {activeFrameRects && active2DAnim.replaceEyes ? (
              <g>{renderPixelRects(activeFrameRects, harness, "frame-eyes")}</g>
            ) : (
              customEyeRects &&
              (customEyeRects.track ? (
                <g transform={`translate(${px}, ${py})`}>
                  {renderPixelRects(customEyeRects.rects, harness, "eyes")}
                </g>
              ) : (
                <g>{renderPixelRects(customEyeRects.rects, harness, "eyes")}</g>
              ))
            )}
            {activeFrameRects && !active2DAnim.replaceEyes && (
              <g>{renderPixelRects(activeFrameRects, harness, "frame-overlay")}</g>
            )}
            {mascot.front && mascot.front.length > 0 && (
              <g>{renderPixelRects(mascot.front, harness, "front")}</g>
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
    <>
      <div ref={containerRef} className="bit-mascot-stage">
        <button
          type="button"
          className="bit-mascot-btn"
          onClick={handleInteract}
          title={formatMessage(t.mascot.enlargeTitle, { name: labelName })}
          aria-label={formatMessage(t.mascot.enlargeTitle, { name: labelName })}
        >
          {svg}
        </button>
      </div>
      {previewModal}
    </>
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
