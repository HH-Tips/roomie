import { lazy, memo, Suspense, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Bot,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Compass,
  Copy,
  ExternalLink,
  FileDiff,
  Hammer,
  HelpCircle,
  Reply,
  Send,
  ShieldAlert,
  Terminal,
  X,
} from "lucide-react";
import { MessageAttachments } from "@/components/MessageAttachments";
import { resolveMessageDisplay } from "@/lib/attachments";
import { extractFirstHunkLine } from "@/lib/diff";
import { formatIpcError, ipc, isTauriRuntime } from "@/lib/ipc";
import { stripMascotEmotionTokens } from "@/lib/mascotEmotion";
import { formatShortModel } from "@/lib/orchestrator";

const RichMessageContent = lazy(() =>
  import("@/components/RichMessageContent").then((m) => ({
    default: m.RichMessageContent,
  })),
);
import { formatMessage, useI18n } from "@/lib/i18n";
import type {
  ChatMessage,
  DiffBlock,
  PermissionDecision,
  ToolCallRecord,
  UserQuestionAnswer,
  UserQuestionRequest,
  UserQuestionResponse,
} from "@/types";

const MAX_INITIAL_DIFF_LINES = 120;
const DIFF_EXPAND_STEP = 200;
const MAX_INITIAL_OUTPUT_CHARS = 8000;

interface MessageItemProps {
  message: ChatMessage;
  showMeta?: boolean;
  cwd?: string;
  onNotice?: (msg: string) => void;
  onResolvePermission?: (
    messageId: string,
    requestId: string,
    decision: PermissionDecision,
  ) => void;
  onResolveUserQuestion?: (
    messageId: string,
    requestId: string,
    response: UserQuestionResponse,
  ) => void;
  onApprovePlan?: (messageId: string, planId: string) => void;
  onRejectPlan?: (messageId: string, planId: string) => void;
  onJumpToMessage?: (messageId: string) => void;
  onReply?: (message: ChatMessage) => void;
}

