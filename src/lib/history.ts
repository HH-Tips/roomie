import {
  getAttachmentFallbackSummary,
  MAX_PERSISTED_PREVIEW_CHARS,
  resolveMessageDisplay,
} from "@/lib/attachments";
import {
  DEFAULT_LANGUAGE,
  formatMessage,
  getTranslations,
  LOCALE_BY_LANGUAGE,
} from "@/lib/i18n";
import { ipc } from "@/lib/ipc";
import type {
  ChatMessage,
  ConfigOption,
  HarnessDescriptor,
  HistoryItem,
  Language,
  ToolCallRecord,
} from "@/types";

export const MAX_CONTEXT_HANDOFF_CHARS = 12000;
export const MAX_SINGLE_MESSAGE_CHARS = 3000;

export function nowTime(language: Language = DEFAULT_LANGUAGE): string {
  return new Date().toLocaleTimeString(LOCALE_BY_LANGUAGE[language], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

export type HistoryTimeGroup =
  | "pinned"
  | "today"
  | "yesterday"
  | "last7Days"
  | "older";

function extractTimestampFromSessionId(id: string): number | undefined {
  const match = id.match(/^session-(\d{10,})-/);
  if (!match) return undefined;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

export function classifyHistoryGroup(
  item: HistoryItem,
  nowMs: number = Date.now(),
): HistoryTimeGroup {
  if (!item.temporary && item.pinned) return "pinned";
  const ts =
    item.updatedAt ?? item.createdAt ?? extractTimestampFromSessionId(item.id);
  if (!ts) {
    return item.group === "Ieri" ? "yesterday" : "today";
  }
  const now = new Date(nowMs);
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  const oneDayMs = 24 * 60 * 60 * 1000;
  if (ts >= startOfToday) return "today";
  if (ts >= startOfToday - oneDayMs) return "yesterday";
  if (ts >= startOfToday - 7 * oneDayMs) return "last7Days";
  return "older";
}

export function createEmptySession(
  harnessId: string,
  cwd: string,
  language: Language = DEFAULT_LANGUAGE,
  options?: { temporary?: boolean; tempCwd?: string },
): HistoryItem {
  const { app } = getTranslations(language);
  const now = Date.now();
  const isTemporary = Boolean(options?.temporary);
  return {
    id: `session-${now}-${Math.random().toString(36).slice(2, 6)}`,
    group: "Oggi",
    title: isTemporary ? app.temporaryChatTitle : app.newSessionTitle,
    meta: formatMessage(app.newSessionMeta, { harness: harnessId }),
    harnessId,
    modelId: "",
    cwd,
    createdAt: now,
    updatedAt: now,
    ...(isTemporary ? { temporary: true } : {}),
    ...(isTemporary && options?.tempCwd ? { tempCwd: options.tempCwd } : {}),
    configOptions: [],
    availableCommands: [],
    messages: [],
  };
}

export function summarizeTitle(
  text: string,
  language: Language = DEFAULT_LANGUAGE,
): string {
  const singleLine = text.replace(/\s+/g, " ").trim();
  if (!singleLine) return getTranslations(language).app.newSessionTitle;
  return singleLine.length > 44 ? `${singleLine.slice(0, 44)}…` : singleLine;
}

/**
 * Costruisce un estratto compatto dello storico conversazionale da iniettare
 * una sola volta quando si cambia harness o quando `session/resume` fallisce.
 */
export function buildConversationContextHint(
  messages: ChatMessage[],
): string | null {
  const usable = messages
    .filter((m) => !m.streaming && !m.error)
    .map((m) => {
      const display = resolveMessageDisplay(m);
      const summary = getAttachmentFallbackSummary(
        display.attachments,
        "Attachments",
      );
      const combined = [display.text.trim(), summary]
        .filter(Boolean)
        .join("\n");
      return { role: m.role, body: combined };
    })
    .filter((m) => m.body.length > 0);
  if (usable.length === 0) return null;

  const chunks: string[] = [];
  let totalChars = 0;

  for (let i = usable.length - 1; i >= 0; i -= 1) {
    const m = usable[i];
    const roleLabel = m.role === "user" ? "User" : "Assistant";
    let body = m.body;
    if (body.length > MAX_SINGLE_MESSAGE_CHARS) {
      body = `${body.slice(0, MAX_SINGLE_MESSAGE_CHARS)}\n[...truncated...]`;
    }
    const entry = `${roleLabel}: ${body}`;
    if (
      totalChars + entry.length > MAX_CONTEXT_HANDOFF_CHARS &&
      chunks.length > 0
    ) {
      break;
    }
    chunks.push(entry);
    totalChars += entry.length;
  }

  chunks.reverse();
  return [
    "[Previous conversation context from roomie — this session was restored on a new session or different harness. Continue seamlessly from here:]",
    "",
    chunks.join("\n\n"),
    "",
    "[End of previous context]",
  ].join("\n");
}

export function findLastStreamingIndex(messages: ChatMessage[]): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "assistant" && messages[i].streaming) {
      return i;
    }
  }
  return -1;
}

