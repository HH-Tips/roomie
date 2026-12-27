import { resolveMessageDisplay } from "@/lib/attachments";
import { stripMascotEmotionTokens } from "@/lib/mascotEmotion";
import type { HistoryItem, Language } from "@/types";

function buildFence(content: string): string {
  let maxRun = 2;
  const matches = content.match(/`+/g);
  if (matches) {
    for (const m of matches) {
      if (m.length > maxRun) maxRun = m.length;
    }
  }
  return "`".repeat(maxRun + 1);
}

export function exportThreadToMarkdown(
  thread: HistoryItem,
  language: Language = "en",
): string {
  const isIt = language === "it";
  const lines: string[] = [];
  lines.push(`# ${thread.title}`);
  lines.push("");
  lines.push(`- **Harness:** \`${thread.harnessId}\``);
  if (thread.modelId) {
    lines.push(`- **Model:** \`${thread.modelId}\``);
  }
  if (thread.cwd) {
    lines.push(`- **cwd:** \`${thread.cwd}\``);
  }
  lines.push("");
  lines.push("---");
  lines.push("");

  for (const msg of thread.messages) {
    const speaker = msg.role === "user" ? (isIt ? "Tu" : "User") : "Assistant";
    lines.push(`## ${speaker}`);
    if (msg.timestamp) {
      lines.push(`*${msg.timestamp}*`);
      lines.push("");
    }

    const display = resolveMessageDisplay(msg);
    if (display.attachments.length > 0) {
      const names = display.attachments.map((att) => `\`${att.name}\``).join(", ");
      lines.push(`**${isIt ? "Allegati" : "Attachments"}:** ${names}`);
      lines.push("");
    }

    if (msg.thought?.trim()) {
      lines.push("<details>");
      lines.push(`<summary>${isIt ? "Ragionamento" : "Reasoning"}</summary>`);
      lines.push("");
      lines.push(msg.thought.trim());
      lines.push("");
      lines.push("</details>");
      lines.push("");
    }

    if (msg.toolCalls && msg.toolCalls.length > 0) {
      for (const tc of msg.toolCalls) {
        lines.push(`### Tool: ${tc.title} (${tc.status})`);
        if (tc.command) {
          const fence = buildFence(tc.command);
          lines.push(`${fence}sh`);
          lines.push(tc.command);
          lines.push(fence);
        }
        if (tc.output?.trim()) {
          const out = tc.output.trim();
          const fence = buildFence(out);
          lines.push(fence);
          lines.push(out);
          lines.push(fence);
        }
        if (tc.diff?.unified?.trim()) {
          const diff = tc.diff.unified.trim();
          const fence = buildFence(diff);
          lines.push(`**Diff:** \`${tc.diff.path}\``);
          lines.push(`${fence}diff`);
          lines.push(diff);
          lines.push(fence);
        }
        lines.push("");
      }
    }

    const cleanText = stripMascotEmotionTokens(display.text).trim();
    if (cleanText) {
      lines.push(cleanText);
      lines.push("");
    }
    if (msg.error) {
      lines.push(`> **Error:** ${msg.error}`);
      lines.push("");
    }
    lines.push("---");
    lines.push("");
  }

  return lines.join("\n").trimEnd() + "\n";
}

export function suggestMarkdownFilename(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return `${slug || "roomie-chat"}.md`;
}

export function downloadMarkdownFile(filename: string, markdown: string): void {
  const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
