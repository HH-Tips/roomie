import {
  CORE_3D_CLIP_KEYS,
  MASCOT_ANIMATION_KEYS,
  MASCOT_MOTION_PRESETS,
  type Mascot2DAnimation,
  type Mascot3DAnimation,
  type Mascot3DCamera,
  type Mascot3DConfig,
  type MascotAnimationKey,
  type MascotDefinition,
  type MascotEyes,
  type MascotKind,
  type MascotMotionPreset,
  type PixelRect,
} from "@/types";

export const VALID_FILL_RE =
  /^(?:\$accent|\$accentDark|#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8}))$/;

export const VALID_HEX_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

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

function validate3DCamera(
  label: string,
  raw: unknown,
): { camera: Mascot3DCamera | undefined; error: string | null } {
  if (raw === undefined || raw === null) {
    return { camera: undefined, error: null };
  }
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { camera: undefined, error: `${label} must be an object.` };
  }
  const c = raw as Record<string, unknown>;
  const { y, targetY, distance, fov } = c;
  if (typeof y !== "number" || !Number.isFinite(y) || y < -5 || y > 10) {
    return { camera: undefined, error: `${label}.y must be between -5 and 10.` };
  }
  if (
    typeof targetY !== "number" ||
    !Number.isFinite(targetY) ||
    targetY < -5 ||
    targetY > 10
  ) {
    return {
      camera: undefined,
      error: `${label}.targetY must be between -5 and 10.`,
    };
  }
  if (
    typeof distance !== "number" ||
    !Number.isFinite(distance) ||
    distance < 0.5 ||
    distance > 25
  ) {
    return {
      camera: undefined,
      error: `${label}.distance must be between 0.5 and 25.`,
    };
  }
  if (
    typeof fov !== "number" ||
    !Number.isFinite(fov) ||
    fov < 12 ||
    fov > 85
  ) {
    return {
      camera: undefined,
      error: `${label}.fov must be between 12 and 85.`,
    };
  }
  return { camera: { y, targetY, distance, fov }, error: null };
}

