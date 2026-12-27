import { describe, expect, it } from "vitest";
import {
  buildMonoFontStack,
  checkModelSupportsImages,
  inferMimeTypeFromName,
} from "./attachments";
import type { CustomProviderConfig, HarnessDescriptor } from "@/types";

function makeHarness(id: string, supportsImages: boolean): HarnessDescriptor {
  return {
    id,
    displayName: id,
    command: id,
    available: true,
    priority: 1,
    args: [],
    supportsCustomModels: id === "opencode",
    state: "connected",
    capabilities: {
      protocolVersion: 1,
      supportsImages,
      supportsMcpHttp: false,
      session: {
        loadSession: true,
        resume: true,
        list: false,
        close: true,
        delete: false,
        title: false,
        fork: false,
      },
      authMethods: [],
    },
  };
}

const sampleProviders: CustomProviderConfig[] = [
  {
    id: "custom-api",
    displayName: "Custom API",
    protocol: "openai-compatible",
    baseUrl: "https://example.com/v1",
    secretRef: "provider:custom-api",
    hasSecret: true,
    models: [
      { id: "vision-model", label: "Vision", supportsImages: true, pinned: false, enabled: true },
      { id: "text-only", label: "Text Only", supportsImages: false, pinned: false, enabled: true },
    ],
  },
];

describe("buildMonoFontStack", () => {
  it("falls back to JetBrains Mono when empty", () => {
    expect(buildMonoFontStack("")).toContain('"JetBrains Mono"');
    expect(buildMonoFontStack(undefined)).toContain('"JetBrains Mono"');
  });

  it("strips unsafe CSS characters", () => {
    const stack = buildMonoFontStack('Fira Code"; color: red; { }');
    expect(stack.startsWith('"Fira Code color: red"')).toBe(true);
    expect(stack).not.toContain(";");
    expect(stack).not.toContain("{");
  });
});

describe("checkModelSupportsImages", () => {
  it("returns false when harness does not support images", () => {
    expect(checkModelSupportsImages(makeHarness("codex", false), undefined, [])).toBe(false);
  });

  it("respects OpenCode custom provider model supportsImages flag", () => {
    const opencode = makeHarness("opencode", true);
    expect(checkModelSupportsImages(opencode, "custom-api/text-only", sampleProviders)).toBe(false);
    expect(checkModelSupportsImages(opencode, "custom-api/vision-model", sampleProviders)).toBe(true);
    expect(checkModelSupportsImages(opencode, "text-only", sampleProviders)).toBe(false);
    expect(checkModelSupportsImages(opencode, "unknown/model", sampleProviders)).toBe(true);
  });
});

describe("inferMimeTypeFromName", () => {
  it("ignores Object.prototype keys like constructor", () => {
    expect(inferMimeTypeFromName("foo.constructor")).toBe("application/octet-stream");
    expect(inferMimeTypeFromName("foo.toString")).toBe("application/octet-stream");
    expect(inferMimeTypeFromName("photo.png")).toBe("image/png");
  });
});