export function upsertToolCall(
  list: ToolCallRecord[] | undefined,
  incoming: ToolCallRecord,
): ToolCallRecord[] {
  const current = list ?? [];
  const idx = current.findIndex((t) => t.toolCallId === incoming.toolCallId);
  if (idx === -1) {
    return [...current, incoming];
  }
  const prev = current[idx];
  const merged: ToolCallRecord = {
    ...prev,
    ...incoming,
    command: incoming.command ?? prev.command,
    output: incoming.output ?? prev.output,
    diff: incoming.diff ?? prev.diff,
  };
  return current.map((t, i) => (i === idx ? merged : t));
}

export function isModelOption(opt: ConfigOption): boolean {
  return opt.category === "model" || opt.id === "model";
}

export function extractModelId(options: ConfigOption[]): string | undefined {
  const modelOpt = options.find(isModelOption);
  return modelOpt?.currentValue || undefined;
}

export async function applyPreferredConfigOptions(
  harnessId: string,
  sessionId: string,
  options: ConfigOption[],
  preferredByOptionId: Record<string, string>,
  fallbackModelIds: Array<string | undefined>,
): Promise<{ options: ConfigOption[]; modelId: string | undefined }> {
  let nextOptions = options;

  // 1) Applica prima il modello (alcuni harness resettano o cambiano il reasoning quando cambia modello).
  const modelOpt = nextOptions.find(isModelOption);
  if (modelOpt) {
    const modelCandidates = [
      preferredByOptionId[modelOpt.id],
      ...fallbackModelIds,
    ];
    const desiredModel = modelCandidates.find(
      (id): id is string =>
        Boolean(id) && modelOpt.options.some((choice) => choice.value === id),
    );
    if (desiredModel && desiredModel !== modelOpt.currentValue) {
      try {
        await ipc.setAcpConfigOption(
          harnessId,
          sessionId,
          modelOpt.id,
          desiredModel,
        );
        nextOptions = nextOptions.map((opt) =>
          opt.id === modelOpt.id ? { ...opt, currentValue: desiredModel } : opt,
        );
      } catch {
        // Mantiene il valore restituito dall'harness se rifiutato.
      }
    }
  }

  // 2) Poi applica le altre opzioni salvate (es. reasoning / thought_level / mode).
  for (const opt of nextOptions) {
    if (isModelOption(opt)) continue;
    const desired = preferredByOptionId[opt.id];
    if (
      desired &&
      desired !== opt.currentValue &&
      opt.options.some((choice) => choice.value === desired)
    ) {
      try {
        await ipc.setAcpConfigOption(harnessId, sessionId, opt.id, desired);
        nextOptions = nextOptions.map((curr) =>
          curr.id === opt.id ? { ...curr, currentValue: desired } : curr,
        );
      } catch {
        // Mantiene il valore restituito dall'harness se rifiutato.
      }
    }
  }

  return { options: nextOptions, modelId: extractModelId(nextOptions) };
}

