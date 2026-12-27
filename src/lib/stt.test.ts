import { describe, expect, it } from "vitest";
import { isSttConfigEqual } from "@/components/settings/SettingsPrimitives";
import type { SttConfig } from "@/types";

describe("isSttConfigEqual", () => {
  const base: SttConfig = {
    backend: "local_whisper",
    whisperBinary: "whisper-cli",
    model: "base",
    language: "auto",
    computeDevice: "cpu_ram",
    threads: 4,
  };

  it("treats identical configs and missing defaults as equal", () => {
    expect(isSttConfigEqual(base, { ...base })).toBe(true);
    expect(
      isSttConfigEqual(base, {
        backend: "local_whisper",
        whisperBinary: "whisper-cli",
        model: "base",
        language: "auto",
      }),
    ).toBe(true);
  });

  it("detects computeDevice changes", () => {
    expect(
      isSttConfigEqual(base, { ...base, computeDevice: "gpu_vram" }),
    ).toBe(false);
  });

  it("detects CPU threads changes", () => {
    expect(isSttConfigEqual(base, { ...base, threads: 8 })).toBe(false);
  });
});
