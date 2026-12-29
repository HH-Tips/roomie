import {
  MASCOT_ANIMATION_KEYS,
  MASCOT_MOTION_PRESETS,
  type Mascot2DAnimation,
  type MascotAnimationKey,
  type MascotDefinition,
  type MascotEyes,
  type MascotMotionPreset,
  type PixelRect,
} from "@/types";

export const VALID_FILL_RE =
  /^(?:\$accent|\$accentDark|#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8}))$/;

const EYE_KEYS = [
  "idle",
  "blink",
  "happy",
  "poke",
  "surprised",
  "sad",
  "cry",
  "confused",
  "love",
  "thinking",
  "toolCall",
  "listening",
  "permission",
  "fullAuto",
  "done",
  "error",
] as const;

const ANIM_KEY_SET = new Set<string>(MASCOT_ANIMATION_KEYS);
const MOTION_SET = new Set<string>(MASCOT_MOTION_PRESETS);

export function validateRectArray(
  label: string,
  raw: unknown,
  gridSize: number,
  maxRects = 256,
): string | null {
  if (!Array.isArray(raw)) {
    return `${label} must be an array of rectangles.`;
  }
  if (raw.length > maxRects) {
    return `${label} exceeds ${maxRects} rectangles.`;
  }
  for (let i = 0; i < raw.length; i++) {
    const r = raw[i] as Record<string, unknown> | null;
    if (!r || typeof r !== "object") {
      return `${label}[${i}] must be an object.`;
    }
    const { x, y, w, h, fill, opacity } = r;
    if (
      typeof x !== "number" ||
      !Number.isFinite(x) ||
      typeof y !== "number" ||
      !Number.isFinite(y) ||
      typeof w !== "number" ||
      !Number.isFinite(w) ||
      w <= 0 ||
      typeof h !== "number" ||
      !Number.isFinite(h) ||
      h <= 0
    ) {
      return `${label}[${i}] has invalid coordinates or dimensions.`;
    }
    if (
      x < -1 ||
      y < -1 ||
      x > gridSize ||
      y > gridSize ||
      w > gridSize + 2 ||
      h > gridSize + 2 ||
      x + w > gridSize + 1 ||
      y + h > gridSize + 1
    ) {
      return `${label}[${i}] is outside grid bounds (0..${gridSize}).`;
    }
    if (typeof fill !== "string" || !VALID_FILL_RE.test(fill)) {
      return `${label}[${i}] has invalid color "${String(fill)}". Use hex or $accent / $accentDark.`;
    }
    if (
      opacity !== undefined &&
      (typeof opacity !== "number" ||
        !Number.isFinite(opacity) ||
        opacity < 0 ||
        opacity > 1)
    ) {
      return `${label}[${i}] opacity must be between 0 and 1.`;
    }
  }
  return null;
}

export function validate2DAnimations(
  raw: unknown,
  gridSize: number,
  requireFull = false,
): {
  animations: Partial<Record<MascotAnimationKey, Mascot2DAnimation>>;
  error: string | null;
} {
  if (raw === undefined || raw === null) {
    if (requireFull) {
      return {
        animations: {},
        error: `animations must define all 15 emotion/state keys: ${MASCOT_ANIMATION_KEYS.join(", ")}.`,
      };
    }
    return { animations: {}, error: null };
  }
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { animations: {}, error: "animations must be an object." };
  }
  const obj = raw as Record<string, unknown>;
  const clean: Partial<Record<MascotAnimationKey, Mascot2DAnimation>> = {};

  for (const [key, val] of Object.entries(obj)) {
    if (!ANIM_KEY_SET.has(key)) {
      return {
        animations: {},
        error: `Unknown animation key "${key}". Allowed: ${MASCOT_ANIMATION_KEYS.join(", ")}.`,
      };
    }
    if (!val || typeof val !== "object" || Array.isArray(val)) {
      return {
        animations: {},
        error: `animations.${key} must be an object.`,
      };
    }
    const entry = val as Record<string, unknown>;
    const motion = entry.motion;
    if (typeof motion !== "string" || !MOTION_SET.has(motion)) {
      return {
        animations: {},
        error: `animations.${key}.motion "${String(motion)}" is invalid. Allowed: ${MASCOT_MOTION_PRESETS.join(", ")}.`,
      };
    }
    const durationMs =
      entry.durationMs === undefined ? 1400 : entry.durationMs;
    if (
      typeof durationMs !== "number" ||
      !Number.isFinite(durationMs) ||
      durationMs < 120 ||
      durationMs > 6000
    ) {
      return {
        animations: {},
        error: `animations.${key}.durationMs must be between 120 and 6000.`,
      };
    }
    const intensity = entry.intensity === undefined ? 1.0 : entry.intensity;
    if (
      typeof intensity !== "number" ||
      !Number.isFinite(intensity) ||
      intensity < 0.2 ||
      intensity > 2.5
    ) {
      return {
        animations: {},
        error: `animations.${key}.intensity must be between 0.2 and 2.5.`,
      };
    }
    const loop = entry.loop === undefined ? true : entry.loop;
    if (typeof loop !== "boolean") {
      return {
        animations: {},
        error: `animations.${key}.loop must be a boolean.`,
      };
    }

    const anim: Mascot2DAnimation = {
      motion: motion as MascotMotionPreset,
      durationMs: Math.round(durationMs),
      intensity,
      loop,
    };

    if (entry.frameDurationMs !== undefined && entry.frameDurationMs !== null) {
      if (
        typeof entry.frameDurationMs !== "number" ||
        !Number.isFinite(entry.frameDurationMs) ||
        entry.frameDurationMs < 80 ||
        entry.frameDurationMs > 2000
      ) {
        return {
          animations: {},
          error: `animations.${key}.frameDurationMs must be between 80 and 2000.`,
        };
      }
      anim.frameDurationMs = Math.round(entry.frameDurationMs);
    }

    if (entry.replaceEyes !== undefined) {
      if (typeof entry.replaceEyes !== "boolean") {
        return {
          animations: {},
          error: `animations.${key}.replaceEyes must be a boolean.`,
        };
      }
      anim.replaceEyes = entry.replaceEyes;
    }

    if (entry.frames !== undefined && entry.frames !== null) {
      if (
        !Array.isArray(entry.frames) ||
        entry.frames.length === 0 ||
        entry.frames.length > 8
      ) {
        return {
          animations: {},
          error: `animations.${key}.frames must contain 1 to 8 frames.`,
        };
      }
      const frames: PixelRect[][] = [];
      for (let i = 0; i < entry.frames.length; i++) {
        const err = validateRectArray(
          `animations.${key}.frames[${i}]`,
          entry.frames[i],
          gridSize,
          64,
        );
        if (err) return { animations: {}, error: err };
        frames.push(entry.frames[i] as PixelRect[]);
      }
      anim.frames = frames;
    }

    clean[key as MascotAnimationKey] = anim;
  }

  if (requireFull) {
    const missing = MASCOT_ANIMATION_KEYS.filter((k) => !clean[k]);
    if (missing.length > 0) {
      return {
        animations: {},
        error: `Missing required animations: ${missing.join(", ")}.`,
      };
    }
  }

  return { animations: clean, error: null };
}

