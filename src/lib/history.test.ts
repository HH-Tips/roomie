import { describe, expect, it } from "vitest";
import { MAX_PERSISTED_PREVIEW_CHARS } from "@/lib/attachments";
import {
  buildConversationContextHint,
  sanitizeHistoryForPersistence,
  sortHarnessesByOrder,
  summarizeTitle,
} from "@/lib/history";
import type { HarnessDescriptor, HistoryItem } from "@/types";

function makeHarness(id: string, priority: number): HarnessDescriptor {
  return {
    id,
    displayName: id,
    priority,
    command: id,
    args: [],
    supportsCustomModels: false,
    state: "stopped",
    available: true,
    capabilities: {
      protocolVersion: 1,
      supportsImages: false,
      supportsMcpHttp: false,
      session: {
        loadSession: false,
        resume: false,
        list: false,
        close: false,
        delete: false,
        title: false,
        fork: false,
      },
      authMethods: [],
    },
  };
}

describe("history helpers", () => {
  it("drops empty sessions, clears transient flags, configOptions, and oversized previews", () => {
    const oversized = `data:image/png;base64,${"a".repeat(MAX_PERSISTED_PREVIEW_CHARS + 10)}`;
    const small = "data:image/png;base64,tiny";
    const items: HistoryItem[] = [
      {
        id: "empty",
        group: "Oggi",
        title: "Empty",
        meta: "",
        harnessId: "opencode",
        modelId: "",
        cwd: "/tmp",
        messages: [],
      },
      {
        id: "full",
        group: "Oggi",
        title: "Full",
        meta: "",
        harnessId: "opencode",
        modelId: "m1",
        cwd: "/tmp",
        isRunning: true,
        configOptions: [
          {
            id: "model",
            label: "Model",
            category: "model",
            currentValue: "m1",
            options: [],
          },
        ],
        messages: [
          {
            id: "m1",
            role: "assistant",
            content: "hi",
            timestamp: "10:00",
            streaming: true,
            loadingLabel: "thinking",
            attachments: [
              { id: "a1", name: "big.png", kind: "image", previewDataUrl: oversized },
              { id: "a2", name: "ok.png", kind: "image", previewDataUrl: small },
            ],
          },
        ],
      },
    ];

    const sanitized = sanitizeHistoryForPersistence(items);
    expect(sanitized).toHaveLength(1);
    expect(sanitized[0].isRunning).toBe(false);
    expect(sanitized[0].configOptions).toBeUndefined();
    expect(sanitized[0].messages[0].streaming).toBe(false);
    expect(sanitized[0].messages[0].loadingLabel).toBeUndefined();
    const atts = sanitized[0].messages[0].attachments ?? [];
    expect((atts[0] as { previewDataUrl?: string }).previewDataUrl).toBeUndefined();
    expect((atts[1] as { previewDataUrl?: string }).previewDataUrl).toBe(small);
  });

  it("sorts harnesses by configured order with priority fallback", () => {
    const list = [
      makeHarness("codex", 3),
      makeHarness("opencode", 1),
      makeHarness("agy", 2),
    ];
    expect(sortHarnessesByOrder(list, ["codex"]).map((h) => h.id)).toEqual([
      "codex",
      "opencode",
      "agy",
    ]);
  });

  it("summarizes titles and builds conversation context hints", () => {
    expect(summarizeTitle("  hello   world  ")).toBe("hello world");
    expect(summarizeTitle("x".repeat(60)).length).toBe(45);
    const hint = buildConversationContextHint([
      { id: "1", role: "user", content: "Ping", timestamp: "10:00" },
      { id: "2", role: "assistant", content: "Pong", timestamp: "10:00" },
      { id: "3", role: "assistant", content: "wip", timestamp: "10:01", streaming: true },
    ]);
    expect(hint).toContain("User: Ping");
    expect(hint).toContain("Assistant: Pong");
    expect(hint).not.toContain("wip");
  });
});
