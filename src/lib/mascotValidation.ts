import type { MascotDefinition, MascotEyes, PixelRect } from "@/types";

export const VALID_FILL_RE =
  /^(?:\$accent|\$accentDark|#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8}))$/;

const EYE_KEYS = [
  "idle",
  "blink",
  "happy",
  "poke",
  "sad",
  "cry",
  "confused",
  "love",
  "error",
] as const;

export function validateRectArray(
  label: string,
  raw: unknown,
  gridSize: number,
): string | null {
  if (!Array.isArray(raw)) {
    return `${label} must be an array of rectangles.`;
  }
  if (raw.length > 256) {
    return `${label} exceeds 256 rectangles.`;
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

export function buildEditableGeometryJson(mascot: MascotDefinition): string {
  return JSON.stringify(
    {
      gridSize: mascot.gridSize,
      body: mascot.body,
      front: mascot.front ?? [],
      eyes: mascot.eyes ?? {},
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
      useDefaultOverlays: base.useDefaultOverlays,
    },
    error: null,
  };
}