export function buildEditableGeometryJson(mascot: MascotDefinition): string {
  return JSON.stringify(
    {
      gridSize: mascot.gridSize,
      body: mascot.body,
      front: mascot.front ?? [],
      eyes: mascot.eyes ?? {},
      animations: mascot.animations ?? {},
    },
    null,
    2,
  );
}

export function parseMascotGeometryJson(
  geometryText: string,
  base: {
    id: string;
    name: string;
    description: string;
    gridSize: number;
    useDefaultOverlays: boolean;
  },
  invalidJsonMessage: string,
): { def: MascotDefinition | null; error: string | null } {
  let raw: unknown;
  try {
    raw = JSON.parse(geometryText);
  } catch (err) {
    return {
      def: null,
      error: err instanceof Error ? err.message : invalidJsonMessage,
    };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { def: null, error: invalidJsonMessage };
  }
  const obj = raw as Record<string, unknown>;

  if (
    obj.gridSize !== undefined &&
    (typeof obj.gridSize !== "number" || !Number.isFinite(obj.gridSize))
  ) {
    return {
      def: null,
      error: "gridSize must be a finite number between 16 and 32.",
    };
  }
  const gridSize =
    typeof obj.gridSize === "number" ? Math.round(obj.gridSize) : base.gridSize;
  if (gridSize < 16 || gridSize > 32) {
    return { def: null, error: "gridSize must be between 16 and 32." };
  }
  const bodyErr = validateRectArray("body", obj.body, gridSize);
  if (bodyErr) return { def: null, error: bodyErr };
  if ((obj.body as unknown[]).length === 0) {
    return { def: null, error: "body cannot be empty." };
  }
  if (obj.front !== undefined) {
    const frontErr = validateRectArray("front", obj.front, gridSize);
    if (frontErr) return { def: null, error: frontErr };
  }
  const eyesObj = (obj.eyes ?? {}) as Record<string, unknown>;
  if (typeof eyesObj !== "object" || eyesObj === null || Array.isArray(eyesObj)) {
    return { def: null, error: "eyes must be an object." };
  }
  const cleanEyes: MascotEyes = {};
  for (const key of EYE_KEYS) {
    if (eyesObj[key] !== undefined && eyesObj[key] !== null) {
      const err = validateRectArray(`eyes.${key}`, eyesObj[key], gridSize);
      if (err) return { def: null, error: err };
      cleanEyes[key] = eyesObj[key] as PixelRect[];
    }
  }

  const animRes = validate2DAnimations(obj.animations, gridSize, false);
  if (animRes.error) {
    return { def: null, error: animRes.error };
  }

  return {
    def: {
      id: base.id,
      name: base.name.trim(),
      description: base.description.trim(),
      source: "custom",
      kind: "2d",
      gridSize,
      body: obj.body as PixelRect[],
      front: (obj.front as PixelRect[]) ?? [],
      eyes: cleanEyes,
      ...(Object.keys(animRes.animations).length > 0
        ? { animations: animRes.animations }
        : {}),
      useDefaultOverlays: base.useDefaultOverlays,
    },
    error: null,
  };
}
