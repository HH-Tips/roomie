import { describe, expect, it } from "vitest";
import {
  exportThreadToMarkdown,
  suggestMarkdownFilename,
} from "@/lib/exportMarkdown";
import type { HistoryItem } from "@/types";

describe("exportMarkdown helpers", () => {
  it("exports metadata, reasoning, tool diffs, and strips emotion tokens", () => {
    const thread: HistoryItem = {
      id: "session-1",
      group: "Oggi",
      title: "Fix Login Bug",
      meta: "opencode · 2",
      harnessId: "opencode",
      modelId: "gpt-5",
      cwd: "/home/user/app",
      messages: [
        {
          id: "m1",
          role: "user",
          content: "Please check login",
          timestamp: "You · 10:00",
        },
        {
          id: "m2",
          role: "assistant",
          content: "Done! :happy:",
          thought: "Inspected auth.ts",
          timestamp: "gpt-5 · 10:01",
          toolCalls: [
            {
              toolCallId: "tc-1",
              title: "Patch auth.ts",
              kind: "edit",
              status: "completed",
              diff: {
                path: "src/auth.ts",
                unified: "@@ -1 +1 @@\n-old\n+new",
              },
            },
          ],
        },
      ],
    };

    const md = exportThreadToMarkdown(thread, "en");
    expect(md).toContain("# Fix Login Bug");
    expect(md).toContain("`opencode`");
    expect(md).toContain("`gpt-5`");
    expect(md).toContain("Inspected auth.ts");
    expect(md).toContain("```diff");
    expect(md).toContain("Done!");
    expect(md).not.toContain(":happy:");
  });

  it("generates safe markdown filenames", () => {
    expect(suggestMarkdownFilename("Fix Login Bug!")).toBe("fix-login-bug.md");
    expect(suggestMarkdownFilename("   ")).toBe("roomie-chat.md");
  });

  it("uses dynamic fence length longer than embedded backtick runs", () => {
    const thread: HistoryItem = {
      id: "session-fence",
      group: "Oggi",
      title: "Fence Test",
      meta: "opencode · 1",
      harnessId: "opencode",
      modelId: "gpt-5",
      cwd: "/home/user/app",
      messages: [
        {
          id: "m1",
          role: "assistant",
          content: "Check output",
          timestamp: "gpt-5 · 10:00",
          toolCalls: [
            {
              toolCallId: "tc-fence",
              title: "Dump markdown",
              kind: "execute",
              status: "completed",
              output: "```md\nhello\n```",
            },
          ],
        },
      ],
    };

    const md = exportThreadToMarkdown(thread, "en");
    expect(md).toContain("````\n```md\nhello\n```\n````");
  });
});