const UnifiedDiffView = memo(function UnifiedDiffView({
  diff,
  cwd,
  onNotice,
}: {
  diff: DiffBlock;
  cwd?: string;
  onNotice?: (msg: string) => void;
}) {
  const { t } = useI18n();
  const lines = useMemo(() => diff.unified.split("\n"), [diff.unified]);
  const [visibleCount, setVisibleCount] = useState(MAX_INITIAL_DIFF_LINES);
  const [copiedDiff, setCopiedDiff] = useState(false);
  const copyDiffTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyDiffTimerRef.current !== null) {
        window.clearTimeout(copyDiffTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setVisibleCount((prev) =>
      lines.length <= MAX_INITIAL_DIFF_LINES
        ? MAX_INITIAL_DIFF_LINES
        : Math.min(prev, lines.length),
    );
  }, [diff.path, lines.length]);

  const handleCopyDiff = () => {
    if (!diff.unified || !navigator.clipboard?.writeText) return;
    void navigator.clipboard
      .writeText(diff.unified)
      .then(() => {
        setCopiedDiff(true);
        if (copyDiffTimerRef.current !== null) {
          window.clearTimeout(copyDiffTimerRef.current);
        }
        copyDiffTimerRef.current = window.setTimeout(() => {
          setCopiedDiff(false);
          copyDiffTimerRef.current = null;
        }, 1600);
      })
      .catch(() => undefined);
  };

  const canOpenInIde = isTauriRuntime() && Boolean(cwd?.trim()) && Boolean(diff.path.trim());
  const handleOpenInIde = () => {
    if (!canOpenInIde || !cwd) return;
    const line = extractFirstHunkLine(diff.unified);
    void ipc.openInIde(cwd, diff.path, line).catch((err) => {
      onNotice?.(formatIpcError(err));
    });
  };

  const renderedLines =
    lines.length > visibleCount ? lines.slice(0, visibleCount) : lines;
  const remaining = Math.max(0, lines.length - renderedLines.length);

  return (
    <div className="diff-card">
      <div className="diff-header">
        <span className="diff-header-left">
          <FileDiff size={13} aria-hidden="true" />
          <span className="diff-path">{diff.path}</span>
        </span>
        <span className="diff-header-actions">
          <button
            type="button"
            className={`diff-action-btn${copiedDiff ? " is-copied" : ""}`}
            aria-label={formatMessage(t.message.copyDiffAriaLabel, { path: diff.path })}
            title={copiedDiff ? t.common.copied : t.message.copyDiffTitle}
            onClick={handleCopyDiff}
          >
            {copiedDiff ? (
              <Check size={12} aria-hidden="true" />
            ) : (
              <Copy size={12} aria-hidden="true" />
            )}
          </button>
          {canOpenInIde && (
            <button
              type="button"
              className="diff-action-btn"
              aria-label={formatMessage(t.message.openDiffInIdeAriaLabel, { path: diff.path })}
              title={t.message.openDiffInIdeTitle}
              onClick={handleOpenInIde}
            >
              <ExternalLink size={12} aria-hidden="true" />
            </button>
          )}
        </span>
      </div>
      <div
        className="diff-lines"
        role="region"
        aria-label={formatMessage(t.message.diffAriaLabel, { path: diff.path })}
      >
        {renderedLines.map((line, i) => {
          const kind =
            line.startsWith("+++") ||
            line.startsWith("---") ||
            line.startsWith("@@")
              ? "hunk"
              : line.startsWith("+")
                ? "add"
                : line.startsWith("-")
                  ? "del"
                  : "ctx";
          return (
            <div key={i} className={`diff-line ${kind}`}>
              {line || " "}
            </div>
          );
        })}
      </div>
      {remaining > 0 && (
        <div className="diff-expand-bar">
          <button
            type="button"
            className="diff-expand-btn"
            onClick={() =>
              setVisibleCount((prev) => prev + Math.min(DIFF_EXPAND_STEP, remaining))
            }
          >
            {formatMessage(t.message.showMoreDiffLines, {
              count: Math.min(DIFF_EXPAND_STEP, remaining),
              remaining,
            })}
          </button>
          <button
            type="button"
            className="diff-expand-btn"
            onClick={() => setVisibleCount(lines.length)}
          >
            {t.message.showAllDiffLines}
          </button>
        </div>
      )}
    </div>
  );
});

function ToolCallCard({
  tool,
  cwd,
  onNotice,
}: {
  tool: ToolCallRecord;
  cwd?: string;
  onNotice?: (msg: string) => void;
}) {
  const { t } = useI18n();
  const shouldAutoExpand = Boolean(tool.diff) || tool.status === "failed";
  const [expanded, setExpanded] = useState(shouldAutoExpand);
  const [showFullOutput, setShowFullOutput] = useState(false);
  const manualToggleRef = useRef(false);

  useEffect(() => {
    if (shouldAutoExpand && !manualToggleRef.current) {
      setExpanded(true);
    }
  }, [shouldAutoExpand]);

  const outputTruncated =
    Boolean(tool.output) &&
    !showFullOutput &&
    (tool.output?.length ?? 0) > MAX_INITIAL_OUTPUT_CHARS;
  const displayedOutput =
    outputTruncated && tool.output
      ? `${tool.output.slice(0, MAX_INITIAL_OUTPUT_CHARS)}…`
      : tool.output;
  const hiddenOutputChars =
    outputTruncated && tool.output
      ? tool.output.length - MAX_INITIAL_OUTPUT_CHARS
      : 0;

  return (
    <div className="tool-card">
      <button
        type="button"
        className="tool-card-header"
        aria-expanded={expanded}
        onClick={() => {
          manualToggleRef.current = true;
          setExpanded((prev) => !prev);
        }}
      >
        <span className="tool-card-left">
          {expanded ? (
            <ChevronDown size={13} aria-hidden="true" />
          ) : (
            <ChevronRight size={13} aria-hidden="true" />
          )}
          <Terminal size={13} aria-hidden="true" />
          <span className="tool-title">{tool.title}</span>
        </span>
        <span className={`tool-status ${tool.status}`}>
          {tool.status === "completed"
            ? t.message.toolStatusCompleted
            : tool.status === "failed"
              ? t.message.toolStatusFailed
              : tool.status === "in_progress"
                ? t.message.toolStatusInProgress
                : t.message.toolStatusPending}
        </span>
      </button>

      {expanded && (
        <div className="tool-card-body">
          {tool.command && (
            <div className="tool-command">
              <code>$ {tool.command}</code>
            </div>
          )}
          {displayedOutput && (
            <>
              <pre className="tool-output">{displayedOutput}</pre>
              {outputTruncated && (
                <button
                  type="button"
                  className="diff-expand-btn"
                  onClick={() => setShowFullOutput(true)}
                >
                  {formatMessage(t.message.showFullOutput, {
                    count: hiddenOutputChars,
                  })}
                </button>
              )}
            </>
          )}
          {tool.diff && <UnifiedDiffView diff={tool.diff} cwd={cwd} onNotice={onNotice} />}
        </div>
      )}
    </div>
  );
}