export function validate3DManifest(
  raw: Record<string, unknown>,
  embeddedClips?: string[],
): {
  model3d: Mascot3DConfig | null;
  animations3d: Partial<Record<MascotAnimationKey, Mascot3DAnimation>>;
  error: string | null;
} {
  const rawModel = raw.model3d;
  if (!rawModel || typeof rawModel !== "object" || Array.isArray(rawModel)) {
    return {
      model3d: null,
      animations3d: {},
      error: "model3d must be an object.",
    };
  }
  const m = rawModel as Record<string, unknown>;
  const scale = m.scale === undefined ? 1.0 : m.scale;
  if (
    typeof scale !== "number" ||
    !Number.isFinite(scale) ||
    scale < 0.1 ||
    scale > 10
  ) {
    return {
      model3d: null,
      animations3d: {},
      error: "model3d.scale must be between 0.1 and 10.",
    };
  }
  const yOffset = m.yOffset === undefined ? 0.0 : m.yOffset;
  if (
    typeof yOffset !== "number" ||
    !Number.isFinite(yOffset) ||
    yOffset < -5 ||
    yOffset > 5
  ) {
    return {
      model3d: null,
      animations3d: {},
      error: "model3d.yOffset must be between -5 and 5.",
    };
  }
  const portraitRes = validate3DCamera(
    "model3d.portraitCamera",
    m.portraitCamera,
  );
  if (portraitRes.error) {
    return { model3d: null, animations3d: {}, error: portraitRes.error };
  }
  const fullRes = validate3DCamera("model3d.fullCamera", m.fullCamera);
  if (fullRes.error) {
    return { model3d: null, animations3d: {}, error: fullRes.error };
  }

  const rawAnims = raw.animations3d;
  if (!rawAnims || typeof rawAnims !== "object" || Array.isArray(rawAnims)) {
    return {
      model3d: null,
      animations3d: {},
      error: "animations3d must be an object covering all 15 keys.",
    };
  }
  const animObj = rawAnims as Record<string, unknown>;
  for (const key of Object.keys(animObj)) {
    if (!ANIM_KEY_SET.has(key)) {
      return {
        model3d: null,
        animations3d: {},
        error: `Unknown 3D animation key "${key}".`,
      };
    }
  }
  const missing = MASCOT_ANIMATION_KEYS.filter((k) => animObj[k] === undefined);
  if (missing.length > 0) {
    return {
      model3d: null,
      animations3d: {},
      error: `Missing required animations3d keys: ${missing.join(", ")}.`,
    };
  }

  const clipSet = embeddedClips ? new Set(embeddedClips) : null;
  const cleanAnims: Partial<Record<MascotAnimationKey, Mascot3DAnimation>> = {};
  const unknownClips: string[] = [];
  const missingCoreClips: string[] = [];

  for (const key of MASCOT_ANIMATION_KEYS) {
    const val = animObj[key];
    if (!val || typeof val !== "object" || Array.isArray(val)) {
      return {
        model3d: null,
        animations3d: {},
        error: `animations3d.${key} must be an object.`,
      };
    }
    const entry = val as Record<string, unknown>;
    const clip =
      typeof entry.clip === "string" && entry.clip.trim()
        ? entry.clip.trim()
        : null;
    const loop = entry.loop === undefined ? true : entry.loop;
    if (typeof loop !== "boolean") {
      return {
        model3d: null,
        animations3d: {},
        error: `animations3d.${key}.loop must be a boolean.`,
      };
    }
    const speed = entry.speed === undefined ? 1.0 : entry.speed;
    if (
      typeof speed !== "number" ||
      !Number.isFinite(speed) ||
      speed < 0.1 ||
      speed > 4.0
    ) {
      return {
        model3d: null,
        animations3d: {},
        error: `animations3d.${key}.speed must be between 0.1 and 4.0.`,
      };
    }
    const crossfadeSec =
      entry.crossfadeSec === undefined ? 0.25 : entry.crossfadeSec;
    if (
      typeof crossfadeSec !== "number" ||
      !Number.isFinite(crossfadeSec) ||
      crossfadeSec < 0 ||
      crossfadeSec > 2
    ) {
      return {
        model3d: null,
        animations3d: {},
        error: `animations3d.${key}.crossfadeSec must be between 0 and 2.`,
      };
    }
    const fallbackMotion =
      entry.fallbackMotion === undefined ? "breathe" : entry.fallbackMotion;
    if (
      typeof fallbackMotion !== "string" ||
      !MOTION_SET.has(fallbackMotion)
    ) {
      return {
        model3d: null,
        animations3d: {},
        error: `animations3d.${key}.fallbackMotion "${String(fallbackMotion)}" is invalid.`,
      };
    }
    const accentColor =
      typeof entry.accentColor === "string" && entry.accentColor.trim()
        ? entry.accentColor.trim()
        : null;
    if (accentColor && !VALID_HEX_RE.test(accentColor)) {
      return {
        model3d: null,
        animations3d: {},
        error: `animations3d.${key}.accentColor "${accentColor}" must be #RGB or #RRGGBB.`,
      };
    }

    if (clipSet) {
      if (clip) {
        if (!clipSet.has(clip)) {
          unknownClips.push(`${key} -> "${clip}"`);
        }
      } else if (CORE_3D_CLIP_KEYS.includes(key)) {
        missingCoreClips.push(key);
      }
    }

    cleanAnims[key] = {
      clip,
      loop,
      speed,
      crossfadeSec,
      fallbackMotion: fallbackMotion as MascotMotionPreset,
      accentColor,
    };
  }

  if (missingCoreClips.length > 0) {
    return {
      model3d: null,
      animations3d: {},
      error: `Missing required embedded GLB clips for: ${missingCoreClips.join(", ")}.`,
    };
  }
  if (unknownClips.length > 0) {
    return {
      model3d: null,
      animations3d: {},
      error: `Unknown GLB clips referenced: ${unknownClips.join(", ")}.`,
    };
  }

  const model3d: Mascot3DConfig = {
    modelFile:
      typeof m.modelFile === "string" && m.modelFile.trim()
        ? m.modelFile.trim()
        : "model.glb",
    scale,
    yOffset,
    ...(portraitRes.camera ? { portraitCamera: portraitRes.camera } : {}),
    ...(fullRes.camera ? { fullCamera: fullRes.camera } : {}),
    ...(typeof m.headBone === "string" && m.headBone.trim()
      ? { headBone: m.headBone.trim() }
      : {}),
    ...(typeof m.rootBone === "string" && m.rootBone.trim()
      ? { rootBone: m.rootBone.trim() }
      : {}),
    ...(embeddedClips ? { embeddedClips } : {}),
  };

  return { model3d, animations3d: cleanAnims, error: null };
}

export function buildEditableGeometryJson(mascot: MascotDefinition): string {
  if (mascot.kind === "3d") {
    return JSON.stringify(
      {
        model3d: mascot.model3d ?? { modelFile: "model.glb", scale: 1, yOffset: 0 },
        animations3d: mascot.animations3d ?? {},
      },
      null,
      2,
    );
  }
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
    kind?: MascotKind;
    gridSize: number;
    useDefaultOverlays: boolean;
    embeddedClips?: string[];
    glbHash?: string;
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

  if (base.kind === "3d") {
    const res = validate3DManifest(obj, base.embeddedClips);
    if (res.error || !res.model3d) {
      return { def: null, error: res.error ?? invalidJsonMessage };
    }
    return {
      def: {
        id: base.id,
        name: base.name.trim(),
        description: base.description.trim(),
        source: "custom",
        kind: "3d",
        gridSize: base.gridSize,
        body: [],
        front: [],
        eyes: {},
        model3d: {
          ...res.model3d,
          ...(base.embeddedClips ? { embeddedClips: base.embeddedClips } : {}),
          ...(base.glbHash ? { glbHash: base.glbHash } : {}),
        },
        animations3d: res.animations3d,
        useDefaultOverlays: base.useDefaultOverlays,
      },
      error: null,
    };
  }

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
