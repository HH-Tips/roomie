import { describe, expect, it } from "vitest";
import {
  buildEditableGeometryJson,
  parseMascotGeometryJson,
  validate2DAnimations,
  validate3DManifest,
  validateRectArray,
} from "@/lib/mascotValidation";
import {
  CORE_3D_CLIP_KEYS,
  MASCOT_ANIMATION_KEYS,
  type Mascot2DAnimation,
  type Mascot3DAnimation,
  type MascotAnimationKey,
} from "@/types";

function makeFull2DAnimations(): Partial<Record<MascotAnimationKey, Mascot2DAnimation>> {
  const out: Partial<Record<MascotAnimationKey, Mascot2DAnimation>> = {};
  for (const key of MASCOT_ANIMATION_KEYS) {
    out[key] = {
      motion: key === "blink" ? "none" : "breathe",
      durationMs: 1200,
      intensity: 1.0,
      loop: key !== "blink",
    };
  }
  return out;
}

function makeFull3DAnimations(): Partial<Record<MascotAnimationKey, Mascot3DAnimation>> {
  const out: Partial<Record<MascotAnimationKey, Mascot3DAnimation>> = {};
  for (const key of MASCOT_ANIMATION_KEYS) {
    out[key] = {
      clip: CORE_3D_CLIP_KEYS.includes(key) ? key : null,
      loop: key !== "blink",
      speed: 1.0,
      crossfadeSec: 0.25,
      fallbackMotion: "breathe",
      accentColor: "#ffbd4a",
    };
  }
  return out;
}

describe("mascotValidation", () => {
  const base = {
    id: "bot",
    name: "Bot",
    description: "Custom bot",
    gridSize: 24,
    useDefaultOverlays: true,
  };

  it("accepts valid rectangles with hex colors and accent tokens", () => {
    expect(
      validateRectArray(
        "body",
        [
          { x: 2, y: 2, w: 10, h: 10, fill: "$accent" },
          { x: 4, y: 4, w: 4, h: 4, fill: "#ff00aa", opacity: 0.8 },
        ],
        24,
      ),
    ).toBeNull();
  });

  it("rejects out-of-bounds rectangles, invalid colors, and empty body", () => {
    expect(
      validateRectArray("body", [{ x: 20, y: 2, w: 10, h: 4, fill: "#fff" }], 24),
    ).toMatch(/outside grid bounds/i);
    expect(
      validateRectArray("body", [{ x: 2, y: 2, w: 4, h: 4, fill: "red" }], 24),
    ).toMatch(/invalid color/i);
    const emptyRes = parseMascotGeometryJson(
      JSON.stringify({ gridSize: 24, body: [] }),
      base,
      "Invalid JSON",
    );
    expect(emptyRes.def).toBeNull();
    expect(emptyRes.error).toMatch(/cannot be empty/i);
  });

  it("roundtrips editable 2D geometry JSON including animations and frames", () => {
    const animations = makeFull2DAnimations();
    animations.happy = {
      motion: "hop",
      durationMs: 900,
      intensity: 1.1,
      loop: true,
      frameDurationMs: 200,
      replaceEyes: true,
      frames: [[{ x: 8, y: 10, w: 2, h: 2, fill: "#6ee7b7" }]],
    };
    const json = buildEditableGeometryJson({
      ...base,
      source: "custom",
      kind: "2d",
      body: [{ x: 4, y: 4, w: 16, h: 16, fill: "$accentDark" }],
      front: [],
      eyes: { idle: [{ x: 8, y: 10, w: 2, h: 2, fill: "#111111" }] },
      animations,
    });
    const parsed = parseMascotGeometryJson(json, base, "Invalid JSON");
    expect(parsed.error).toBeNull();
    expect(parsed.def?.id).toBe("bot");
    expect(parsed.def?.source).toBe("custom");
    expect(parsed.def?.eyes.idle).toHaveLength(1);
    expect(parsed.def?.animations?.happy?.motion).toBe("hop");
    expect(parsed.def?.animations?.happy?.frames).toHaveLength(1);
  });

  it("validates 2D animation requirements and rejects invalid motions", () => {
    const missing = validate2DAnimations({ idle: { motion: "breathe" } }, 20, true);
    expect(missing.error).toMatch(/missing required animations/i);

    const badMotion = validate2DAnimations(
      { idle: { motion: "teleport", durationMs: 1000, intensity: 1, loop: true } },
      20,
      false,
    );
    expect(badMotion.error).toMatch(/invalid/i);
  });

  it("validates 3D manifest and embedded GLB clip references", () => {
    const ok = validate3DManifest(
      {
        model3d: { modelFile: "model.glb", scale: 1.0, yOffset: 0.0 },
        animations3d: makeFull3DAnimations(),
      },
      [...CORE_3D_CLIP_KEYS],
    );
    expect(ok.error).toBeNull();
    expect(ok.model3d?.modelFile).toBe("model.glb");

    const badClips = validate3DManifest(
      {
        model3d: { modelFile: "model.glb", scale: 1.0, yOffset: 0.0 },
        animations3d: makeFull3DAnimations(),
      },
      ["idle"],
    );
    expect(badClips.error).toMatch(/missing required embedded glb clips|unknown glb clips/i);

    const json3d = buildEditableGeometryJson({
      id: "astro",
      name: "Astro",
      description: "3D mascot",
      source: "custom",
      kind: "3d",
      gridSize: 20,
      body: [],
      front: [],
      eyes: {},
      model3d: ok.model3d!,
      animations3d: ok.animations3d,
      useDefaultOverlays: true,
    });
    const parsed3d = parseMascotGeometryJson(
      json3d,
      {
        ...base,
        id: "astro",
        kind: "3d",
        embeddedClips: [...CORE_3D_CLIP_KEYS],
      },
      "Invalid JSON",
    );
    expect(parsed3d.error).toBeNull();
    expect(parsed3d.def?.kind).toBe("3d");
    expect(parsed3d.def?.animations3d?.happy?.clip).toBe("happy");
  });
});
