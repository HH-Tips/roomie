import { describe, expect, it } from "vitest";
import {
  buildEditableGeometryJson,
  parseMascotGeometryJson,
  validateRectArray,
} from "@/lib/mascotValidation";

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

  it("roundtrips editable geometry JSON through parseMascotGeometryJson", () => {
    const json = buildEditableGeometryJson({
      ...base,
      source: "custom",
      body: [{ x: 4, y: 4, w: 16, h: 16, fill: "$accentDark" }],
      front: [],
      eyes: { idle: [{ x: 8, y: 10, w: 2, h: 2, fill: "#111111" }] },
    });
    const parsed = parseMascotGeometryJson(json, base, "Invalid JSON");
    expect(parsed.error).toBeNull();
    expect(parsed.def?.id).toBe("bot");
    expect(parsed.def?.source).toBe("custom");
    expect(parsed.def?.eyes.idle).toHaveLength(1);
  });
});