function UserQuestionCard({
  request,
  onSubmit,
}: {
  request: UserQuestionRequest;
  onSubmit: (response: UserQuestionResponse) => void;
}) {
  const { t } = useI18n();
  const [selectedByQ, setSelectedByQ] = useState<Record<string, string[]>>({});
  const [customByQ, setCustomByQ] = useState<Record<string, string>>({});
  const [customActiveByQ, setCustomActiveByQ] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setSelectedByQ({});
    setCustomByQ({});
    setCustomActiveByQ({});
  }, [request.requestId]);

  if (request.resolved) {
    const resolved = request.resolved;
    return (
      <div
        className="question-card is-resolved"
        role="region"
        aria-label={t.message.questionCardAriaLabel}
      >
        <div className="question-card-head">
          <HelpCircle size={14} aria-hidden="true" />
          <strong>
            {resolved.cancelled
              ? t.message.questionSkipped
              : t.message.questionAnswered}
          </strong>
        </div>
        {!resolved.cancelled && (
          <div className="question-resolved-list">
            {request.questions.map((q) => {
              const ans = resolved.answers.find((a) => a.questionId === q.id);
              const parts: string[] = [];
              if (ans?.selectedOptions?.length) {
                parts.push(...ans.selectedOptions);
              }
              if (ans?.customText?.trim()) {
                parts.push(ans.customText.trim());
              }
              return (
                <div key={q.id} className="question-resolved-item">
                  <span className="question-resolved-prompt">{q.question}</span>
                  <span className="question-resolved-value">
                    {parts.length > 0 ? parts.join(", ") : "—"}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  const toggleOption = (qId: string, label: string, multiSelect: boolean) => {
    setSelectedByQ((prev) => {
      const current = prev[qId] ?? [];
      if (multiSelect) {
        const exists = current.includes(label);
        return {
          ...prev,
          [qId]: exists ? current.filter((x) => x !== label) : [...current, label],
        };
      }
      return { ...prev, [qId]: [label] };
    });
    if (!multiSelect) {
      setCustomActiveByQ((prev) => ({ ...prev, [qId]: false }));
      setCustomByQ((prev) => ({ ...prev, [qId]: "" }));
    }
  };

  const handleCustomChange = (qId: string, value: string, multiSelect: boolean) => {
    setCustomByQ((prev) => ({ ...prev, [qId]: value }));
    const hasText = value.trim().length > 0;
    setCustomActiveByQ((prev) => ({ ...prev, [qId]: hasText }));
    if (!multiSelect && hasText) {
      setSelectedByQ((prev) => ({ ...prev, [qId]: [] }));
    }
  };

  const allAnswered =
    request.questions.length > 0 &&
    request.questions.every((q) => {
      const selected = selectedByQ[q.id] ?? [];
      const custom = (customByQ[q.id] ?? "").trim();
      return selected.length > 0 || (q.allowCustom && custom.length > 0);
    });

  const handleSubmit = () => {
    if (!allAnswered) return;
    const answers: UserQuestionAnswer[] = request.questions.map((q) => {
      const selectedOptions = selectedByQ[q.id] ?? [];
      const rawCustom = q.allowCustom ? (customByQ[q.id] ?? "").trim() : "";
      return {
        questionId: q.id,
        selectedOptions,
        ...(rawCustom ? { customText: rawCustom } : {}),
      };
    });
    onSubmit({ cancelled: false, answers });
  };

  return (
    <div
      className="question-card"
      role="region"
      aria-label={t.message.questionCardAriaLabel}
    >
      {request.questions.map((q, qIdx) => {
        const selected = selectedByQ[q.id] ?? [];
        const customValue = customByQ[q.id] ?? "";
        const customActive = Boolean(customActiveByQ[q.id]);
        return (
          <div
            key={q.id}
            className={`question-block${qIdx > 0 ? " has-divider" : ""}`}
          >
            <div className="question-card-head">
              <HelpCircle size={14} aria-hidden="true" />
              <strong className="question-prompt">{q.question}</strong>
              <span className="question-mode-pill">
                {q.multiSelect
                  ? t.message.questionMultiHint
                  : t.message.questionSingleHint}
              </span>
            </div>

            <div
              className="question-options"
              role={q.multiSelect ? "group" : "radiogroup"}
              aria-label={q.question}
            >
              {q.options.map((opt, optIdx) => {
                const isSelected = selected.includes(opt.label);
                return (
                  <button
                    key={`${opt.label}-${optIdx}`}
                    type="button"
                    role={q.multiSelect ? "checkbox" : "radio"}
                    aria-checked={isSelected}
                    className={`question-option${isSelected ? " is-selected" : ""}`}
                    onClick={() => toggleOption(q.id, opt.label, q.multiSelect)}
                  >
                    <span
                      className={`question-option-indicator${q.multiSelect ? " is-checkbox" : " is-radio"}`}
                      aria-hidden="true"
                    >
                      {isSelected && q.multiSelect && <Check size={10} />}
                      {isSelected && !q.multiSelect && (
                        <span className="question-radio-dot" />
                      )}
                    </span>
                    <span className="question-option-content">
                      <span className="question-option-label">{opt.label}</span>
                      {opt.description && (
                        <span className="question-option-desc">
                          {opt.description}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}

              {q.allowCustom && (
                <label
                  className={`question-custom-row${customActive && customValue.trim() ? " is-selected" : ""}`}
                >
                  <span
                    className={`question-option-indicator${q.multiSelect ? " is-checkbox" : " is-radio"}`}
                    aria-hidden="true"
                  >
                    {customActive && customValue.trim() && q.multiSelect && (
                      <Check size={10} />
                    )}
                    {customActive && customValue.trim() && !q.multiSelect && (
                      <span className="question-radio-dot" />
                    )}
                  </span>
                  <input
                    type="text"
                    className="question-custom-input"
                    value={customValue}
                    aria-label={t.message.questionCustomLabel}
                    placeholder={
                      q.customPlaceholder || t.message.questionCustomPlaceholder
                    }
                    onFocus={() => {
                      if (!q.multiSelect && customValue.trim()) {
                        setCustomActiveByQ((prev) => ({ ...prev, [q.id]: true }));
                        setSelectedByQ((prev) => ({ ...prev, [q.id]: [] }));
                      }
                    }}
                    onChange={(e) =>
                      handleCustomChange(q.id, e.target.value, q.multiSelect)
                    }
                    onKeyDown={(e) => {
                      if (
                        e.key === "Enter" &&
                        !e.shiftKey &&
                        request.questions.length === 1 &&
                        (customValue.trim().length > 0 || selected.length > 0)
                      ) {
                        e.preventDefault();
                        const answers: UserQuestionAnswer[] = [
                          {
                            questionId: q.id,
                            selectedOptions: selected,
                            ...(customValue.trim()
                              ? { customText: customValue.trim() }
                              : {}),
                          },
                        ];
                        onSubmit({ cancelled: false, answers });
                      }
                    }}
                  />
                </label>
              )}
            </div>
          </div>
        );
      })}

      <div className="question-card-actions">
        <button
          type="button"
          className="perm-action deny"
          onClick={() => onSubmit({ cancelled: true, answers: [] })}
        >
          <X size={12} aria-hidden="true" />
          <span>{t.message.questionSkip}</span>
        </button>
        <button
          type="button"
          className="perm-action allow"
          disabled={!allAnswered}
          onClick={handleSubmit}
        >
          <Send size={12} aria-hidden="true" />
          <span>{t.message.questionSubmit}</span>
        </button>
      </div>
    </div>
  );
}

export const MessageItem = memo(function MessageItem({
  message,
  showMeta = true,
  cwd,
  onNotice,
  onResolvePermission,
  onResolveUserQuestion,
  onApprovePlan,
  onRejectPlan,
  onJumpToMessage,
  onReply,
}: MessageItemProps) {
  const { t } = useI18n();
  const [thoughtOpen, setThoughtOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const highlightTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const { text: displayContent, attachments: resolvedAttachments } = useMemo(
    () => resolveMessageDisplay(message),
    [message],
  );

  const handleCopyMessage = () => {
    if (!displayContent || !navigator.clipboard?.writeText) return;
    void navigator.clipboard
      .writeText(displayContent)
      .then(() => {
        setCopied(true);
        if (copyTimerRef.current !== null) {
          window.clearTimeout(copyTimerRef.current);
        }
        copyTimerRef.current = window.setTimeout(() => {
          setCopied(false);
          copyTimerRef.current = null;
        }, 1600);
      })
      .catch(() => undefined);
  };

  const toolCalls = message.toolCalls ?? [];
  const runningToolsCount = toolCalls.filter((t) => t.status === "in_progress").length;
  const failedToolsCount = toolCalls.filter((t) => t.status === "failed").length;
  const perm = message.permissionRequest;
  const isWaitingFirstChunk =
    Boolean(message.streaming) &&
    !displayContent &&
    !message.error &&
    !message.thought &&
    toolCalls.length === 0 &&
    !perm &&
    !message.questionRequest;

  const toolCallsBlock =
    toolCalls.length > 0 ? (
      <div className="thought-block">
        <button
          type="button"
          className="thought-toggle"
          aria-expanded={toolsOpen}
          onClick={() => setToolsOpen((prev) => !prev)}
        >
          <Terminal size={12} aria-hidden="true" />
          <span>
            {formatMessage(t.message.toolCallsSummary, { count: toolCalls.length })}
            {runningToolsCount > 0
              ? formatMessage(t.message.toolCallsRunningSuffix, {
                  count: runningToolsCount,
                })
              : ""}
            {failedToolsCount > 0
              ? formatMessage(t.message.toolCallsErrorsSuffix, {
                  count: failedToolsCount,
                })
              : ""}
          </span>
          {toolsOpen ? (
            <ChevronDown size={12} aria-hidden="true" />
          ) : (
            <ChevronRight size={12} aria-hidden="true" />
          )}
        </button>
        {toolsOpen && (
          <div className="tool-group-body">
            <div className="tool-list">
              {toolCalls.map((tool) => (
                <ToolCallCard
                  key={tool.toolCallId}
                  tool={tool}
                  cwd={cwd}
                  onNotice={onNotice}
                />
              ))}
            </div>
          </div>
        )}
      </div>
    ) : null;

  return (
    <div
      className={`msg-row ${message.role}${message.streaming ? " is-streaming" : ""}`}
      data-message-id={message.id}
    >
      {message.role === "assistant" && (
        <div className="msg-avatar" aria-hidden="true">
          <Bot size={15} />
        </div>
      )}
      <div className="msg-col">
        {message.role === "assistant" && message.agentRole && (
          <div className="msg-role-header">
            <span
              className={`msg-role-badge is-${message.agentRole}`}
            >
              {message.agentRole === "orchestrator" ? (
                <Compass size={11} aria-hidden="true" />
              ) : (
                <Hammer size={11} aria-hidden="true" />
              )}
              <span>
                {message.agentRole === "orchestrator"
                  ? t.orchestrator.roleOrchestrator
                  : t.orchestrator.roleExecutor}
              </span>
            </span>
            {message.agentPhase && (
              <span className="msg-role-phase">
                {message.agentPhase === "planning"
                  ? t.orchestrator.phasePlanning
                  : message.agentPhase === "executing"
                    ? formatMessage(t.orchestrator.phaseExecuting, {
                        iteration: message.agentIteration ?? 1,
                      })
                    : formatMessage(t.orchestrator.phaseReviewing, {
                        iteration: message.agentIteration ?? 1,
                      })}
              </span>
            )}
            {(message.agentHarnessId || message.agentModelId) && (
              <span className="msg-role-model mono">
                {[
                  message.agentHarnessId,
                  message.agentModelId
                    ? formatShortModel(message.agentModelId, message.agentModelId)
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            )}
          </div>
        )}
        {message.thought && (
          <div className="thought-block">
            <button
              type="button"
              className="thought-toggle"
              aria-expanded={thoughtOpen}
              onClick={() => setThoughtOpen((prev) => !prev)}
            >
              <Brain size={12} aria-hidden="true" />
              <span>{t.message.reasoning}</span>
              {thoughtOpen ? (
                <ChevronDown size={12} aria-hidden="true" />
              ) : (
                <ChevronRight size={12} aria-hidden="true" />
              )}
            </button>
            {thoughtOpen && (
              <div className="thought-body">{message.thought}</div>
            )}
          </div>
        )}

        {!message.toolCallsAfterText && toolCallsBlock}

        {message.replyTo && (
          <button
            type="button"
            className="msg-reply-quote"
            title={t.message.jumpToQuotedTitle}
            onClick={() => {
              const targetId = message.replyTo?.messageId;
              if (!targetId) return;
              if (onJumpToMessage) {
                onJumpToMessage(targetId);
                return;
              }
              const escaped =
                typeof CSS !== "undefined" && typeof CSS.escape === "function"
                  ? CSS.escape(targetId)
                  : targetId.replace(/["\\]/g, "\\$&");
              const target = document.querySelector<HTMLElement>(
                `[data-message-id="${escaped}"]`,
              );
              if (!target) return;
              target.scrollIntoView({ behavior: "smooth", block: "center" });
              target.classList.add("is-highlighted");
              if (highlightTimerRef.current !== null) {
                window.clearTimeout(highlightTimerRef.current);
              }
              highlightTimerRef.current = window.setTimeout(() => {
                target.classList.remove("is-highlighted");
                highlightTimerRef.current = null;
              }, 1400);
            }}
          >
            <span className="msg-reply-head">
              <Reply size={12} aria-hidden="true" />
              <span>
                {message.replyTo.role === "assistant" ? t.common.agent : t.common.you}
              </span>
            </span>
            <span className="msg-reply-excerpt">{message.replyTo.excerpt}</span>
          </button>
        )}

        {resolvedAttachments.length > 0 && (
          <MessageAttachments attachments={resolvedAttachments} />
        )}

        {(isWaitingFirstChunk ||
          displayContent ||
          message.error ||
          message.compacted ||
          message.retryStatus) && (
          <div className={`msg-bubble${message.error ? " is-error" : ""}`}>
            {message.compacted && (
              <div className="compacted-badge">{t.message.contextCompacted}</div>
            )}
            {message.retryStatus && (
              <div className="retry-status-badge" role="status">
                <span>
                  {message.retryStatus.attempt && message.retryStatus.maxAttempts
                    ? formatMessage(t.app.retryingAttemptLabel, {
                        attempt: message.retryStatus.attempt,
                        max: message.retryStatus.maxAttempts,
                      })
                    : t.app.retryingLabel}
                </span>
                {message.retryStatus.message && (
                  <span className="retry-status-msg"> · {message.retryStatus.message}</span>
                )}
              </div>
            )}
            {isWaitingFirstChunk ? (
              <div
                className="typing-indicator"
                role="status"
                aria-label={message.loadingLabel ?? t.message.processingAriaLabel}
              >
                <span className="typing-dots" aria-hidden="true">
                  <span className="typing-dot" />
                  <span className="typing-dot" />
                  <span className="typing-dot" />
                </span>
                {message.loadingLabel && (
                  <span className="typing-label">{message.loadingLabel}</span>
                )}
              </div>
            ) : message.error ? (
              <div className="msg-error-row">
                <AlertCircle size={15} aria-hidden="true" />
                <span>{message.error}</span>
              </div>
            ) : (
              <Suspense
                fallback={
                  <div className="msg-markdown">
                    <p>{stripMascotEmotionTokens(displayContent)}</p>
                  </div>
                }
              >
                <RichMessageContent
                  content={displayContent}
                  isStreaming={message.streaming}
                  cwd={cwd}
                />
              </Suspense>
            )}
          </div>
        )}

        {message.toolCallsAfterText && toolCallsBlock}

        {message.questionRequest && (
          <UserQuestionCard
            request={message.questionRequest}
            onSubmit={(response) =>
              onResolveUserQuestion?.(
                message.id,
                message.questionRequest!.requestId,
                response,
              )
            }
          />
        )}

        {message.planProposal && (() => {
          const pp = message.planProposal;
          const targetLabel = `${pp.executorHarnessId} · ${formatShortModel(pp.executorModelId, pp.executorHarnessId)}`;
          return (
            <div
              className={`plan-card${pp.status !== "pending" ? ` is-${pp.status}` : ""}`}
              role="region"
              aria-label={t.orchestrator.planCardTitle}
            >
              <div className="plan-card-head">
                <div className="plan-card-title-group">
                  <Compass size={14} aria-hidden="true" />
                  <strong>{t.orchestrator.planCardTitle}</strong>
                </div>
                {pp.status !== "pending" && (
                  <span className={`plan-status-pill is-${pp.status}`}>
                    {pp.status === "approved"
                      ? t.orchestrator.planStatusApproved
                      : t.orchestrator.planStatusRejected}
                  </span>
                )}
              </div>
              {pp.summary && <p className="plan-card-summary">{pp.summary}</p>}
              <div className="plan-card-target mono">
                {formatMessage(t.orchestrator.planCardTarget, {
                  target: targetLabel,
                })}
              </div>
              <div className="plan-card-body">
                <Suspense
                  fallback={
                    <div className="msg-markdown">
                      <p>{pp.plan}</p>
                    </div>
                  }
                >
                  <RichMessageContent content={pp.plan} cwd={cwd} />
                </Suspense>
                {pp.verification && (
                  <div className="plan-card-verification">
                    <span className="plan-card-verification-label">
                      {t.orchestrator.planCardVerification}
                    </span>
                    <code className="plan-card-verification-cmd">
                      {pp.verification}
                    </code>
                  </div>
                )}
              </div>
              {pp.status === "pending" && (
                <div className="plan-card-actions">
                  <button
                    type="button"
                    className="plan-action approve"
                    onClick={() => onApprovePlan?.(message.id, pp.planId)}
                  >
                    <Check size={12} aria-hidden="true" />
                    <span>{t.orchestrator.planApproveAndBuild}</span>
                  </button>
                  <button
                    type="button"
                    className="plan-action reject"
                    onClick={() => onRejectPlan?.(message.id, pp.planId)}
                  >
                    <X size={12} aria-hidden="true" />
                    <span>{t.orchestrator.planReject}</span>
                  </button>
                </div>
              )}
            </div>
          );
        })()}

        {perm && (
          <div
            className={`perm-banner${perm.resolved ? " is-resolved" : ""}`}
            role="region"
            aria-label={formatMessage(t.message.permissionRequestAriaLabel, {
              title: perm.title,
            })}
          >
            <div className="perm-banner-head">
              <ShieldAlert size={14} aria-hidden="true" />
              <strong>{perm.title}</strong>
              <span className="mono-muted">{perm.kind}</span>
            </div>
            <p className="perm-banner-desc">{perm.description}</p>
            {perm.command && (
              <code className="perm-banner-cmd">{perm.command}</code>
            )}

            {perm.resolved ? (
              <div className="perm-resolved-note">
                {t.message.decisionApplied}{" "}
                <span className="mono-muted">{perm.resolved}</span>
              </div>
            ) : (
              <div className="perm-banner-actions">
                <button
                  type="button"
                  className="perm-action allow"
                  onClick={() =>
                    onResolvePermission?.(
                      message.id,
                      perm.requestId,
                      "allow_once",
                    )
                  }
                >
                  <Check size={12} aria-hidden="true" />
                  <span>{t.message.allowOnce}</span>
                </button>
                <button
                  type="button"
                  className="perm-action"
                  onClick={() =>
                    onResolvePermission?.(
                      message.id,
                      perm.requestId,
                      "allow_always",
                    )
                  }
                >
                  {t.message.allowAlways}
                </button>
                <button
                  type="button"
                  className="perm-action deny"
                  onClick={() =>
                    onResolvePermission?.(
                      message.id,
                      perm.requestId,
                      "reject_once",
                    )
                  }
                >
                  <X size={12} aria-hidden="true" />
                  <span>{t.message.denyOnce}</span>
                </button>
                <button
                  type="button"
                  className="perm-action"
                  onClick={() =>
                    onResolvePermission?.(
                      message.id,
                      perm.requestId,
                      "reject_always",
                    )
                  }
                >
                  {t.message.denyAlways}
                </button>
              </div>
            )}
          </div>
        )}

        {(showMeta ||
          message.streaming ||
          (!message.streaming &&
            (Boolean(displayContent) ||
              (Boolean(onReply) && resolvedAttachments.length > 0)))) && (
          <div className="msg-footer-row">
            {(showMeta || message.streaming) && (
              <span className="mono-muted">
                {message.timestamp}
                {message.streaming ? t.message.streamingSuffix : ""}
              </span>
            )}
            {!message.streaming && message.telemetry && (() => {
              const parts: string[] = [];
              if (
                typeof message.telemetry.durationMs === "number" &&
                message.telemetry.durationMs > 0
              ) {
                parts.push(
                  message.telemetry.durationMs >= 1000
                    ? `${(message.telemetry.durationMs / 1000).toFixed(1)}s`
                    : `${message.telemetry.durationMs}ms`,
                );
              }
              if (
                typeof message.telemetry.toolCallsCount === "number" &&
                message.telemetry.toolCallsCount > 0
              ) {
                parts.push(`${message.telemetry.toolCallsCount} tools`);
              }
              const tok =
                message.telemetry.usage?.totalTokens ??
                message.telemetry.usage?.contextUsed;
              if (typeof tok === "number" && tok > 0) {
                parts.push(
                  tok >= 1000 ? `${(tok / 1000).toFixed(1)}k tok` : `${tok} tok`,
                );
              }
              if (parts.length === 0) return null;
              return (
                <span className="msg-telemetry mono-muted">
                  {parts.join(" · ")}
                </span>
              );
            })()}
            {!message.streaming &&
              (Boolean(displayContent) ||
                (Boolean(onReply) && resolvedAttachments.length > 0)) && (
                <div className="msg-hover-actions">
                  {Boolean(displayContent) && (
                    <button
                      type="button"
                      className={`msg-hover-btn${copied ? " is-copied" : ""}`}
                      onClick={handleCopyMessage}
                      aria-label={t.message.copyMessageAriaLabel}
                      title={copied ? t.common.copied : t.message.copyMessageAriaLabel}
                    >
                      {copied ? (
                        <Check size={12} aria-hidden="true" />
                      ) : (
                        <Copy size={12} aria-hidden="true" />
                      )}
                    </button>
                  )}
                  {onReply && (
                    <button
                      type="button"
                      className="msg-hover-btn"
                      onClick={() => onReply(message)}
                      aria-label={t.message.replyMessageAriaLabel}
                      title={t.message.replyMessageAriaLabel}
                    >
                      <Reply size={12} aria-hidden="true" />
                    </button>
                  )}
                </div>
              )}
          </div>
        )}
      </div>
    </div>
  );
});
