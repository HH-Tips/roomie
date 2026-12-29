import { describe, expect, it } from "vitest";
import { MAX_PERSISTED_PREVIEW_CHARS } from "@/lib/attachments";
import {
  areSidebarHistorySnapshotsEqual,
  buildConversationContextHint,
  classifyHistoryGroup,
  createEmptySession,
  sanitizeHistoryForPersistence,
  sanitizeTempHistoryForPersistence,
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

  it("classifies history items into pinned and time buckets", () => {
    const now = new Date(2026, 11, 26, 12, 0, 0).getTime();
    const day = 24 * 60 * 60 * 1000;
    const base: HistoryItem = {
      id: "s-1",
      group: "Oggi",
      title: "Chat",
      meta: "",
      harnessId: "opencode",
      modelId: "",
      cwd: "/tmp",
      messages: [],
    };
    expect(classifyHistoryGroup({ ...base, pinned: true, updatedAt: now - 30 * day }, now)).toBe("pinned");
    expect(classifyHistoryGroup({ ...base, updatedAt: now - 60_000 }, now)).toBe("today");
    expect(classifyHistoryGroup({ ...base, updatedAt: now - day }, now)).toBe("yesterday");
    expect(classifyHistoryGroup({ ...base, updatedAt: now - 4 * day }, now)).toBe("last7Days");
    expect(classifyHistoryGroup({ ...base, updatedAt: now - 14 * day }, now)).toBe("older");
    expect(classifyHistoryGroup({ ...base, temporary: true, pinned: true, updatedAt: now }, now)).toBe("today");
  });

  it("separates regular and temporary chats for persistence and preserves tempCwd", () => {
    const temp = createEmptySession("opencode", "/tmp/roomie-temp/chat-abcd", "en", {
      temporary: true,
      tempCwd: "/tmp/roomie-temp/chat-abcd",
    });
    expect(temp.temporary).toBe(true);
    expect(temp.tempCwd).toBe("/tmp/roomie-temp/chat-abcd");
    expect(temp.cwd).toBe("/tmp/roomie-temp/chat-abcd");
    expect(temp.title).toBe("Temporary chat");

    const persistent: HistoryItem = {
      ...createEmptySession("opencode", "/home/user/project", "en"),
      id: "persist-1",
      messages: [{ id: "m1", role: "user", content: "keep me", timestamp: "10:00" }],
    };
    const tempWithMsg: HistoryItem = {
      ...temp,
      pinned: true,
      isRunning: true,
      messages: [
        {
          id: "m2",
          role: "user",
          content: "temp msg",
          timestamp: "10:01",
          streaming: true,
          loadingLabel: "working",
        },
      ],
    };
    const regularSanitized = sanitizeHistoryForPersistence([persistent, tempWithMsg]);
    expect(regularSanitized).toHaveLength(1);
    expect(regularSanitized[0].id).toBe("persist-1");
    expect("temporary" in regularSanitized[0]).toBe(false);
    expect("tempCwd" in regularSanitized[0]).toBe(false);

    const tempSanitized = sanitizeTempHistoryForPersistence([persistent, temp, tempWithMsg]);
    expect(tempSanitized).toHaveLength(1);
    expect(tempSanitized[0].id).toBe(temp.id);
    expect(tempSanitized[0].temporary).toBe(true);
    expect(tempSanitized[0].tempCwd).toBe("/tmp/roomie-temp/chat-abcd");
    expect(tempSanitized[0].pinned).toBe(false);
    expect(tempSanitized[0].isRunning).toBe(false);
    expect(tempSanitized[0].messages[0].streaming).toBe(false);
    expect(tempSanitized[0].messages[0].loadingLabel).toBeUndefined();
  });

  it("compares sidebar history snapshots ignoring streaming message content deltas", () => {
    const base: HistoryItem[] = [
      {
        id: "s1",
        group: "Oggi",
        title: "Chat 1",
        meta: "opencode · 2",
        harnessId: "opencode",
        modelId: "qwen4",
        cwd: "/tmp",
        isRunning: true,
        acpSessionIds: { opencode: "acp-1" },
        messages: [
          { id: "u1", role: "user", content: "hi", timestamp: "10:00" },
          { id: "a1", role: "assistant", content: "hello", timestamp: "10:00", streaming: true },
        ],
      },
    ];
    const withContentDelta: HistoryItem[] = [
      {
        ...base[0],
        messages: [
          base[0].messages[0],
          {
            ...base[0].messages[1],
            content: "hello world streaming...",
            thought: "thinking more...",
          },
        ],
      },
    ];
    expect(areSidebarHistorySnapshotsEqual(base, withContentDelta)).toBe(true);

    expect(
      areSidebarHistorySnapshotsEqual(base, [{ ...base[0], title: "Renamed" }]),
    ).toBe(false);
    expect(
      areSidebarHistorySnapshotsEqual(base, [{ ...base[0], isRunning: false }]),
    ).toBe(false);
    expect(
      areSidebarHistorySnapshotsEqual(base, [{ ...base[0], unread: true }]),
    ).toBe(false);
    expect(
      areSidebarHistorySnapshotsEqual(base, [{ ...base[0], pinned: true }]),
    ).toBe(false);
    expect(
      areSidebarHistorySnapshotsEqual(base, [
        {
          ...base[0],
          messages: [
            ...base[0].messages,
            { id: "a2", role: "assistant", content: "next", timestamp: "10:01" },
          ],
        },
      ]),
    ).toBe(false);
  });
});