export function configOptionsToMap(
  options: ConfigOption[],
): Record<string, string> {
  const map: Record<string, string> = {};
  for (const opt of options) {
    if (opt.id && opt.currentValue) {
      map[opt.id] = opt.currentValue;
    }
  }
  return map;
}

export function sortHarnessesByOrder(
  list: HarnessDescriptor[],
  order: string[] | undefined,
): HarnessDescriptor[] {
  if (!order || order.length === 0) return list;
  const rank = new Map<string, number>();
  order.forEach((id, idx) => {
    if (!rank.has(id)) rank.set(id, idx);
  });
  return [...list].sort((a, b) => {
    const ra = rank.get(a.id);
    const rb = rank.get(b.id);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return a.priority - b.priority;
  });
}

function sanitizeMessageForPersistence(
  msg: HistoryItem["messages"][number],
): HistoryItem["messages"][number] {
  return {
    ...msg,
    streaming: false,
    loadingLabel: undefined,
    ...(msg.planProposal && msg.planProposal.status === "pending"
      ? {
          planProposal: {
            ...msg.planProposal,
            status: "rejected" as const,
          },
        }
      : {}),
    ...(msg.attachments && msg.attachments.length > 0
      ? {
          attachments: msg.attachments.map((att) => {
            if (typeof att === "string") return att;
            if (
              att.previewDataUrl &&
              att.previewDataUrl.length > MAX_PERSISTED_PREVIEW_CHARS
            ) {
              const { previewDataUrl: _drop, ...rest } = att;
              return rest;
            }
            return att;
          }),
        }
      : {}),
  };
}

export function sanitizeHistoryForPersistence(
  items: HistoryItem[],
): HistoryItem[] {
  return items
    .filter((item) => !item.temporary && item.messages.length > 0)
    .map((item) => {
      const { temporary: _temporary, tempCwd: _tempCwd, ...persistedItem } = item;
      return {
        ...persistedItem,
        isRunning: false,
        // Non persistere snapshot di configOptions (es. elenco modelli): vanno sempre
        // letti live dall'harness ACP per evitare voci obsolete dopo modifiche a config/provider.
        configOptions: undefined,
        messages: item.messages.map(sanitizeMessageForPersistence),
      };
    });
}

export function sanitizeTempHistoryForPersistence(
  items: HistoryItem[],
): HistoryItem[] {
  return items
    .filter((item) => Boolean(item.temporary) && item.messages.length > 0)
    .map((item) => ({
      ...item,
      temporary: true,
      pinned: false,
      isRunning: false,
      configOptions: undefined,
      messages: item.messages.map(sanitizeMessageForPersistence),
    }));
}

/**
 * Confronta solo i metadati di sessione renderizzati da `WorkspaceSidebar`,
 * evitando re-render dell'intera sidebar durante i delta streaming dei messaggi.
 */
export function areSidebarHistorySnapshotsEqual(
  prev: HistoryItem[],
  next: HistoryItem[],
): boolean {
  if (prev === next) return true;
  if (prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i += 1) {
    const a = prev[i];
    const b = next[i];
    if (
      a.id !== b.id ||
      a.title !== b.title ||
      a.meta !== b.meta ||
      a.harnessId !== b.harnessId ||
      a.modelId !== b.modelId ||
      a.cwd !== b.cwd ||
      a.group !== b.group ||
      Boolean(a.unread) !== Boolean(b.unread) ||
      Boolean(a.disconnected) !== Boolean(b.disconnected) ||
      Boolean(a.pinned) !== Boolean(b.pinned) ||
      Boolean(a.temporary) !== Boolean(b.temporary) ||
      Boolean(a.isRunning) !== Boolean(b.isRunning) ||
      a.createdAt !== b.createdAt ||
      a.updatedAt !== b.updatedAt ||
      a.messages.length !== b.messages.length ||
      a.acpSessionIds?.[a.harnessId] !== b.acpSessionIds?.[b.harnessId]
    ) {
      return false;
    }
  }
  return true;
}
