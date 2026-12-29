import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type FormEvent,
  type MutableRefObject,
  type RefObject,
  type SetStateAction,
} from "react";
import type { BitMascotEmotion } from "@/components/BitMascot";
import {
  createImageThumbnailDataUrl,
  MAX_PERSISTED_PREVIEW_CHARS,
} from "@/lib/attachments";
import { normalizeBulletsForMarkdown } from "@/lib/composerList";
import {
  applyPreferredConfigOptions,
  buildConversationContextHint,
  configOptionsToMap,
  createEmptySession,
  extractModelId,
  findLastStreamingIndex,
  isModelOption,
  nowTime,
  summarizeTitle,
  upsertToolCall,
} from "@/lib/history";
import { formatMessage, getTranslations } from "@/lib/i18n";
import { formatIpcError, ipc } from "@/lib/ipc";
import { extractLastMascotEmotion } from "@/lib/mascotEmotion";
import {
  buildOrchestratorModeOptions,
  formatOrchestratorPairLabel,
  formatShortModel,
  isOrchestratorConfigured,
  ORCHESTRATOR_MODE_OPTION_ID,
} from "@/lib/orchestrator";
import type {
  AttachedFileItem,
  AvailableCommand,
  BootstrapCheckResult,
  ChatMessage,
  ConfigOption,
  ContentBlock,
  CreateSessionResponse,
  DrawerSettings,
  DrawerState,
  DrawerTab,
  HarnessDescriptor,
  HistoryItem,
  Language,
  MessageAttachment,
  OrchestratorConfig,
  OrchestratorMode,
  PathMatch,
  PermissionDecision,
  QueuedPrompt,
  ReplyQuote,
  UserQuestionResponse,
} from "@/types";
import { ORCHESTRATOR_HARNESS_ID } from "@/types";

export interface HarnessConfigSnapshot {
  modelId: string;
  configOptions: ConfigOption[];
  availableCommands: AvailableCommand[];
}

interface UseAcpSessionsParams {
  tauriConnected: boolean;
  historyHydratedRef: MutableRefObject<boolean>;
  historyRef: MutableRefObject<HistoryItem[]>;
  harnessesRef: MutableRefObject<HarnessDescriptor[]>;
  latestSettingsRef: MutableRefObject<DrawerSettings>;
  orchestratorConfig: OrchestratorConfig;
  orchestratorConfigRef: MutableRefObject<OrchestratorConfig>;
  onUpdateOrchestratorConfig: (next: OrchestratorConfig) => Promise<void>;
  onOpenOrchestratorConfig: () => void;
  languageRef: MutableRefObject<Language>;
  defaultCwdRef: MutableRefObject<string>;
  settings: DrawerSettings;
  setSettings: Dispatch<SetStateAction<DrawerSettings>>;
  setDrawerState: Dispatch<SetStateAction<DrawerState>>;
  setHarnesses: Dispatch<SetStateAction<HarnessDescriptor[]>>;
  history: HistoryItem[];
  setHistory: Dispatch<SetStateAction<HistoryItem[]>>;
  activeHistoryId: string;
  setActiveHistoryId: Dispatch<SetStateAction<string>>;
  activeThread: HistoryItem;
  activeHarness: HarnessDescriptor | undefined;
  orderedHarnesses: HarnessDescriptor[];
  composerText: string;
  setComposerText: Dispatch<SetStateAction<string>>;
  attachments: AttachedFileItem[];
  setAttachments: Dispatch<SetStateAction<AttachedFileItem[]>>;
  replyTarget: ReplyQuote | null;
  setReplyTarget: Dispatch<SetStateAction<ReplyQuote | null>>;
  setPathSuggestions: Dispatch<SetStateAction<PathMatch[]>>;
  isCompactViewport: boolean;
  setSidebarOpen: Dispatch<SetStateAction<boolean>>;
  setActiveTab: Dispatch<SetStateAction<DrawerTab>>;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  isPinnedToBottomRef: MutableRefObject<boolean>;
  setShowScrollToBottom: Dispatch<SetStateAction<boolean>>;
  scrollStateByThreadRef: MutableRefObject<
    Record<string, { scrollTop: number; pinnedToBottom: boolean }>
  >;
  setVisibleMsgCountByThread: Dispatch<SetStateAction<Record<string, number>>>;
  setStatusNotice: Dispatch<SetStateAction<string | null>>;
  flashNotice: (msg: string) => void;
  drawerOpenRef?: MutableRefObject<boolean>;
}

export function useAcpSessions({
  tauriConnected,
  historyHydratedRef,
  historyRef,
  harnessesRef,
  latestSettingsRef,
  orchestratorConfig: _orchestratorConfig,
  orchestratorConfigRef,
  onUpdateOrchestratorConfig,
  onOpenOrchestratorConfig,
  languageRef,
  defaultCwdRef,
  settings,
  setSettings,
  setDrawerState,
  setHarnesses,
  history,
  setHistory,
  activeHistoryId,
  setActiveHistoryId,
  activeThread,
  activeHarness,
  orderedHarnesses,
  composerText,
  setComposerText,
  attachments,
  setAttachments,
  replyTarget,
  setReplyTarget,
  setPathSuggestions,
  isCompactViewport,
  setSidebarOpen,
  setActiveTab,
  inputRef,
  isPinnedToBottomRef,
  setShowScrollToBottom,
  scrollStateByThreadRef,
  setVisibleMsgCountByThread,
  setStatusNotice,
  flashNotice,
  drawerOpenRef,
}: UseAcpSessionsParams) {
  const activeHistoryIdRef = useRef(activeHistoryId);
  useEffect(() => {
    activeHistoryIdRef.current = activeHistoryId;
  }, [activeHistoryId]);
  const [isPreconnecting, setIsPreconnecting] = useState(false);
  const [queuedPromptsByThread, setQueuedPromptsByThread] = useState<
    Record<string, QueuedPrompt[]>
  >({});
  const queuedPromptsByThreadRef = useRef<Record<string, QueuedPrompt[]>>({});
  queuedPromptsByThreadRef.current = queuedPromptsByThread;
  const [opencodeBootstrapCheck, setOpencodeBootstrapCheck] =
    useState<BootstrapCheckResult | null>(null);
  const [recentCompletedByThread, setRecentCompletedByThread] = useState<
    Record<string, boolean>
  >({});
  const [recentErrorByThread, setRecentErrorByThread] = useState<
    Record<string, boolean>
  >({});
  const [activeEmotionByThread, setActiveEmotionByThread] = useState<
    Record<string, BitMascotEmotion>
  >({});

  const completedTimerRef = useRef<number | null>(null);
  const completedTimersByThreadRef = useRef<Record<string, number>>({});
  const errorTimersByThreadRef = useRef<Record<string, number>>({});
  const emotionTimersByThreadRef = useRef<Record<string, number>>({});
  const reconnectAttemptsRef = useRef<Record<string, number>>({});
  const reconnectTimersRef = useRef<Record<string, number>>({});
  const lastHarnessConfigRef = useRef<Record<string, HarnessConfigSnapshot>>({});
  const acpSessionIdsRef = useRef<Record<string, string>>({});
  const liveToThreadRef = useRef<Record<string, string>>({});
  const pendingAvailableCommandsRef = useRef<Record<string, AvailableCommand[]>>({});
  const preconnectAttemptedRef = useRef<Set<string>>(new Set());
  const creatingTempChatRef = useRef(false);
  const orchestratorRunningThreadsRef = useRef<Set<string>>(new Set());
  const pendingSessionPromisesRef = useRef<
    Record<string, Promise<CreateSessionResponse>>
  >({});
  const submitPromptRef = useRef<
    | ((override?: {
        text?: string;
        attachments?: AttachedFileItem[];
        targetThreadId?: string;
        replyTo?: ReplyQuote | null;
        skipComposerReset?: boolean;
      }) => void)
    | null
  >(null);

  const clearCompletedGlobalTimer = () => {
    if (completedTimerRef.current !== null) {
      window.clearTimeout(completedTimerRef.current);
      completedTimerRef.current = null;
    }
  };

  useEffect(() => {
    if (!tauriConnected) return;

    let mounted = true;
    let unlistenStream: (() => void) | undefined;
    let unlistenAdaptersRestarted: (() => void) | undefined;

    const pendingDeltas = new Map<string, { text: string; thought: string }>();
    let flushRafId: number | null = null;
    let flushTimerId: number | null = null;

    const cancelScheduledFlush = () => {
      if (flushRafId !== null) {
        window.cancelAnimationFrame(flushRafId);
        flushRafId = null;
      }
      if (flushTimerId !== null) {
        window.clearTimeout(flushTimerId);
        flushTimerId = null;
      }
    };

    const applyDeltaEntry = (
      item: HistoryItem,
      textDelta: string,
      thoughtDelta: string,
    ): HistoryItem => {
      const streamIdx = findLastStreamingIndex(item.messages);
      if (streamIdx === -1) return item;
      let messages = item.messages;
      let activeIdx = streamIdx;

      if (thoughtDelta) {
        messages = messages.map((m, idx) =>
          idx === activeIdx
            ? {
                ...m,
                retryStatus: undefined,
                thought: `${m.thought ?? ""}${thoughtDelta}`,
              }
            : m,
        );
      }

      if (textDelta) {
        const current = messages[activeIdx];
        const hasContent = current.content.trim().length > 0;
        if (hasContent && Boolean(current.toolCallsAfterText)) {
          if (textDelta.trim().length > 0) {
            const finalized = messages.map((m, idx) =>
              idx === activeIdx
                ? {
                    ...m,
                    streaming: false,
                    loadingLabel: undefined,
                    retryStatus: undefined,
                  }
                : m,
            );
            const nextMsg: ChatMessage = {
              id: `a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              role: "assistant",
              content: textDelta.replace(/^\n+/, ""),
              timestamp: `${current.agentModelId || item.modelId || item.harnessId} · ${nowTime(languageRef.current)}`,
              streaming: true,
              ...(current.agentRole ? { agentRole: current.agentRole } : {}),
              ...(current.agentPhase ? { agentPhase: current.agentPhase } : {}),
              ...(current.agentHarnessId
                ? { agentHarnessId: current.agentHarnessId }
                : {}),
              ...(current.agentModelId
                ? { agentModelId: current.agentModelId }
                : {}),
              ...(current.agentIteration !== undefined
                ? { agentIteration: current.agentIteration }
                : {}),
            };
            messages = [...finalized, nextMsg];
            return {
              ...item,
              meta: formatMessage(
                getTranslations(languageRef.current).app.messagesCountMeta,
                { harness: item.harnessId, count: messages.length },
              ),
              messages,
            };
          }
        } else {
          messages = messages.map((m, idx) =>
            idx === activeIdx
              ? {
                  ...m,
                  loadingLabel: undefined,
                  retryStatus: undefined,
                  content: `${m.content}${textDelta}`,
                }
              : m,
          );
        }
      }

      return messages === item.messages ? item : { ...item, messages };
    };

    const flushPendingDeltas = (onlyThreadId?: string) => {
      if (pendingDeltas.size === 0) return;
      const batch: Array<[string, { text: string; thought: string }]> = [];
      if (onlyThreadId !== undefined) {
        const entry = pendingDeltas.get(onlyThreadId);
        if (!entry) return;
        pendingDeltas.delete(onlyThreadId);
        batch.push([onlyThreadId, entry]);
      } else {
        for (const pair of pendingDeltas.entries()) {
          batch.push(pair);
        }
        pendingDeltas.clear();
        cancelScheduledFlush();
      }
      if (!mounted || batch.length === 0) return;

      for (const [tid, entry] of batch) {
        if (!entry.text || !entry.text.includes(":")) continue;
        const targetThread = historyRef.current.find((h) => h.id === tid);
        if (!targetThread) continue;
        const idx = findLastStreamingIndex(targetThread.messages);
        const isSplittingAfterToolCall =
          idx !== -1 &&
          targetThread.messages[idx].content.trim().length > 0 &&
          Boolean(targetThread.messages[idx].toolCallsAfterText);
        const currentText =
          idx !== -1 && !isSplittingAfterToolCall
            ? `${targetThread.messages[idx].content}${entry.text}`
            : entry.text;
        const detected = extractLastMascotEmotion(currentText);
        if (detected) {
          if (emotionTimersByThreadRef.current[tid] !== undefined) {
            window.clearTimeout(emotionTimersByThreadRef.current[tid]);
          }
          setActiveEmotionByThread((prev) =>
            prev[tid] === detected ? prev : { ...prev, [tid]: detected },
          );
          emotionTimersByThreadRef.current[tid] = window.setTimeout(() => {
            delete emotionTimersByThreadRef.current[tid];
            setActiveEmotionByThread((prev) => {
              if (!(tid in prev)) return prev;
              const next = { ...prev };
              delete next[tid];
              return next;
            });
          }, 5000);
        }
      }

      const batchMap = new Map(batch);
      setHistory((prev) => {
        let changed = false;
        const next = prev.map((item) => {
          const entry = batchMap.get(item.id);
          if (!entry) return item;
          const updated = applyDeltaEntry(item, entry.text, entry.thought);
          if (updated !== item) changed = true;
          return updated;
        });
        return changed ? next : prev;
      });
    };

    const scheduleDeltaFlush = () => {
      if (flushRafId !== null || flushTimerId !== null) return;
      if (typeof document !== "undefined" && document.hidden) {
        flushTimerId = window.setTimeout(() => {
          flushTimerId = null;
          flushPendingDeltas();
        }, 32);
        return;
      }
      flushRafId = window.requestAnimationFrame(() => {
        flushRafId = null;
        flushPendingDeltas();
      });
    };

    ipc
      .onAcpStream((event) => {
        if (!mounted) return;

        if (event.kind === "adapter_state_changed") {
          if (event.state === "disconnected") {
            flushPendingDeltas();
          }
          setHarnesses((prev) =>
            prev.map((h) =>
              h.id === event.harnessId ? { ...h, state: event.state } : h,
            ),
          );
          if (event.state === "connected") {
            setHistory((prev) =>
              prev.some((item) => item.harnessId === event.harnessId && item.disconnected)
                ? prev.map((item) =>
                    item.harnessId === event.harnessId && item.disconnected
                      ? { ...item, disconnected: false }
                      : item,
                  )
                : prev,
            );
            reconnectAttemptsRef.current[event.harnessId] = 0;
            const pending = reconnectTimersRef.current[event.harnessId];
            if (pending !== undefined) {
              window.clearTimeout(pending);
              delete reconnectTimersRef.current[event.harnessId];
            }
          } else if (event.state === "disconnected") {
            const disconnectedThreadIds = new Set(
              historyRef.current
                .filter((item) => item.harnessId === event.harnessId)
                .map((item) => item.id),
            );
            for (const [sid, tid] of Object.entries(liveToThreadRef.current)) {
              if (disconnectedThreadIds.has(tid)) {
                delete liveToThreadRef.current[sid];
              }
            }
            setHistory((prev) =>
              prev.some(
                (item) =>
                  item.harnessId === event.harnessId &&
                  (!item.disconnected ||
                    item.isRunning ||
                    item.messages.some((m) => m.streaming || m.loadingLabel)),
              )
                ? prev.map((item) =>
                    item.harnessId === event.harnessId
                      ? {
                          ...item,
                          disconnected: true,
                          isRunning: false,
                          messages: item.messages.some((m) => m.streaming || m.loadingLabel)
                            ? item.messages.map((m) =>
                                m.streaming || m.loadingLabel
                                  ? {
                                      ...m,
                                      streaming: false,
                                      loadingLabel: undefined,
                                      retryStatus: undefined,
                                    }
                                  : m,
                              )
                            : item.messages,
                        }
                      : item,
                  )
                : prev,
            );
            const harness = harnessesRef.current.find(
              (h) => h.id === event.harnessId,
            );
            const attempts = reconnectAttemptsRef.current[event.harnessId] ?? 0;
            const cwd =
              defaultCwdRef.current || latestSettingsRef.current.defaultCwd;
            const isDisabled = (
              latestSettingsRef.current.disabledHarnesses ?? []
            ).includes(event.harnessId);
            if (harness?.available && !isDisabled && cwd && attempts < 3) {
              reconnectAttemptsRef.current[event.harnessId] = attempts + 1;
              if (reconnectTimersRef.current[event.harnessId] !== undefined) {
                window.clearTimeout(
                  reconnectTimersRef.current[event.harnessId],
                );
              }
              reconnectTimersRef.current[event.harnessId] = window.setTimeout(
                () => {
                  delete reconnectTimersRef.current[event.harnessId];
                  if (!mounted) return;
                  void ipc
                    .initializeHarness(event.harnessId, cwd)
                    .then((updatedDesc) => {
                      if (!mounted) return;
                      reconnectAttemptsRef.current[updatedDesc.id] = 0;
                      setHarnesses((prev) =>
                        prev.map((h) =>
                          h.id === updatedDesc.id ? updatedDesc : h,
                        ),
                      );
                    })
                    .catch(() => undefined);
                },
                3000,
              );
            }
          }
          if (event.message) {
            setStatusNotice(event.message);
          }
          return;
        }

        if (event.kind === "available_commands_updated") {
          pendingAvailableCommandsRef.current[event.sessionId] = event.commands;
        }

        const threadId =
          event.kind === "permission_requested"
            ? liveToThreadRef.current[event.request.sessionId]
            : liveToThreadRef.current[event.sessionId];
        if (!threadId) return;

        if (event.kind === "session_text_delta") {
          const existing = pendingDeltas.get(threadId);
          if (existing) {
            existing.text += event.delta;
          } else {
            pendingDeltas.set(threadId, { text: event.delta, thought: "" });
          }
          scheduleDeltaFlush();
          return;
        }

        if (event.kind === "session_thought_delta") {
          const existing = pendingDeltas.get(threadId);
          if (existing) {
            existing.thought += event.delta;
          } else {
            pendingDeltas.set(threadId, { text: "", thought: event.delta });
          }
          scheduleDeltaFlush();
          return;
        }

        flushPendingDeltas(threadId);

        if (event.kind === "prompt_completed") {
          if (orchestratorRunningThreadsRef.current.has(threadId)) {
            return;
          }
          if (completedTimersByThreadRef.current[threadId] !== undefined) {
            window.clearTimeout(completedTimersByThreadRef.current[threadId]);
            delete completedTimersByThreadRef.current[threadId];
          }
          if (errorTimersByThreadRef.current[threadId] !== undefined) {
            window.clearTimeout(errorTimersByThreadRef.current[threadId]);
            delete errorTimersByThreadRef.current[threadId];
          }

          if (event.stopReason === "error") {
            setRecentCompletedByThread((prev) => {
              if (!prev[threadId]) return prev;
              const next = { ...prev };
              delete next[threadId];
              return next;
            });
            setRecentErrorByThread((prev) => ({ ...prev, [threadId]: true }));
            errorTimersByThreadRef.current[threadId] = window.setTimeout(() => {
              delete errorTimersByThreadRef.current[threadId];
              setRecentErrorByThread((prev) => {
                if (!prev[threadId]) return prev;
                const next = { ...prev };
                delete next[threadId];
                return next;
              });
            }, 4000);
          } else {
            setRecentErrorByThread((prev) => {
              if (!prev[threadId]) return prev;
              const next = { ...prev };
              delete next[threadId];
              return next;
            });

            const completedThread = historyRef.current.find(
              (h) => h.id === threadId,
            );
            const completedIdx = completedThread
              ? findLastStreamingIndex(completedThread.messages)
              : -1;
            const completedMessageEmotion =
              completedThread && completedIdx !== -1
                ? extractLastMascotEmotion(
                    completedThread.messages[completedIdx].content,
                  )
                : null;

            if (completedMessageEmotion) {
              setRecentCompletedByThread((prev) => {
                if (!prev[threadId]) return prev;
                const next = { ...prev };
                delete next[threadId];
                return next;
              });
              if (emotionTimersByThreadRef.current[threadId] !== undefined) {
                window.clearTimeout(emotionTimersByThreadRef.current[threadId]);
              }
              setActiveEmotionByThread((prev) =>
                prev[threadId] === completedMessageEmotion
                  ? prev
                  : { ...prev, [threadId]: completedMessageEmotion },
              );
              emotionTimersByThreadRef.current[threadId] = window.setTimeout(
                () => {
                  delete emotionTimersByThreadRef.current[threadId];
                  setActiveEmotionByThread((prev) => {
                    if (!(threadId in prev)) return prev;
                    const next = { ...prev };
                    delete next[threadId];
                    return next;
                  });
                },
                4000,
              );
            } else {
              setRecentCompletedByThread((prev) => ({
                ...prev,
                [threadId]: true,
              }));
              completedTimersByThreadRef.current[threadId] = window.setTimeout(
                () => {
                  delete completedTimersByThreadRef.current[threadId];
                  setRecentCompletedByThread((prev) => {
                    if (!prev[threadId]) return prev;
                    const next = { ...prev };
                    delete next[threadId];
                    return next;
                  });
                },
                4000,
              );
            }

            clearCompletedGlobalTimer();
            setDrawerState((prev) =>
              prev.status === "awaiting_approval"
                ? prev
                : { ...prev, status: "completed" },
            );
            completedTimerRef.current = window.setTimeout(() => {
              completedTimerRef.current = null;
              setDrawerState((prev) =>
                prev.status === "completed"
                  ? { ...prev, status: "idle" }
                  : prev,
              );
            }, 4000);
          }
        }

        setHistory((prev) =>
          prev.map((item) => {
            if (item.id !== threadId) return item;

            if (event.kind === "config_options_updated") {
              return {
                ...item,
                configOptions: event.options,
                modelId: extractModelId(event.options) ?? item.modelId,
              };
            }

            if (event.kind === "available_commands_updated") {
              const cachedHarness = lastHarnessConfigRef.current[item.harnessId];
              if (cachedHarness && event.commands.length > 0) {
                lastHarnessConfigRef.current[item.harnessId] = {
                  ...cachedHarness,
                  availableCommands: event.commands,
                };
              }
              return {
                ...item,
                availableCommands: event.commands,
              };
            }

            if (event.kind === "session_info_updated") {
              return {
                ...item,
                title: event.title,
              };
            }

            const streamIdx = findLastStreamingIndex(item.messages);

            if (event.kind === "session_status_updated") {
              let targetIdx = streamIdx;
              if (targetIdx === -1) {
                for (let i = item.messages.length - 1; i >= 0; i -= 1) {
                  if (item.messages[i].role === "assistant") {
                    targetIdx = i;
                    break;
                  }
                }
              }
              if (targetIdx === -1) return item;
              const messages = item.messages.map((m, idx) => {
                if (idx !== targetIdx) return m;
                if (event.statusKind === "retrying") {
                  return {
                    ...m,
                    retryStatus: {
                      attempt: event.attempt ?? undefined,
                      maxAttempts: event.maxAttempts ?? undefined,
                      message: event.message ?? undefined,
                    },
                  };
                }
                return {
                  ...m,
                  compacted: true,
                };
              });
              return { ...item, messages };
            }

            if (event.kind === "tool_call_update") {
              if (streamIdx === -1) return item;
              const messages = item.messages.map((m, idx) => {
                if (idx !== streamIdx) return m;
                const isNewToolCall = !(m.toolCalls ?? []).some(
                  (t) => t.toolCallId === event.toolCall.toolCallId,
                );
                return {
                  ...m,
                  loadingLabel: undefined,
                  retryStatus: undefined,
                  toolCallsAfterText:
                    Boolean(m.toolCallsAfterText) ||
                    (isNewToolCall && m.content.trim().length > 0),
                  toolCalls: upsertToolCall(m.toolCalls, event.toolCall),
                };
              });
              return { ...item, messages };
            }

            if (event.kind === "permission_requested") {
              if (streamIdx !== -1) {
                const messages = item.messages.map((m, idx) =>
                  idx === streamIdx
                    ? {
                        ...m,
                        loadingLabel: undefined,
                        permissionRequest: event.request,
                      }
                    : m,
                );
                return { ...item, messages };
              }
              return {
                ...item,
                messages: [
                  ...item.messages,
                  {
                    id: `perm-msg-${Date.now()}`,
                    role: "assistant",
                    content: "",
                    timestamp: `${item.modelId || item.harnessId} · ${nowTime(languageRef.current)}`,
                    permissionRequest: event.request,
                  },
                ],
              };
            }

            if (event.kind === "prompt_completed") {
              if (orchestratorRunningThreadsRef.current.has(threadId)) {
                return item;
              }
              const isBackgroundOrHidden =
                event.stopReason !== "cancelled" &&
                (threadId !== activeHistoryIdRef.current ||
                  !(drawerOpenRef?.current ?? true) ||
                  (typeof document !== "undefined" && !document.hasFocus()));
              const nextUnread = isBackgroundOrHidden ? true : item.unread;
              if (streamIdx === -1) {
                return { ...item, isRunning: false, unread: nextUnread };
              }
              const messages = item.messages.map((m, idx) =>
                idx === streamIdx
                  ? {
                      ...m,
                      streaming: false,
                      loadingLabel: undefined,
                      retryStatus: undefined,
                    }
                  : m,
              );
              return {
                ...item,
                isRunning: false,
                unread: nextUnread,
                meta: formatMessage(
                  getTranslations(languageRef.current).app.messagesCountMeta,
                  { harness: item.harnessId, count: messages.length },
                ),
                messages,
              };
            }

            return item;
          }),
        );
      })
      .then((fn) => {
        if (!mounted) {
          fn();
        } else {
          unlistenStream = fn;
        }
      })
      .catch(() => undefined);

    ipc
      .onAdaptersRestarted(() => {
        if (!mounted) return;
        acpSessionIdsRef.current = {};
        liveToThreadRef.current = {};
        void ipc
          .listHarnesses()
          .then((list) => {
            if (mounted) setHarnesses(list);
          })
          .catch(() => undefined);
      })
      .then((fn) => {
        if (!mounted) {
          fn();
        } else {
          unlistenAdaptersRestarted = fn;
        }
      })
      .catch(() => undefined);

    let unlistenOrchestrator: (() => void) | undefined;
    ipc
      .listenOrchestratorEvents((ev) => {
        if (!mounted) return;
        const threadId = ev.threadId;
        const tr = getTranslations(languageRef.current);

        if (ev.kind === "sessions_updated") {
          liveToThreadRef.current[ev.orchestratorSessionId] = threadId;
          if (ev.executorSessionId) {
            liveToThreadRef.current[ev.executorSessionId] = threadId;
          }
          setHistory((prev) =>
            prev.map((item) =>
              item.id === threadId
                ? {
                    ...item,
                    orchestratorSessions: {
                      orchestratorHarnessId: ev.orchestratorHarnessId,
                      orchestratorSessionId: ev.orchestratorSessionId,
                      executorHarnessId: ev.executorHarnessId,
                      executorSessionId: ev.executorSessionId ?? undefined,
                    },
                  }
                : item,
            ),
          );
          return;
        }

        if (ev.kind === "phase_started") {
          flushPendingDeltas(threadId);
          orchestratorRunningThreadsRef.current.add(threadId);
          liveToThreadRef.current[ev.sessionId] = threadId;
          const time = nowTime(languageRef.current);
          const loadingLabel =
            ev.phase === "planning"
              ? tr.orchestrator.loadingStartingOrchestrator
              : ev.phase === "executing"
                ? tr.orchestrator.loadingExecuting
                : tr.orchestrator.loadingReviewing;
          const shortModel = formatShortModel(ev.modelId, ev.harnessId);

          setHistory((prev) =>
            prev.map((item) => {
              if (item.id !== threadId) return item;
              const lastIdx = item.messages.length - 1;
              const last = lastIdx >= 0 ? item.messages[lastIdx] : undefined;
              const canReusePlaceholder =
                Boolean(last) &&
                last!.role === "assistant" &&
                Boolean(last!.streaming) &&
                !last!.content.trim() &&
                !last!.thought &&
                (last!.toolCalls?.length ?? 0) === 0 &&
                !last!.error &&
                !last!.planProposal &&
                (!last!.agentPhase || last!.agentPhase === ev.phase);

              if (canReusePlaceholder && last) {
                const updated = item.messages.map((m, idx) =>
                  idx === lastIdx
                    ? {
                        ...m,
                        loadingLabel,
                        timestamp: `${shortModel} · ${time}`,
                        agentRole: ev.role,
                        agentPhase: ev.phase,
                        agentHarnessId: ev.harnessId,
                        agentModelId: ev.modelId,
                        agentIteration: ev.iteration,
                      }
                    : m,
                );
                return { ...item, isRunning: true, messages: updated };
              }

              const finalized = item.messages.map((m) =>
                m.streaming
                  ? {
                      ...m,
                      streaming: false,
                      loadingLabel: undefined,
                      retryStatus: undefined,
                    }
                  : m,
              );
              const nextMsg: ChatMessage = {
                id: `a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                role: "assistant",
                content: "",
                loadingLabel,
                timestamp: `${shortModel} · ${time}`,
                streaming: true,
                agentRole: ev.role,
                agentPhase: ev.phase,
                agentHarnessId: ev.harnessId,
                agentModelId: ev.modelId,
                agentIteration: ev.iteration,
              };
              const messages = [...finalized, nextMsg];
              return {
                ...item,
                isRunning: true,
                updatedAt: Date.now(),
                meta: formatMessage(tr.app.messagesCountMeta, {
                  harness: item.harnessId,
                  count: messages.length,
                }),
                messages,
              };
            }),
          );
          return;
        }

        if (ev.kind === "phase_completed") {
          setHistory((prev) =>
            prev.map((item) => {
              if (item.id !== threadId) return item;
              let lastStreamIdx = -1;
              for (let i = item.messages.length - 1; i >= 0; i -= 1) {
                if (item.messages[i].streaming) {
                  lastStreamIdx = i;
                  break;
                }
              }
              const phaseToolsCount = item.messages.reduce((acc, m) => {
                if (
                  m.streaming &&
                  m.agentRole === ev.role &&
                  m.agentPhase === ev.phase &&
                  m.agentIteration === ev.iteration
                ) {
                  return acc + (m.toolCalls?.length ?? 0);
                }
                return acc;
              }, 0);
              return {
                ...item,
                updatedAt: Date.now(),
                messages: item.messages.map((m, idx) => {
                  if (!m.streaming) return m;
                  if (idx !== lastStreamIdx) {
                    return {
                      ...m,
                      streaming: false,
                      loadingLabel: undefined,
                      retryStatus: undefined,
                    };
                  }
                  return {
                    ...m,
                    streaming: false,
                    loadingLabel: undefined,
                    retryStatus: undefined,
                    telemetry: {
                      durationMs: ev.durationMs,
                      toolCallsCount: phaseToolsCount,
                      ...(ev.usage ? { usage: ev.usage } : {}),
                    },
                  };
                }),
              };
            }),
          );
          return;
        }

        if (ev.kind === "plan_ready") {
          flushPendingDeltas(threadId);
          orchestratorRunningThreadsRef.current.delete(threadId);
          setHistory((prev) =>
            prev.map((item) => {
              if (item.id !== threadId) return item;
              let targetIdx = -1;
              for (let i = item.messages.length - 1; i >= 0; i -= 1) {
                if (
                  item.messages[i].role === "assistant" &&
                  item.messages[i].agentRole === "orchestrator"
                ) {
                  targetIdx = i;
                  break;
                }
              }
              if (targetIdx === -1) {
                for (let i = item.messages.length - 1; i >= 0; i -= 1) {
                  if (item.messages[i].role === "assistant") {
                    targetIdx = i;
                    break;
                  }
                }
              }
              if (targetIdx === -1) return { ...item, isRunning: false };
              const proposal = {
                planId: ev.planId,
                summary: ev.summary,
                plan: ev.plan,
                verification: ev.verification ?? null,
                iteration: ev.iteration,
                orchestratorHarnessId: ev.orchestratorHarnessId,
                orchestratorModelId: ev.orchestratorModelId,
                executorHarnessId: ev.executorHarnessId,
                executorModelId: ev.executorModelId,
                status: "pending" as const,
              };
              const isBackgroundOrHidden =
                threadId !== activeHistoryIdRef.current ||
                !(drawerOpenRef?.current ?? true) ||
                (typeof document !== "undefined" && !document.hasFocus());
              return {
                ...item,
                isRunning: false,
                unread: isBackgroundOrHidden ? true : item.unread,
                messages: item.messages.map((m, idx) =>
                  idx === targetIdx
                    ? {
                        ...m,
                        streaming: false,
                        loadingLabel: undefined,
                        planProposal: proposal,
                      }
                    : m.streaming
                      ? { ...m, streaming: false, loadingLabel: undefined }
                      : m,
                ),
              };
            }),
          );
          setDrawerState((prev) => ({
            ...prev,
            status: "awaiting_approval",
          }));
          return;
        }

        if (ev.kind === "run_completed") {
          flushPendingDeltas(threadId);
          orchestratorRunningThreadsRef.current.delete(threadId);
          if (ev.status === "awaiting_plan_approval") {
            return;
          }
          const isBackgroundOrHidden =
            ev.status !== "cancelled" &&
            (threadId !== activeHistoryIdRef.current ||
              !(drawerOpenRef?.current ?? true) ||
              (typeof document !== "undefined" && !document.hasFocus()));

          setHistory((prev) =>
            prev.map((item) => {
              if (item.id !== threadId) return item;
              const nextUnread = isBackgroundOrHidden ? true : item.unread;
              let errorTargetIdx = -1;
              if (ev.status === "failed" && ev.error) {
                for (let i = item.messages.length - 1; i >= 0; i -= 1) {
                  if (item.messages[i].role === "assistant") {
                    errorTargetIdx = i;
                    break;
                  }
                }
              }
              return {
                ...item,
                isRunning: false,
                updatedAt: Date.now(),
                unread: nextUnread,
                messages: item.messages.map((m, idx) => {
                  const base = m.streaming
                    ? {
                        ...m,
                        streaming: false,
                        loadingLabel: undefined,
                        retryStatus: undefined,
                      }
                    : m;
                  if (idx === errorTargetIdx && ev.error && !base.error) {
                    return { ...base, error: ev.error };
                  }
                  return base;
                }),
              };
            }),
          );

          if (ev.status === "completed") {
            setRecentCompletedByThread((prev) => ({
              ...prev,
              [threadId]: true,
            }));
            completedTimersByThreadRef.current[threadId] = window.setTimeout(
              () => {
                delete completedTimersByThreadRef.current[threadId];
                setRecentCompletedByThread((prev) => {
                  if (!prev[threadId]) return prev;
                  const next = { ...prev };
                  delete next[threadId];
                  return next;
                });
              },
              4000,
            );
            clearCompletedGlobalTimer();
            setDrawerState((prev) =>
              prev.status === "awaiting_approval"
                ? prev
                : { ...prev, status: "completed" },
            );
            completedTimerRef.current = window.setTimeout(() => {
              completedTimerRef.current = null;
              setDrawerState((prev) =>
                prev.status === "completed"
                  ? { ...prev, status: "idle" }
                  : prev,
              );
            }, 4000);

            const queued = queuedPromptsByThreadRef.current[threadId] ?? [];
            if (queued.length > 0) {
              const [nextQueued, ...rest] = queued;
              setQueuedPromptsByThread((prev) => {
                const next = { ...prev };
                if (rest.length === 0) {
                  delete next[threadId];
                } else {
                  next[threadId] = rest;
                }
                queuedPromptsByThreadRef.current = next;
                return next;
              });
              window.setTimeout(() => {
                if (!historyRef.current.some((h) => h.id === threadId)) return;
                submitPromptRef.current?.({
                  text: nextQueued.text,
                  attachments: nextQueued.attachments,
                  targetThreadId: threadId,
                  replyTo: nextQueued.replyTo,
                  skipComposerReset: true,
                });
              }, 40);
            }
          } else if (ev.status === "failed") {
            setRecentErrorByThread((prev) => ({ ...prev, [threadId]: true }));
            errorTimersByThreadRef.current[threadId] = window.setTimeout(() => {
              delete errorTimersByThreadRef.current[threadId];
              setRecentErrorByThread((prev) => {
                if (!prev[threadId]) return prev;
                const next = { ...prev };
                delete next[threadId];
                return next;
              });
            }, 4000);
          }
        }
      })
      .then((fn) => {
        if (!mounted) {
          fn();
        } else {
          unlistenOrchestrator = fn;
        }
      })
      .catch(() => undefined);

    return () => {
      mounted = false;
      cancelScheduledFlush();
      pendingDeltas.clear();
      unlistenStream?.();
      unlistenAdaptersRestarted?.();
      unlistenOrchestrator?.();
      for (const timer of Object.values(reconnectTimersRef.current)) {
        window.clearTimeout(timer);
      }
      reconnectTimersRef.current = {};
      clearCompletedGlobalTimer();
      for (const timer of Object.values(completedTimersByThreadRef.current)) {
        window.clearTimeout(timer);
      }
      completedTimersByThreadRef.current = {};
      for (const timer of Object.values(errorTimersByThreadRef.current)) {
        window.clearTimeout(timer);
      }
      errorTimersByThreadRef.current = {};
      for (const timer of Object.values(emotionTimersByThreadRef.current)) {
        window.clearTimeout(timer);
      }
      emotionTimersByThreadRef.current = {};
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tauriConnected]);

  const rememberLastConfigOptions = (
    harnessId: string,
    optionUpdates: Record<string, string>,
    modelId?: string,
  ) => {
    if (!harnessId) return;
    const current = latestSettingsRef.current;
    const prevOpts = current.lastConfigOptions?.[harnessId] ?? {};
    let changed = false;
    const nextOpts: Record<string, string> = { ...prevOpts };
    for (const [k, v] of Object.entries(optionUpdates)) {
      if (k && v && nextOpts[k] !== v) {
        nextOpts[k] = v;
        changed = true;
      }
    }
    const prevModel = current.lastModels?.[harnessId];
    const nextModel = modelId && modelId.length > 0 ? modelId : prevModel;
    if (nextModel && nextModel !== prevModel) {
      changed = true;
    }
    if (!changed) return;

    const merged: DrawerSettings = {
      ...current,
      lastModels: nextModel
        ? {
            ...(current.lastModels ?? {}),
            [harnessId]: nextModel,
          }
        : (current.lastModels ?? {}),
      lastConfigOptions: {
        ...(current.lastConfigOptions ?? {}),
        [harnessId]: nextOpts,
      },
    };
    latestSettingsRef.current = merged;
    setSettings(merged);
    if (tauriConnected) {
      void ipc.updateSettings(merged).catch(() => undefined);
    }
  };

  const cleanupTempDirIfUnused = (
    tempCwd: string | undefined,
    remaining: HistoryItem[],
  ) => {
    if (!tauriConnected || !tempCwd) return;
    if (remaining.some((s) => s.tempCwd === tempCwd)) return;
    void ipc.cleanupTempCwd(tempCwd).catch(() => undefined);
  };

  const pruneEmptyThreads = (
    prev: HistoryItem[],
    keepId?: string,
  ): { kept: HistoryItem[]; removed: HistoryItem[] } => {
    const kept: HistoryItem[] = [];
    const removed: HistoryItem[] = [];
    for (const s of prev) {
      if (s.id !== keepId && s.messages.length === 0 && !s.isRunning) {
        removed.push(s);
      } else {
        kept.push(s);
      }
    }
    return { kept, removed };
  };

  const closeOrchestratorSessions = (s: HistoryItem) => {
    const pair = s.orchestratorSessions;
    if (s.harnessId === ORCHESTRATOR_HARNESS_ID || pair) {
      if (tauriConnected) {
        void ipc.cancelOrchestrator(s.id).catch(() => undefined);
      }
      orchestratorRunningThreadsRef.current.delete(s.id);
    }
    if (pair?.orchestratorSessionId) {
      if (tauriConnected) {
        void ipc.closeSession(pair.orchestratorSessionId).catch(() => undefined);
      }
      delete liveToThreadRef.current[pair.orchestratorSessionId];
    }
    if (pair?.executorSessionId) {
      if (tauriConnected) {
        void ipc.closeSession(pair.executorSessionId).catch(() => undefined);
      }
      delete liveToThreadRef.current[pair.executorSessionId];
    }
  };

  const closeRemovedEmptyThreads = (removed: HistoryItem[], kept: HistoryItem[]) => {
    for (const s of removed) {
      closeOrchestratorSessions(s);
      const liveId = acpSessionIdsRef.current[s.id];
      if (liveId && tauriConnected) {
        void ipc.closeSession(liveId).catch(() => undefined);
        delete liveToThreadRef.current[liveId];
      }
      delete acpSessionIdsRef.current[s.id];
      cleanupTempDirIfUnused(s.tempCwd, kept);
    }
  };

  const resolveTargetHarnessId = (harnessId?: string): string => {
    const disabledSet = new Set(settings.disabledHarnesses ?? []);
    const fallbackHarness =
      orderedHarnesses.find((h) => h.available && !disabledSet.has(h.id))?.id ??
      orderedHarnesses.find((h) => !disabledSet.has(h.id))?.id ??
      activeThread.harnessId;
    const requested = harnessId ?? activeThread.harnessId;
    return harnessId || !disabledSet.has(requested) ? requested : fallbackHarness;
  };

  const hydrateFreshSessionConfig = (fresh: HistoryItem, targetHarness: string) => {
    const cached =
      lastHarnessConfigRef.current[targetHarness] ??
      (activeThread.harnessId === targetHarness &&
      activeThread.configOptions &&
      activeThread.configOptions.length > 0
        ? {
            modelId: activeThread.modelId,
            configOptions: activeThread.configOptions,
            availableCommands: activeThread.availableCommands ?? [],
          }
        : undefined);
    if (cached) {
      fresh.modelId = cached.modelId;
      fresh.configOptions = cached.configOptions.map((o) => ({ ...o }));
      fresh.availableCommands = [...cached.availableCommands];
    } else if (latestSettingsRef.current.lastModels?.[targetHarness]) {
      fresh.modelId = latestSettingsRef.current.lastModels[targetHarness];
    }
  };

  const handleNewChat = (harnessId?: string) => {
    const targetHarness = resolveTargetHarnessId(harnessId);
    const fallbackCwd =
      settings.defaultCwd ||
      defaultCwdRef.current ||
      (activeThread.temporary ? "" : activeThread.cwd);

    const fresh = createEmptySession(
      targetHarness,
      fallbackCwd,
      languageRef.current,
    );
    hydrateFreshSessionConfig(fresh, targetHarness);

    const { kept, removed } = pruneEmptyThreads(historyRef.current);
    closeRemovedEmptyThreads(removed, [fresh, ...kept]);
    setHistory([fresh, ...kept]);
    setActiveHistoryId(fresh.id);
    if (isCompactViewport) setSidebarOpen(false);
    setActiveTab("chat");
    window.setTimeout(() => inputRef.current?.focus(), 40);
  };

  const handleNewTemporaryChat = async (harnessId?: string) => {
    if (creatingTempChatRef.current) return;
    creatingTempChatRef.current = true;
    try {
      const targetHarness = resolveTargetHarnessId(harnessId);
      const tempDir = await ipc.createTempCwd();
      const fresh = createEmptySession(
        targetHarness,
        tempDir,
        languageRef.current,
        { temporary: true, tempCwd: tempDir },
      );
      hydrateFreshSessionConfig(fresh, targetHarness);

      const { kept, removed } = pruneEmptyThreads(historyRef.current);
      closeRemovedEmptyThreads(removed, [fresh, ...kept]);
      setHistory([fresh, ...kept]);
      setActiveHistoryId(fresh.id);
      if (isCompactViewport) setSidebarOpen(false);
      setActiveTab("chat");
      window.setTimeout(() => inputRef.current?.focus(), 40);
    } catch (err) {
      flashNotice(formatIpcError(err));
    } finally {
      creatingTempChatRef.current = false;
    }
  };

  const handleSaveTemporarySession = (id: string) => {
    const target = historyRef.current.find((s) => s.id === id);
    if (!target?.temporary) return;
    const savedTempCwd = target.tempCwd;
    if (savedTempCwd && tauriConnected) {
      void ipc.untrackTempCwd(savedTempCwd).catch(() => undefined);
    }
    const now = Date.now();
    setHistory((prev) =>
      prev.map((s) => {
        if (s.id === id) {
          return { ...s, temporary: false, tempCwd: undefined, updatedAt: now };
        }
        if (savedTempCwd && s.tempCwd === savedTempCwd) {
          return { ...s, tempCwd: undefined };
        }
        return s;
      }),
    );
    flashNotice(getTranslations(languageRef.current).app.temporaryChatSavedNotice);
  };

  const handleSelectSession = (id: string) => {
    const { kept, removed } = pruneEmptyThreads(historyRef.current, id);
    closeRemovedEmptyThreads(removed, kept);
    setActiveHistoryId(id);
    setHistory(kept.map((s) => (s.id === id ? { ...s, unread: false } : s)));
    if (isCompactViewport) {
      setSidebarOpen(false);
    }
  };

  const removeTemporaryThreads = (toRemove: HistoryItem[], cleanupDirs: boolean) => {
    if (toRemove.length === 0) return;
    const removeIds = new Set(toRemove.map((s) => s.id));
    const remaining = historyRef.current.filter((s) => !removeIds.has(s.id));

    for (const s of toRemove) {
      closeOrchestratorSessions(s);
      const liveId = acpSessionIdsRef.current[s.id];
      if (liveId && tauriConnected) {
        void ipc.closeSession(liveId).catch(() => undefined);
        delete liveToThreadRef.current[liveId];
      }
      delete acpSessionIdsRef.current[s.id];
      delete scrollStateByThreadRef.current[s.id];
      if (cleanupDirs) {
        cleanupTempDirIfUnused(s.tempCwd, remaining);
      }
    }

    setQueuedPromptsByThread((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const id of removeIds) {
        if (id in next) {
          delete next[id];
          changed = true;
        }
      }
      if (changed) {
        queuedPromptsByThreadRef.current = next;
        return next;
      }
      return prev;
    });
    setVisibleMsgCountByThread((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const id of removeIds) {
        if (id in next) {
          delete next[id];
          changed = true;
        }
      }
      return changed ? next : prev;
    });

    const currentHistory = historyRef.current;
    const nextHistory = currentHistory.filter((s) => !removeIds.has(s.id));
    if (nextHistory.length === 0) {
      const fallbackCwd =
        latestSettingsRef.current.defaultCwd || defaultCwdRef.current || "";
      const fresh = createEmptySession(
        activeThread.harnessId || "opencode",
        fallbackCwd,
        languageRef.current,
      );
      setHistory([fresh]);
      setActiveHistoryId(fresh.id);
    } else {
      setHistory(nextHistory);
      if (removeIds.has(activeHistoryIdRef.current) && nextHistory[0]) {
        setActiveHistoryId(nextHistory[0].id);
      }
    }
  };

  const handleClearTemporarySessions = () => {
    const removable = historyRef.current.filter((s) => s.temporary && !s.isRunning);
    if (removable.length === 0) return;
    removeTemporaryThreads(removable, true);
  };

  const pruneMissingTempSessions = async () => {
    if (!tauriConnected) return;
    const candidates = historyRef.current.filter(
      (s) => Boolean(s.temporary) && Boolean(s.tempCwd) && !s.isRunning,
    );
    if (candidates.length === 0) return;
    const uniquePaths = Array.from(
      new Set(candidates.map((s) => s.tempCwd).filter((p): p is string => Boolean(p))),
    );
    try {
      const existingList = await ipc.checkTempCwdsExist(uniquePaths);
      const existingSet = new Set(existingList);
      const missing = historyRef.current.filter(
        (s) =>
          Boolean(s.temporary) &&
          Boolean(s.tempCwd) &&
          !s.isRunning &&
          !existingSet.has(s.tempCwd as string),
      );
      if (missing.length > 0) {
        removeTemporaryThreads(missing, false);
      }
    } catch {
      // Ignore transient check errors
    }
  };

  const handleSelectHarness = (harnessId: string) => {
    const tr = getTranslations(languageRef.current);
    if (activeThread.harnessId === harnessId) return;
    if (activeThread.isRunning) {
      flashNotice(tr.app.waitResponseBeforeSwitchHarness);
      return;
    }
    const prevHarnessId = activeThread.harnessId;
    const hasHistory = activeThread.messages.length > 0;
    const cached = lastHarnessConfigRef.current[harnessId];
    const prevLiveId = acpSessionIdsRef.current[activeThread.id];
    if (prevLiveId) {
      delete liveToThreadRef.current[prevLiveId];
    }
    delete acpSessionIdsRef.current[activeThread.id];
    preconnectAttemptedRef.current.delete(`${activeThread.id}:${harnessId}`);

    const isOrchTarget = harnessId === ORCHESTRATOR_HARNESS_ID;
    const orchMode: OrchestratorMode = orchestratorConfigRef.current.defaultMode ?? "plan";
    const orchModeOptions = isOrchTarget
      ? buildOrchestratorModeOptions(orchMode, {
          modeLabel: tr.orchestrator.modeLabel,
          planLabel: tr.orchestrator.modePlan,
          buildLabel: tr.orchestrator.modeBuild,
        })
      : [];

    setHistory((prev) =>
      prev.map((s) => {
        if (s.id !== activeThread.id) return s;
        const dirtySet = new Set(s.contextDirtyHarnesses ?? []);
        if (hasHistory && prevHarnessId) {
          dirtySet.add(prevHarnessId);
        }
        return {
          ...s,
          harnessId,
          modelId: isOrchTarget
            ? formatOrchestratorPairLabel(orchestratorConfigRef.current)
            : cached?.modelId ||
              latestSettingsRef.current.lastModels?.[harnessId] ||
              "",
          meta: hasHistory
            ? formatMessage(tr.app.messagesCountMeta, {
                harness: isOrchTarget ? tr.orchestrator.name : harnessId,
                count: s.messages.length,
              })
            : formatMessage(tr.app.newSessionMeta, {
                harness: isOrchTarget ? tr.orchestrator.name : harnessId,
              }),
          configOptions: isOrchTarget
            ? orchModeOptions
            : cached
              ? cached.configOptions.map((o) => ({ ...o }))
              : [],
          availableCommands: isOrchTarget
            ? []
            : cached
              ? [...cached.availableCommands]
              : [],
          ...(isOrchTarget ? { orchestratorMode: s.orchestratorMode ?? orchMode } : {}),
          contextDirtyHarnesses: Array.from(dirtySet),
        };
      }),
    );

    if (hasHistory) {
      flashNotice(
        formatMessage(tr.app.switchedHarnessNotice, { harness: harnessId }),
      );
    }
  };

  const handlePreconnectSession = async () => {
    if (!tauriConnected || isPreconnecting) return;
    const threadId = activeThread.id;
    const targetHarnessId = activeThread.harnessId;
    if (targetHarnessId === ORCHESTRATOR_HARNESS_ID) {
      const tr = getTranslations(languageRef.current);
      const mode: OrchestratorMode =
        activeThread.orchestratorMode ??
        orchestratorConfigRef.current.defaultMode ??
        "plan";
      if (!activeThread.configOptions || activeThread.configOptions.length === 0) {
        setHistory((prev) =>
          prev.map((s) =>
            s.id === threadId
              ? {
                  ...s,
                  orchestratorMode: mode,
                  modelId: formatOrchestratorPairLabel(orchestratorConfigRef.current),
                  configOptions: buildOrchestratorModeOptions(mode, {
                    modeLabel: tr.orchestrator.modeLabel,
                    planLabel: tr.orchestrator.modePlan,
                    buildLabel: tr.orchestrator.modeBuild,
                  }),
                }
              : s,
          ),
        );
      }
      return;
    }
    const threadModelId = activeThread.modelId;
    const persistedSessionId = activeThread.acpSessionIds?.[targetHarnessId];
    const screenCaptureEnabled = Boolean(activeThread.screenCaptureEnabled);
    if (acpSessionIdsRef.current[threadId]) return;
    const cwd = activeThread.cwd || settings.defaultCwd;
    if (!cwd) {
      flashNotice(getTranslations(languageRef.current).app.configureCwdFirstNotice);
      return;
    }
    preconnectAttemptedRef.current.add(`${threadId}:${targetHarnessId}`);
    setIsPreconnecting(true);
    try {
      let sessionPromise = pendingSessionPromisesRef.current[threadId];
      if (!sessionPromise) {
        sessionPromise = (async () => {
          if (persistedSessionId) {
            try {
              return await ipc.resumeAcpSession(
                targetHarnessId,
                persistedSessionId,
                cwd,
                threadId,
              );
            } catch {
              return ipc.createAcpSession(targetHarnessId, cwd, threadId);
            }
          }
          return ipc.createAcpSession(targetHarnessId, cwd, threadId);
        })();
        pendingSessionPromisesRef.current[threadId] = sessionPromise;
      }
      let created: CreateSessionResponse;
      try {
        created = await sessionPromise;
      } finally {
        if (pendingSessionPromisesRef.current[threadId] === sessionPromise) {
          delete pendingSessionPromisesRef.current[threadId];
        }
      }
      await ipc
        .setChatScreenCapture(threadId, screenCaptureEnabled)
        .catch(() => undefined);
      acpSessionIdsRef.current[threadId] = created.sessionId;
      liveToThreadRef.current[created.sessionId] = threadId;
      const applied = await applyPreferredConfigOptions(
        targetHarnessId,
        created.sessionId,
        created.configOptions,
        latestSettingsRef.current.lastConfigOptions?.[targetHarnessId] ?? {},
        [latestSettingsRef.current.lastModels?.[targetHarnessId], threadModelId],
      );
      const nextOptions = applied.options;
      const nextModelId = applied.modelId ?? threadModelId;
      const pendingCmds = pendingAvailableCommandsRef.current[created.sessionId];
      const nextCommands =
        pendingCmds && pendingCmds.length > 0
          ? pendingCmds
          : created.availableCommands;
      if (nextOptions.length > 0) {
        lastHarnessConfigRef.current[targetHarnessId] = {
          modelId: nextModelId,
          configOptions: nextOptions.map((o) => ({ ...o })),
          availableCommands:
            nextCommands.length > 0
              ? nextCommands
              : (lastHarnessConfigRef.current[targetHarnessId]?.availableCommands ?? []),
        };
      }
      setHistory((prev) =>
        prev.map((s) =>
          s.id === threadId
            ? {
                ...s,
                cwd: created.cwd,
                configOptions: nextOptions,
                availableCommands:
                  nextCommands.length > 0
                    ? nextCommands
                    : (s.availableCommands ?? []),
                modelId: applied.modelId ?? s.modelId,
                acpSessionIds: {
                  ...(s.acpSessionIds ?? {}),
                  [targetHarnessId]: created.sessionId,
                },
              }
            : s,
        ),
      );
      const updatedHarnesses = await ipc.listHarnesses();
      setHarnesses(updatedHarnesses);
      if (created.bootstrapCheck) {
        setOpencodeBootstrapCheck(
          created.bootstrapCheck.ok ? null : created.bootstrapCheck,
        );
        if (!created.bootstrapCheck.ok && created.bootstrapCheck.warning) {
          flashNotice(created.bootstrapCheck.warning);
        }
      }
    } catch (err) {
      flashNotice(formatIpcError(err));
    } finally {
      setIsPreconnecting(false);
    }
  };

  useEffect(() => {
    if (!tauriConnected || !historyHydratedRef.current) return;
    if (isPreconnecting || activeThread.isRunning) return;
    if (!activeHarness?.available || activeHarness.state !== "connected") return;
    if ((settings.disabledHarnesses ?? []).includes(activeThread.harnessId)) {
      return;
    }
    if (acpSessionIdsRef.current[activeThread.id]) return;
    if ((activeThread.configOptions ?? []).length > 0) return;
    const cwd = activeThread.cwd || settings.defaultCwd || defaultCwdRef.current;
    if (!cwd) return;
    const attemptKey = `${activeThread.id}:${activeThread.harnessId}`;
    if (preconnectAttemptedRef.current.has(attemptKey)) return;
    void handlePreconnectSession();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    tauriConnected,
    activeThread.id,
    activeThread.harnessId,
    activeThread.cwd,
    activeThread.isRunning,
    activeThread.configOptions?.length,
    activeHarness?.available,
    activeHarness?.state,
    isPreconnecting,
    settings.defaultCwd,
    settings.disabledHarnesses,
  ]);

  const handleCloseSession = (id: string) => {
    const closed = historyRef.current.find((s) => s.id === id);
    if (closed) {
      closeOrchestratorSessions(closed);
    }
    const liveSessionId = acpSessionIdsRef.current[id];
    if (liveSessionId && tauriConnected) {
      void ipc.closeSession(liveSessionId).catch(() => undefined);
      delete liveToThreadRef.current[liveSessionId];
    }
    delete acpSessionIdsRef.current[id];
    delete scrollStateByThreadRef.current[id];
    setQueuedPromptsByThread((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      queuedPromptsByThreadRef.current = next;
      return next;
    });
    setVisibleMsgCountByThread((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
    const currentHistory = historyRef.current;
    const remaining = currentHistory.filter((s) => s.id !== id);
    cleanupTempDirIfUnused(closed?.tempCwd, remaining);

    const nextHistory = remaining;
    if (nextHistory.length === 0) {
      const fallbackCwd =
        latestSettingsRef.current.defaultCwd ||
        defaultCwdRef.current ||
        (closed?.temporary ? "" : closed?.cwd) ||
        "";
      const fresh = createEmptySession(
        closed?.harnessId ?? "opencode",
        fallbackCwd,
        languageRef.current,
      );
      setHistory([fresh]);
      setActiveHistoryId(fresh.id);
    } else {
      setHistory(nextHistory);
      if (id === activeHistoryIdRef.current && nextHistory[0]) {
        setActiveHistoryId(nextHistory[0].id);
      }
    }
  };

  const handleRenameSession = (id: string, rawTitle: string) => {
    const nextTitle = rawTitle.trim();
    if (!nextTitle) return;
    setHistory((prev) =>
      prev.map((s) => (s.id === id ? { ...s, title: nextTitle } : s)),
    );
  };

  const handleTogglePinSession = (id: string) => {
    setHistory((prev) =>
      prev.map((s) => (s.id === id ? { ...s, pinned: !s.pinned } : s)),
    );
  };

  const handleForkSession = async (threadId?: string) => {
    const tr = getTranslations(languageRef.current);
    const targetId = threadId ?? activeThread.id;
    const source = historyRef.current.find((s) => s.id === targetId);
    if (!source) return;
    const harnessId = source.harnessId;
    if (harnessId === ORCHESTRATOR_HARNESS_ID) {
      flashNotice(tr.orchestrator.forkUnavailableNotice);
      return;
    }
    const harness = harnessesRef.current.find((h) => h.id === harnessId);
    if (!harness?.capabilities.session.fork) {
      flashNotice(tr.app.forkUnavailableNotice);
      return;
    }
    const sourceLiveId =
      acpSessionIdsRef.current[source.id] ?? source.acpSessionIds?.[harnessId];
    const cwd = source.cwd || settings.defaultCwd || defaultCwdRef.current;
    if (!tauriConnected || !sourceLiveId || !cwd) {
      flashNotice(tr.app.forkUnavailableNotice);
      return;
    }
    const now = Date.now();
    const newThreadId = `session-${now}-${Math.random().toString(36).slice(2, 6)}`;
    try {
      const forked = await ipc.forkAcpSession(
        harnessId,
        sourceLiveId,
        cwd,
        newThreadId,
      );
      acpSessionIdsRef.current[newThreadId] = forked.sessionId;
      liveToThreadRef.current[forked.sessionId] = newThreadId;
      const cloned: HistoryItem = {
        ...source,
        id: newThreadId,
        title: `${source.title} (fork)`,
        pinned: false,
        unread: false,
        isRunning: false,
        createdAt: now,
        updatedAt: now,
        cwd: forked.cwd || cwd,
        configOptions:
          forked.configOptions.length > 0
            ? forked.configOptions
            : source.configOptions,
        availableCommands:
          forked.availableCommands.length > 0
            ? forked.availableCommands
            : source.availableCommands,
        acpSessionIds: { [harnessId]: forked.sessionId },
        contextDirtyHarnesses: [],
        messages: source.messages.map((m) => ({
          ...m,
          id: `${m.id}-fork-${Math.random().toString(36).slice(2, 5)}`,
          streaming: false,
          loadingLabel: undefined,
        })),
      };
      setHistory((prev) => [cloned, ...prev]);
      setActiveHistoryId(newThreadId);
      setActiveTab("chat");
      if (isCompactViewport) setSidebarOpen(false);
      flashNotice(tr.app.forkedSessionNotice);
    } catch (err) {
      flashNotice(formatIpcError(err));
    }
  };

  const removeQueuedPrompt = (threadId: string, queueId: string) => {
    setQueuedPromptsByThread((prev) => {
      const current = prev[threadId];
      if (!current) return prev;
      const nextList = current.filter((item) => item.id !== queueId);
      const next = { ...prev };
      if (nextList.length === 0) {
        delete next[threadId];
      } else {
        next[threadId] = nextList;
      }
      queuedPromptsByThreadRef.current = next;
      return next;
    });
  };

  const clearQueuedPrompts = (threadId: string) => {
    setQueuedPromptsByThread((prev) => {
      if (!(threadId in prev)) return prev;
      const next = { ...prev };
      delete next[threadId];
      queuedPromptsByThreadRef.current = next;
      return next;
    });
  };

  const takeQueuedPromptForEdit = (
    threadId: string,
    queueId: string,
  ): QueuedPrompt | null => {
    const current = queuedPromptsByThreadRef.current[threadId] ?? [];
    const target = current.find((item) => item.id === queueId) ?? null;
    if (target) {
      removeQueuedPrompt(threadId, queueId);
    }
    return target;
  };

  const handleConfigOptionChange = async (optionId: string, value: string) => {
    const threadId = activeThread.id;
    const harnessId = activeThread.harnessId;
    if (
      harnessId === ORCHESTRATOR_HARNESS_ID &&
      optionId === ORCHESTRATOR_MODE_OPTION_ID
    ) {
      const nextMode: OrchestratorMode = value === "build" ? "build" : "plan";
      const tr = getTranslations(languageRef.current);
      const nextOptions = buildOrchestratorModeOptions(nextMode, {
        modeLabel: tr.orchestrator.modeLabel,
        planLabel: tr.orchestrator.modePlan,
        buildLabel: tr.orchestrator.modeBuild,
      });
      setHistory((prev) =>
        prev.map((s) =>
          s.id === threadId
            ? {
                ...s,
                orchestratorMode: nextMode,
                configOptions: nextOptions,
              }
            : s,
        ),
      );
      void onUpdateOrchestratorConfig({
        ...orchestratorConfigRef.current,
        defaultMode: nextMode,
      }).catch(() => undefined);
      return;
    }
    const targetOption = (activeThread.configOptions ?? []).find(
      (opt) => opt.id === optionId,
    );
    const isModelChange = targetOption
      ? isModelOption(targetOption)
      : optionId === "model";

    setHistory((prev) =>
      prev.map((s) => {
        if (s.id !== threadId) return s;
        const nextOptions = (s.configOptions ?? []).map((opt) =>
          opt.id === optionId ? { ...opt, currentValue: value } : opt,
        );
        const nextModelId = isModelChange ? value : s.modelId;
        if (nextOptions.length > 0) {
          lastHarnessConfigRef.current[harnessId] = {
            modelId: nextModelId,
            configOptions: nextOptions.map((o) => ({ ...o })),
            availableCommands: s.availableCommands ?? [],
          };
        }
        return {
          ...s,
          modelId: nextModelId,
          configOptions: nextOptions,
        };
      }),
    );

    if (value) {
      rememberLastConfigOptions(
        harnessId,
        { [optionId]: value },
        isModelChange ? value : undefined,
      );
    }

    const liveSessionId = acpSessionIdsRef.current[threadId];
    if (liveSessionId && tauriConnected) {
      try {
        await ipc.setAcpConfigOption(
          activeThread.harnessId,
          liveSessionId,
          optionId,
          value,
        );
      } catch (err) {
        flashNotice(formatIpcError(err));
      }
    }
  };

  const handleResolvePermission = async (
    messageId: string,
    requestId: string,
    decision: PermissionDecision,
  ) => {
    const threadId = activeThread.id;
    const targetMsg = activeThread.messages.find((m) => m.id === messageId);
    const harnessId =
      targetMsg?.permissionRequest?.harnessId ||
      targetMsg?.agentHarnessId ||
      activeThread.harnessId;
    setHistory((prev) =>
      prev.map((s) =>
        s.id !== threadId
          ? s
          : {
              ...s,
              messages: s.messages.map((m) =>
                m.id === messageId && m.permissionRequest
                  ? {
                      ...m,
                      permissionRequest: {
                        ...m.permissionRequest,
                        resolved: decision,
                      },
                    }
                  : m,
              ),
            },
      ),
    );

    if (tauriConnected) {
      try {
        await ipc.resolvePermission(harnessId, requestId, decision);
      } catch (err) {
        setHistory((prev) =>
          prev.map((s) =>
            s.id !== threadId
              ? s
              : {
                  ...s,
                  messages: s.messages.map((m) =>
                    m.id === messageId &&
                    m.permissionRequest &&
                    m.permissionRequest.requestId === requestId
                      ? {
                          ...m,
                          permissionRequest: {
                            ...m.permissionRequest,
                            resolved: undefined,
                          },
                        }
                      : m,
                  ),
                },
          ),
        );
        flashNotice(formatIpcError(err));
      }
    }
  };

  const handleResolveUserQuestion = async (
    messageId: string,
    requestId: string,
    response: UserQuestionResponse,
  ) => {
    setHistory((prev) =>
      prev.map((s) => ({
        ...s,
        messages: s.messages.map((m) =>
          m.id === messageId &&
          m.questionRequest &&
          m.questionRequest.requestId === requestId
            ? {
                ...m,
                questionRequest: {
                  ...m.questionRequest,
                  resolved: response,
                },
              }
            : m,
        ),
      })),
    );

    if (tauriConnected) {
      try {
        await ipc.resolveUserQuestion(requestId, response);
      } catch (err) {
        setHistory((prev) =>
          prev.map((s) => ({
            ...s,
            messages: s.messages.map((m) =>
              m.id === messageId &&
              m.questionRequest &&
              m.questionRequest.requestId === requestId
                ? {
                    ...m,
                    questionRequest: {
                      ...m.questionRequest,
                      resolved: undefined,
                    },
                  }
                : m,
            ),
          })),
        );
        flashNotice(formatIpcError(err));
      }
    }
  };

  const handleInitializeHarness = async (harnessId: string) => {
    const cwd = activeThread.cwd || settings.defaultCwd;
    const updatedDesc = await ipc.initializeHarness(harnessId, cwd);
    setHarnesses((prev) =>
      prev.map((h) => (h.id === updatedDesc.id ? updatedDesc : h)),
    );
  };

  const syncOpencodeAfterProviderChange = async (autoSelectModelId?: string) => {
    if (!tauriConnected) return;

    const currentHistory = historyRef.current;
    const active =
      currentHistory.find((s) => s.id === activeHistoryId) ?? currentHistory[0];
    const desiredModelId =
      autoSelectModelId ||
      latestSettingsRef.current.lastModels?.opencode ||
      (active?.harnessId === "opencode" ? active.modelId : "");

    delete lastHarnessConfigRef.current.opencode;
    for (const item of currentHistory) {
      if (item.harnessId === "opencode" && !item.isRunning) {
        const liveId = acpSessionIdsRef.current[item.id];
        if (liveId) {
          delete liveToThreadRef.current[liveId];
        }
        delete acpSessionIdsRef.current[item.id];
      }
    }

    const opencodeDesc = harnessesRef.current.find((h) => h.id === "opencode");
    const isDisabled = (
      latestSettingsRef.current.disabledHarnesses ?? []
    ).includes("opencode");
    const cwd =
      active?.cwd || defaultCwdRef.current || latestSettingsRef.current.defaultCwd;
    if (!opencodeDesc?.available || isDisabled || !cwd) {
      return;
    }

    try {
      const updatedDesc = await ipc.initializeHarness("opencode", cwd);
      setHarnesses((prev) =>
        prev.map((h) => (h.id === updatedDesc.id ? updatedDesc : h)),
      );

      const targetThread =
        active && active.harnessId === "opencode" && !active.isRunning
          ? active
          : undefined;
      const targetThreadId = targetThread?.id ?? active?.id;
      const persistedSessionId = targetThread?.acpSessionIds?.opencode;

      let created: CreateSessionResponse;
      if (targetThread && persistedSessionId) {
        try {
          created = await ipc.resumeAcpSession(
            "opencode",
            persistedSessionId,
            cwd,
            targetThread.id,
          );
        } catch {
          created = await ipc.createAcpSession("opencode", cwd, targetThread.id);
        }
      } else {
        created = await ipc.createAcpSession("opencode", cwd, targetThreadId);
      }

      const savedOpenCodeOpts = {
        ...(latestSettingsRef.current.lastConfigOptions?.opencode ?? {}),
      };
      const preferredModelCandidates: Array<string | undefined> = autoSelectModelId
        ? [autoSelectModelId, latestSettingsRef.current.lastModels?.opencode]
        : [desiredModelId];
      if (autoSelectModelId) {
        const modelKey = created.configOptions.find(isModelOption)?.id;
        if (modelKey) {
          savedOpenCodeOpts[modelKey] = autoSelectModelId;
        }
      }
      const appliedOpenCode = await applyPreferredConfigOptions(
        "opencode",
        created.sessionId,
        created.configOptions,
        savedOpenCodeOpts,
        preferredModelCandidates,
      );
      const nextOptions = appliedOpenCode.options;
      const nextModelId = appliedOpenCode.modelId ?? "";
      const pendingOpenCodeCmds =
        pendingAvailableCommandsRef.current[created.sessionId];
      const nextOpenCodeCommands =
        pendingOpenCodeCmds && pendingOpenCodeCmds.length > 0
          ? pendingOpenCodeCmds
          : created.availableCommands;

      if (nextOptions.length > 0) {
        lastHarnessConfigRef.current.opencode = {
          modelId: nextModelId,
          configOptions: nextOptions.map((o) => ({ ...o })),
          availableCommands:
            nextOpenCodeCommands.length > 0
              ? nextOpenCodeCommands
              : (lastHarnessConfigRef.current.opencode?.availableCommands ?? []),
        };
      }

      if (targetThread) {
        acpSessionIdsRef.current[targetThread.id] = created.sessionId;
        liveToThreadRef.current[created.sessionId] = targetThread.id;
      } else {
        void ipc.closeSession(created.sessionId).catch(() => undefined);
      }

      setHistory((prev) =>
        prev.map((item) => {
          if (item.harnessId !== "opencode" || item.isRunning) return item;
          const isTarget = Boolean(targetThread && item.id === targetThread.id);
          return {
            ...item,
            configOptions: nextOptions.map((o) => ({ ...o })),
            availableCommands:
              nextOpenCodeCommands.length > 0
                ? [...nextOpenCodeCommands]
                : (item.availableCommands ?? []),
            modelId:
              isTarget && nextModelId
                ? nextModelId
                : item.modelId || nextModelId,
            ...(isTarget
              ? {
                  acpSessionIds: {
                    ...(item.acpSessionIds ?? {}),
                    opencode: created.sessionId,
                  },
                }
              : {}),
          };
        }),
      );

      if (created.bootstrapCheck) {
        setOpencodeBootstrapCheck(
          created.bootstrapCheck.ok ? null : created.bootstrapCheck,
        );
        if (!created.bootstrapCheck.ok && created.bootstrapCheck.warning) {
          flashNotice(created.bootstrapCheck.warning);
        }
      }
    } catch (err) {
      flashNotice(
        formatMessage(
          getTranslations(languageRef.current).app.opencodeRefreshFailedNotice,
          { error: formatIpcError(err) },
        ),
      );
    }
  };

  const handleCancelActivePrompt = async () => {
    if (!tauriConnected) return;
    if (activeThread.harnessId === ORCHESTRATOR_HARNESS_ID) {
      try {
        await ipc.cancelOrchestrator(activeThread.id);
      } catch (err) {
        flashNotice(formatIpcError(err));
      }
      return;
    }
    const liveId = acpSessionIdsRef.current[activeThread.id];
    if (!liveId) return;
    try {
      await ipc.cancelAcpPrompt(activeThread.harnessId, liveId);
    } catch (err) {
      flashNotice(formatIpcError(err));
    }
  };

  const handleApproveOrchestratorPlan = async (
    messageId: string,
    planId: string,
  ) => {
    const threadId = activeThread.id;
    if (!tauriConnected) return;
    orchestratorRunningThreadsRef.current.add(threadId);
    setHistory((prev) =>
      prev.map((s) =>
        s.id !== threadId
          ? s
          : {
              ...s,
              isRunning: true,
              messages: s.messages.map((m) =>
                m.id === messageId && m.planProposal?.planId === planId
                  ? {
                      ...m,
                      planProposal: { ...m.planProposal, status: "approved" },
                    }
                  : m,
              ),
            },
      ),
    );
    setDrawerState((prev) => ({ ...prev, status: "running" }));
    try {
      await ipc.approveOrchestratorPlan(threadId, planId);
    } catch (err) {
      orchestratorRunningThreadsRef.current.delete(threadId);
      setHistory((prev) =>
        prev.map((s) =>
          s.id !== threadId
            ? s
            : {
                ...s,
                isRunning: false,
                messages: s.messages.map((m) =>
                  m.id === messageId && m.planProposal?.planId === planId
                    ? {
                        ...m,
                        planProposal: { ...m.planProposal, status: "pending" },
                      }
                    : m,
                ),
              },
        ),
      );
      flashNotice(formatIpcError(err));
    }
  };

  const handleRejectOrchestratorPlan = async (
    messageId: string,
    planId: string,
  ) => {
    const threadId = activeThread.id;
    setHistory((prev) =>
      prev.map((s) =>
        s.id !== threadId
          ? s
          : {
              ...s,
              messages: s.messages.map((m) =>
                m.id === messageId && m.planProposal?.planId === planId
                  ? {
                      ...m,
                      planProposal: { ...m.planProposal, status: "rejected" },
                    }
                  : m,
              ),
            },
      ),
    );
    setDrawerState((prev) =>
      prev.status === "awaiting_approval" ? { ...prev, status: "idle" } : prev,
    );
    if (tauriConnected) {
      void ipc.rejectOrchestratorPlan(threadId, planId).catch(() => undefined);
    }
    window.setTimeout(() => inputRef.current?.focus(), 40);
  };

  const submitPrompt = (override?: {
    text?: string;
    attachments?: AttachedFileItem[];
    targetThreadId?: string;
    replyTo?: ReplyQuote | null;
    skipComposerReset?: boolean;
  }) => {
    const tr = getTranslations(languageRef.current);
    const targetThread = override?.targetThreadId
      ? (historyRef.current.find((h) => h.id === override.targetThreadId) ??
        activeThread)
      : activeThread;

    const rawText = override?.text !== undefined ? override.text : composerText;
    const activeAttachments =
      override?.attachments !== undefined ? override.attachments : attachments;
    const text = normalizeBulletsForMarkdown(rawText.trim());
    if (!text && activeAttachments.length === 0) return;

    const activeReply =
      override?.replyTo !== undefined ? override.replyTo : replyTarget;

    if (targetThread.isRunning && !override?.skipComposerReset) {
      const queuedItem: QueuedPrompt = {
        id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        text: rawText.trim(),
        attachments: [...activeAttachments],
        replyTo: activeReply,
      };
      setQueuedPromptsByThread((prev) => {
        const next = {
          ...prev,
          [targetThread.id]: [...(prev[targetThread.id] ?? []), queuedItem],
        };
        queuedPromptsByThreadRef.current = next;
        return next;
      });
      setComposerText("");
      setAttachments([]);
      setReplyTarget(null);
      setPathSuggestions([]);
      flashNotice(tr.app.promptQueuedNotice);
      return;
    }

    if (targetThread.isRunning) return;

    isPinnedToBottomRef.current = true;
    setShowScrollToBottom(false);

    const time = nowTime(languageRef.current);
    const messageAttachments: MessageAttachment[] = activeAttachments.map((file) => ({
      id: file.id,
      name: file.name,
      kind: file.kind,
      mimeType: file.mimeType,
      sizeBytes: file.sizeBytes,
      ...(file.relativePath ? { relativePath: file.relativePath } : {}),
      ...(file.kind === "image" && (file.thumbnailDataUrl || file.dataUrl)
        ? { previewDataUrl: file.thumbnailDataUrl ?? file.dataUrl }
        : {}),
    }));

    const userMsgId = `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const userMsg: ChatMessage = {
      id: userMsgId,
      role: "user",
      content: text,
      timestamp: `${tr.common.you} · ${time}`,
      ...(activeReply ? { replyTo: activeReply } : {}),
      ...(messageAttachments.length > 0 ? { attachments: messageAttachments } : {}),
    };

    const threadId = targetThread.id;
    const harnessId = targetThread.harnessId;
    const isOrchestrator = harnessId === ORCHESTRATOR_HARNESS_ID;
    if (isOrchestrator && !isOrchestratorConfigured(orchestratorConfigRef.current)) {
      flashNotice(tr.orchestrator.notConfiguredNotice);
      onOpenOrchestratorConfig();
      return;
    }

    const existingLiveId = acpSessionIdsRef.current[threadId];
    const cwd = targetThread.cwd || settings.defaultCwd;
    const modelAtSend = isOrchestrator
      ? formatOrchestratorPairLabel(orchestratorConfigRef.current)
      : targetThread.modelId || harnessId;
    const placeholderId = `a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const isFirstMessage = targetThread.messages.length === 0;

    const pendingMsg: ChatMessage = {
      id: placeholderId,
      role: "assistant",
      content: "",
      loadingLabel: isOrchestrator
        ? tr.orchestrator.loadingStartingOrchestrator
        : existingLiveId
          ? tr.app.loadingElaboration
          : tr.app.loadingStartingSession,
      timestamp: `${modelAtSend} · ${time}`,
      streaming: true,
      ...(isOrchestrator
        ? {
            agentRole: "orchestrator" as const,
            agentPhase: "planning" as const,
            agentHarnessId: orchestratorConfigRef.current.orchestrator.harnessId,
            agentModelId:
              orchestratorConfigRef.current.orchestrator.modelId ||
              orchestratorConfigRef.current.orchestrator.harnessId,
            agentIteration: 1,
          }
        : {}),
    };

    const snapshotAttachments = [...activeAttachments];
    const turnStartedAt = Date.now();
    const pendingPlansToReject = isOrchestrator
      ? targetThread.messages
          .filter((m) => m.planProposal?.status === "pending")
          .map((m) => m.planProposal!.planId)
      : [];

    if (isOrchestrator) {
      orchestratorRunningThreadsRef.current.add(threadId);
      for (const pid of pendingPlansToReject) {
        if (tauriConnected) {
          void ipc.rejectOrchestratorPlan(threadId, pid).catch(() => undefined);
        }
      }
    }

    const nowMs = turnStartedAt;
    setHistory((prev) =>
      prev.map((item) =>
        item.id === threadId
          ? {
              ...item,
              isRunning: true,
              updatedAt: nowMs,
              title: isFirstMessage
                ? summarizeTitle(
                    text || tr.app.attachmentsSessionTitle,
                    languageRef.current,
                  )
                : item.title,
              meta: formatMessage(tr.app.messagesCountMeta, {
                harness: isOrchestrator ? tr.orchestrator.name : item.harnessId,
                count: item.messages.length + 2,
              }),
              messages: [
                ...item.messages.map((m) =>
                  isOrchestrator && m.planProposal?.status === "pending"
                    ? {
                        ...m,
                        planProposal: {
                          ...m.planProposal,
                          status: "rejected" as const,
                        },
                      }
                    : m,
                ),
                userMsg,
                pendingMsg,
              ],
            }
          : item,
      ),
    );
    if (!override?.skipComposerReset) {
      setComposerText("");
      setAttachments([]);
      setReplyTarget(null);
      setPathSuggestions([]);
    }

    for (const file of snapshotAttachments) {
      if (
        file.kind === "image" &&
        !file.thumbnailDataUrl &&
        file.dataUrl &&
        file.dataUrl.length > MAX_PERSISTED_PREVIEW_CHARS
      ) {
        void createImageThumbnailDataUrl(file.dataUrl).then(
          (thumbnailDataUrl) => {
            if (!thumbnailDataUrl) return;
            setHistory((prev) =>
              prev.map((item) =>
                item.id !== threadId
                  ? item
                  : {
                      ...item,
                      messages: item.messages.map((m) =>
                        m.id !== userMsgId || !m.attachments
                          ? m
                          : {
                              ...m,
                              attachments: m.attachments.map((att) =>
                                typeof att !== "string" && att.id === file.id
                                  ? { ...att, previewDataUrl: thumbnailDataUrl }
                                  : att,
                              ),
                            },
                      ),
                    },
              ),
            );
          },
        );
      }
    }

    void (async () => {
      try {
        if (!tauriConnected) {
          throw new Error(tr.app.tauriNotConnectedError);
        }

        const priorMessages = targetThread.messages;
        if (isOrchestrator) {
          const blocks: ContentBlock[] = [];
          const shouldInjectOrchContext =
            priorMessages.length > 0 &&
            (targetThread.contextDirtyHarnesses ?? []).length > 0;
          if (shouldInjectOrchContext) {
            const contextHint = buildConversationContextHint(priorMessages);
            if (contextHint) {
              blocks.push({ type: "text", text: contextHint });
            }
          }
          const promptText = activeReply
            ? `> ${activeReply.excerpt.replace(/\r?\n/g, "\n> ")}\n\n${text}`
            : text;
          if (promptText) {
            blocks.push({ type: "text", text: promptText });
          }
          for (const file of snapshotAttachments) {
            if (file.kind === "image" && file.dataUrl) {
              const commaIdx = file.dataUrl.indexOf(",");
              const base64 =
                commaIdx !== -1 ? file.dataUrl.slice(commaIdx + 1) : file.dataUrl;
              blocks.push({
                type: "image",
                data: base64,
                mimeType: file.mimeType,
              });
            } else if (file.kind === "file_ref" && file.uri) {
              blocks.push({
                type: "resource_link",
                uri: file.uri,
                name: file.relativePath ?? file.name,
                mimeType: file.mimeType,
              });
            } else if (file.kind === "file" && file.textContent !== undefined) {
              const encodedPath = `${cwd.replace(/\\/g, "/")}/${file.name}`
                .split("/")
                .map((seg) => encodeURIComponent(seg))
                .join("/");
              const fileUri = encodedPath.startsWith("/")
                ? `file://${encodedPath}`
                : `file:///${encodedPath}`;
              blocks.push({
                type: "resource",
                uri: fileUri,
                text: file.textContent,
                mimeType: file.mimeType,
              });
            }
          }
          const mode: OrchestratorMode =
            targetThread.orchestratorMode ??
            orchestratorConfigRef.current.defaultMode ??
            "plan";
          await ipc.sendOrchestratorPrompt({
            threadId,
            cwd,
            mode,
            prompt: blocks,
            orchestratorSessionId:
              targetThread.orchestratorSessions?.orchestratorSessionId ?? null,
            executorSessionId:
              targetThread.orchestratorSessions?.executorSessionId ?? null,
          });
          return;
        }
        const persistedSessionId = targetThread.acpSessionIds?.[harnessId];
        const isContextDirty = (
          targetThread.contextDirtyHarnesses ?? []
        ).includes(harnessId);
        let shouldInjectContext = false;

        let liveSessionId = existingLiveId;
        if (!liveSessionId) {
          const preferredOptions = targetThread.configOptions ?? [];
          let sessionPromise = pendingSessionPromisesRef.current[threadId];
          let didResume = false;
          if (!sessionPromise) {
            sessionPromise = (async () => {
              if (persistedSessionId) {
                try {
                  const res = await ipc.resumeAcpSession(
                    harnessId,
                    persistedSessionId,
                    cwd,
                    threadId,
                  );
                  didResume = true;
                  return res;
                } catch {
                  return ipc.createAcpSession(harnessId, cwd, threadId);
                }
              }
              return ipc.createAcpSession(harnessId, cwd, threadId);
            })();
            pendingSessionPromisesRef.current[threadId] = sessionPromise;
          }
          let created: CreateSessionResponse;
          try {
            created = await sessionPromise;
          } finally {
            if (pendingSessionPromisesRef.current[threadId] === sessionPromise) {
              delete pendingSessionPromisesRef.current[threadId];
            }
          }
          shouldInjectContext =
            (didResume ? isContextDirty : true) && priorMessages.length > 0;
          await ipc
            .setChatScreenCapture(
              threadId,
              Boolean(targetThread.screenCaptureEnabled),
            )
            .catch(() => undefined);
          liveSessionId = created.sessionId;
          acpSessionIdsRef.current[threadId] = liveSessionId;
          liveToThreadRef.current[liveSessionId] = threadId;

          const preferredMap: Record<string, string> = {
            ...(latestSettingsRef.current.lastConfigOptions?.[harnessId] ?? {}),
            ...configOptionsToMap(preferredOptions),
          };
          const applied = await applyPreferredConfigOptions(
            harnessId,
            liveSessionId,
            created.configOptions,
            preferredMap,
            [
              latestSettingsRef.current.lastModels?.[harnessId],
              targetThread.modelId,
            ],
          );
          const mergedOptions = applied.options;
          const nextModel = applied.modelId;
          const pendingSendCmds =
            pendingAvailableCommandsRef.current[created.sessionId];
          const nextSendCommands =
            pendingSendCmds && pendingSendCmds.length > 0
              ? pendingSendCmds
              : created.availableCommands;
          rememberLastConfigOptions(
            harnessId,
            configOptionsToMap(mergedOptions),
            nextModel,
          );
          if (mergedOptions.length > 0) {
            lastHarnessConfigRef.current[harnessId] = {
              modelId: nextModel ?? targetThread.modelId,
              configOptions: mergedOptions.map((o) => ({ ...o })),
              availableCommands:
                nextSendCommands.length > 0
                  ? nextSendCommands
                  : (lastHarnessConfigRef.current[harnessId]?.availableCommands ?? []),
            };
          }
          setHistory((prev) =>
            prev.map((item) =>
              item.id === threadId
                ? {
                    ...item,
                    cwd: created.cwd,
                    configOptions: mergedOptions,
                    availableCommands:
                      nextSendCommands.length > 0
                        ? nextSendCommands
                        : (item.availableCommands ?? []),
                    modelId: nextModel ?? item.modelId,
                    acpSessionIds: {
                      ...(item.acpSessionIds ?? {}),
                      [harnessId]: created.sessionId,
                    },
                    contextDirtyHarnesses: (
                      item.contextDirtyHarnesses ?? []
                    ).filter((id) => id !== harnessId),
                    messages: item.messages.map((m) =>
                      m.id === placeholderId
                        ? {
                            ...m,
                            loadingLabel: tr.app.loadingElaboration,
                            timestamp: `${nextModel ?? harnessId} · ${time}`,
                          }
                        : m,
                    ),
                  }
                : item,
            ),
          );

          void ipc
            .listHarnesses()
            .then((list) => setHarnesses(list))
            .catch(() => undefined);

          if (
            created.bootstrapCheck &&
            !created.bootstrapCheck.ok &&
            created.bootstrapCheck.warning
          ) {
            flashNotice(created.bootstrapCheck.warning);
          }
        } else if (isContextDirty && priorMessages.length > 0) {
          shouldInjectContext = true;
          setHistory((prev) =>
            prev.map((item) =>
              item.id === threadId
                ? {
                    ...item,
                    contextDirtyHarnesses: (
                      item.contextDirtyHarnesses ?? []
                    ).filter((id) => id !== harnessId),
                  }
                : item,
            ),
          );
        }

        const blocks: ContentBlock[] = [];
        if (shouldInjectContext) {
          const contextHint = buildConversationContextHint(priorMessages);
          if (contextHint) {
            blocks.push({ type: "text", text: contextHint });
          }
        }
        const promptText = activeReply
          ? `> ${activeReply.excerpt.replace(/\r?\n/g, "\n> ")}\n\n${text}`
          : text;
        if (promptText) {
          blocks.push({ type: "text", text: promptText });
        }

        for (const file of snapshotAttachments) {
          if (file.kind === "image" && file.dataUrl) {
            const commaIdx = file.dataUrl.indexOf(",");
            const base64 =
              commaIdx !== -1 ? file.dataUrl.slice(commaIdx + 1) : file.dataUrl;
            blocks.push({
              type: "image",
              data: base64,
              mimeType: file.mimeType,
            });
          } else if (file.kind === "file_ref" && file.uri) {
            blocks.push({
              type: "resource_link",
              uri: file.uri,
              name: file.relativePath ?? file.name,
              mimeType: file.mimeType,
            });
          } else if (file.kind === "file" && file.textContent !== undefined) {
            const encodedPath = `${cwd.replace(/\\/g, "/")}/${file.name}`
              .split("/")
              .map((seg) => encodeURIComponent(seg))
              .join("/");
            const fileUri = encodedPath.startsWith("/")
              ? `file://${encodedPath}`
              : `file:///${encodedPath}`;
            blocks.push({
              type: "resource",
              uri: fileUri,
              text: file.textContent,
              mimeType: file.mimeType,
            });
          }
        }

        const response = await ipc.sendAcpPrompt(harnessId, liveSessionId, blocks);

        const turnDurationMs = Math.max(1, Date.now() - turnStartedAt);
        setHistory((prev) =>
          prev.map((item) => {
            if (item.id !== threadId) return item;
            const startIdx = item.messages.findIndex((m) => m.id === placeholderId);
            const splitIndices: number[] = [];
            if (startIdx !== -1) {
              for (let i = startIdx; i < item.messages.length; i += 1) {
                const msg = item.messages[i];
                if (msg.role === "assistant") {
                  splitIndices.push(i);
                } else {
                  break;
                }
              }
            }
            const splitSet = new Set(splitIndices);
            const lastSplitIdx =
              splitIndices.length > 0
                ? splitIndices[splitIndices.length - 1]
                : -1;
            const totalToolCallsInTurn = item.messages.reduce((acc, m, idx) => {
              if (splitSet.has(idx) || (m.role === "assistant" && m.streaming)) {
                return acc + (m.toolCalls?.length ?? 0);
              }
              return acc;
            }, 0);
            const hasAnySplitText = splitIndices.some(
              (idx) => item.messages[idx].content.trim().length > 0,
            );
            const hasAnySplitToolOrThought = splitIndices.some((idx) => {
              const m = item.messages[idx];
              return (
                Boolean(m.thought) ||
                Boolean(m.toolCalls && m.toolCalls.length > 0) ||
                Boolean(m.permissionRequest) ||
                Boolean(m.questionRequest)
              );
            });
            return {
              ...item,
              isRunning: false,
              updatedAt: Date.now(),
              meta: formatMessage(
                getTranslations(languageRef.current).app.messagesCountMeta,
                { harness: item.harnessId, count: item.messages.length },
              ),
              messages: item.messages.map((m, idx) => {
                if (!splitSet.has(idx)) {
                  if (m.streaming) {
                    return {
                      ...m,
                      streaming: false,
                      loadingLabel: undefined,
                      retryStatus: undefined,
                    };
                  }
                  return m;
                }
                const isLast = idx === lastSplitIdx;
                if (!isLast) {
                  return {
                    ...m,
                    streaming: false,
                    loadingLabel: undefined,
                    retryStatus: undefined,
                  };
                }
                const finalContent =
                  m.content.trim().length > 0
                    ? m.content
                    : hasAnySplitText
                      ? m.content
                      : response.text.trim()
                        ? response.text
                        : hasAnySplitToolOrThought
                          ? ""
                          : formatMessage(
                              getTranslations(languageRef.current).app
                                .turnCompletedFallback,
                              { reason: response.stopReason },
                            );
                return {
                  ...m,
                  content: finalContent,
                  streaming: false,
                  loadingLabel: undefined,
                  retryStatus: undefined,
                  telemetry: {
                    durationMs: turnDurationMs,
                    toolCallsCount: totalToolCallsInTurn,
                    ...(response.usage ? { usage: response.usage } : {}),
                  },
                };
              }),
            };
          }),
        );

        if (response.stopReason !== "cancelled") {
          const queued = queuedPromptsByThreadRef.current[threadId] ?? [];
          if (queued.length > 0) {
            const [nextQueued, ...rest] = queued;
            setQueuedPromptsByThread((prev) => {
              const next = { ...prev };
              if (rest.length === 0) {
                delete next[threadId];
              } else {
                next[threadId] = rest;
              }
              queuedPromptsByThreadRef.current = next;
              return next;
            });
            window.setTimeout(() => {
              if (!historyRef.current.some((h) => h.id === threadId)) return;
              submitPromptRef.current?.({
                text: nextQueued.text,
                attachments: nextQueued.attachments,
                targetThreadId: threadId,
                replyTo: nextQueued.replyTo,
                skipComposerReset: true,
              });
            }, 40);
          }
        }
      } catch (err) {
        orchestratorRunningThreadsRef.current.delete(threadId);
        const errorMsg = formatIpcError(err);
        setHistory((prev) =>
          prev.map((item) => {
            if (item.id !== threadId) return item;
            const streamIdx = findLastStreamingIndex(item.messages);
            const targetIdx =
              streamIdx !== -1
                ? streamIdx
                : item.messages.findIndex((m) => m.id === placeholderId);
            if (targetIdx === -1) {
              return { ...item, isRunning: false };
            }
            return {
              ...item,
              isRunning: false,
              messages: item.messages.map((m, idx) =>
                idx === targetIdx
                  ? {
                      ...m,
                      error: errorMsg,
                      streaming: false,
                      loadingLabel: undefined,
                    }
                  : m,
              ),
            };
          }),
        );
      }
    })();
  };
  submitPromptRef.current = submitPrompt;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    submitPrompt();
  };

  const reconnectThread = async (threadId: string) => {
    const thread = historyRef.current.find((h) => h.id === threadId);
    if (!thread) return;
    if (thread.harnessId === ORCHESTRATOR_HARNESS_ID) {
      setHistory((prev) =>
        prev.map((h) =>
          h.id === threadId ? { ...h, disconnected: false } : h,
        ),
      );
      return;
    }
    const cwd =
      thread.cwd ||
      defaultCwdRef.current ||
      latestSettingsRef.current.defaultCwd ||
      "";
    try {
      const updatedDesc = await ipc.initializeHarness(thread.harnessId, cwd);
      setHarnesses((prev) =>
        prev.map((h) => (h.id === updatedDesc.id ? updatedDesc : h)),
      );
      setHistory((prev) =>
        prev.map((h) =>
          h.harnessId === thread.harnessId ? { ...h, disconnected: false } : h,
        ),
      );
      preconnectAttemptedRef.current.delete(`${thread.id}:${thread.harnessId}`);
      if (thread.id === activeHistoryIdRef.current) {
        await handlePreconnectSession();
      }
    } catch (err) {
      flashNotice(formatIpcError(err));
    }
  };

  // Keeps `history` in dependency check clean while exposing status helpers.
  void history;

  return {
    isPreconnecting,
    queuedPromptsByThread,
    removeQueuedPrompt,
    clearQueuedPrompts,
    takeQueuedPromptForEdit,
    opencodeBootstrapCheck,
    setOpencodeBootstrapCheck,
    recentCompletedByThread,
    recentErrorByThread,
    activeEmotionByThread,
    completedTimerRef,
    clearCompletedGlobalTimer,
    reconnectAttemptsRef,
    acpSessionIdsRef,
    liveToThreadRef,
    preconnectAttemptedRef,
    handleNewChat,
    handleNewTemporaryChat,
    handleSaveTemporarySession,
    handleClearTemporarySessions,
    pruneMissingTempSessions,
    handleSelectSession,
    handleSelectHarness,
    handlePreconnectSession,
    handleCloseSession,
    handleRenameSession,
    handleTogglePinSession,
    handleForkSession,
    handleConfigOptionChange,
    handleResolvePermission,
    handleResolveUserQuestion,
    handleInitializeHarness,
    reconnectThread,
    syncOpencodeAfterProviderChange,
    handleCancelActivePrompt,
    handleApproveOrchestratorPlan,
    handleRejectOrchestratorPlan,
    submitPrompt,
    handleSubmit,
  };
}
