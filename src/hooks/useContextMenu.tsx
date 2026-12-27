import {
  useEffect,
  useState,
  type MutableRefObject,
  type RefObject,
} from "react";
import {
  ClipboardPaste,
  Copy,
  Link2,
  Quote,
  Scissors,
  TextSelect,
} from "lucide-react";
import type { ContextMenuEntry } from "@/components/ContextMenu";
import { getAttachmentFallbackSummary, resolveMessageDisplay } from "@/lib/attachments";
import { getTranslations } from "@/lib/i18n";
import type {
  ChatMessage,
  DrawerState,
  DrawerTab,
  HistoryItem,
  Language,
} from "@/types";

export interface ContextMenuState {
  x: number;
  y: number;
  items: ContextMenuEntry[];
}

export function insertTextIntoInputElement(
  el: HTMLInputElement | HTMLTextAreaElement,
  text: string,
): void {
  const start = el.selectionStart ?? el.value.length;
  const end = el.selectionEnd ?? el.value.length;
  const nextValue = `${el.value.slice(0, start)}${text}${el.value.slice(end)}`;
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) {
    setter.call(el, nextValue);
  } else {
    el.value = nextValue;
  }
  el.dispatchEvent(new Event("input", { bubbles: true }));
  const caret = start + text.length;
  try {
    el.setSelectionRange(caret, caret);
  } catch {
    // Alcuni input type non supportano setSelectionRange.
  }
  el.focus();
}

const EDITABLE_INPUT_TYPES = new Set([
  "text",
  "search",
  "url",
  "tel",
  "password",
  "email",
]);

interface UseContextMenuParams {
  drawerState: DrawerState;
  drawerStateRef: MutableRefObject<DrawerState>;
  languageRef: MutableRefObject<Language>;
  historyRef: MutableRefObject<HistoryItem[]>;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  feedRef: RefObject<HTMLDivElement | null>;
  setActiveTab: (tab: DrawerTab) => void;
  setComposerText: (updater: (prev: string) => string) => void;
  startReplyToMessage: (message: ChatMessage, customExcerpt?: string) => void;
}

export function useContextMenu({
  drawerState,
  drawerStateRef,
  languageRef,
  historyRef,
  inputRef,
  feedRef,
  setActiveTab,
  setComposerText,
  startReplyToMessage,
}: UseContextMenuParams) {
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  useEffect(() => {
    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      if (
        !drawerStateRef.current.isOpen ||
        drawerStateRef.current.isFullscreenSuppressed ||
        document.hidden
      ) {
        setContextMenu(null);
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        !target ||
        target.closest(".hover-zone") ||
        (!target.closest(".drawer-shell") &&
          !target.closest('[data-roomie-modal-open="true"]'))
      ) {
        setContextMenu(null);
        return;
      }
      const selectionText = window.getSelection()?.toString() ?? "";
      const tr = getTranslations(languageRef.current);
      const items: ContextMenuEntry[] = [];

      const editable =
        target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLInputElement &&
          EDITABLE_INPUT_TYPES.has((target.type || "text").toLowerCase()))
          ? target
          : null;

      if (editable) {
        const start = editable.selectionStart ?? 0;
        const end = editable.selectionEnd ?? 0;
        const selectedInput = editable.value.slice(start, end);
        const hasSelection = selectedInput.length > 0;

        items.push(
          {
            kind: "item",
            id: "cut",
            label: tr.common.cut,
            icon: <Scissors size={14} />,
            shortcut: "Ctrl+X",
            disabled: !hasSelection || editable.readOnly || editable.disabled,
            onSelect: () => {
              void navigator.clipboard.writeText(selectedInput).catch(() => undefined);
              insertTextIntoInputElement(editable, "");
            },
          },
          {
            kind: "item",
            id: "copy-input",
            label: tr.common.copy,
            icon: <Copy size={14} />,
            shortcut: "Ctrl+C",
            disabled: !hasSelection,
            onSelect: () => {
              void navigator.clipboard.writeText(selectedInput).catch(() => undefined);
            },
          },
          {
            kind: "item",
            id: "paste-input",
            label: tr.common.paste,
            icon: <ClipboardPaste size={14} />,
            shortcut: "Ctrl+V",
            disabled: editable.readOnly || editable.disabled,
            onSelect: () => {
              void navigator.clipboard
                .readText()
                .then((clip) => {
                  if (clip) insertTextIntoInputElement(editable, clip);
                })
                .catch(() => undefined);
            },
          },
          { kind: "separator", id: "sep-input" },
          {
            kind: "item",
            id: "select-all-input",
            label: tr.common.selectAll,
            icon: <TextSelect size={14} />,
            shortcut: "Ctrl+A",
            disabled: editable.value.length === 0,
            onSelect: () => {
              editable.focus();
              editable.select();
            },
          },
        );
      } else {
        const linkEl = target?.closest<HTMLAnchorElement>("a[href]");
        const rawLinkHref = linkEl?.getAttribute("href")?.trim() || "";
        const msgRow = target?.closest<HTMLElement>("[data-message-id]");
        const messageId = msgRow?.dataset.messageId;
        const message = messageId
          ? historyRef.current
              .flatMap((s) => s.messages)
              .find((m) => m.id === messageId)
          : undefined;

        if (rawLinkHref) {
          items.push({
            kind: "item",
            id: "copy-link",
            label: tr.app.contextMenu.copyLink,
            icon: <Link2 size={14} />,
            onSelect: () => {
              void navigator.clipboard.writeText(rawLinkHref).catch(() => undefined);
            },
          });
          items.push({ kind: "separator", id: "sep-link" });
        }

        if (message) {
          const msgDisplay = resolveMessageDisplay(message);
          const attachmentFallback = getAttachmentFallbackSummary(
            msgDisplay.attachments,
            tr.app.attachmentsAriaLabel,
          );
          const quoteSource =
            selectionText.trim() || msgDisplay.text.trim() || attachmentFallback;
          items.push({
            kind: "item",
            id: "reply-quote",
            label: tr.app.contextMenu.replyQuote,
            icon: <Quote size={14} />,
            disabled: !quoteSource,
            onSelect: () => {
              startReplyToMessage(message, quoteSource);
            },
          });

          if (selectionText.trim().length > 0) {
            items.push({
              kind: "item",
              id: "copy-selection",
              label: tr.app.contextMenu.copySelection,
              icon: <Copy size={14} />,
              shortcut: "Ctrl+C",
              onSelect: () => {
                void navigator.clipboard.writeText(selectionText).catch(() => undefined);
              },
            });
          }

          items.push(
            {
              kind: "item",
              id: "copy-message",
              label: tr.app.contextMenu.copyMessage,
              icon: <Copy size={14} />,
              disabled: !msgDisplay.text,
              onSelect: () => {
                void navigator.clipboard.writeText(msgDisplay.text).catch(() => undefined);
              },
            },
            { kind: "separator", id: "sep-msg" },
            {
              kind: "item",
              id: "paste-composer",
              label: tr.app.contextMenu.pasteInPrompt,
              icon: <ClipboardPaste size={14} />,
              shortcut: "Ctrl+V",
              onSelect: () => {
                void navigator.clipboard
                  .readText()
                  .then((clip) => {
                    if (!clip) return;
                    setActiveTab("chat");
                    setComposerText((prev) => `${prev}${clip}`);
                    window.setTimeout(() => inputRef.current?.focus(), 20);
                  })
                  .catch(() => undefined);
              },
            },
            {
              kind: "item",
              id: "select-all-msg",
              label: tr.app.contextMenu.selectAllInMessage,
              icon: <TextSelect size={14} />,
              onSelect: () => {
                const bubble = msgRow?.querySelector(".msg-bubble");
                if (!bubble) return;
                const range = document.createRange();
                range.selectNodeContents(bubble);
                const sel = window.getSelection();
                sel?.removeAllRanges();
                sel?.addRange(range);
              },
            },
          );
        } else {
          items.push(
            {
              kind: "item",
              id: "copy-global",
              label: tr.common.copy,
              icon: <Copy size={14} />,
              shortcut: "Ctrl+C",
              disabled: selectionText.length === 0,
              onSelect: () => {
                void navigator.clipboard.writeText(selectionText).catch(() => undefined);
              },
            },
            {
              kind: "item",
              id: "paste-global",
              label: tr.app.contextMenu.pasteInPrompt,
              icon: <ClipboardPaste size={14} />,
              shortcut: "Ctrl+V",
              onSelect: () => {
                void navigator.clipboard
                  .readText()
                  .then((clip) => {
                    if (!clip) return;
                    setActiveTab("chat");
                    setComposerText((prev) => `${prev}${clip}`);
                    window.setTimeout(() => inputRef.current?.focus(), 20);
                  })
                  .catch(() => undefined);
              },
            },
            { kind: "separator", id: "sep-global" },
            {
              kind: "item",
              id: "select-all-global",
              label: tr.common.selectAll,
              icon: <TextSelect size={14} />,
              shortcut: "Ctrl+A",
              onSelect: () => {
                const container = feedRef.current;
                if (!container) return;
                const range = document.createRange();
                range.selectNodeContents(container);
                const sel = window.getSelection();
                sel?.removeAllRanges();
                sel?.addRange(range);
              },
            },
          );
        }
      }

      setContextMenu({ x: e.clientX, y: e.clientY, items });
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        setContextMenu(null);
      }
    };

    document.addEventListener("contextmenu", handleContextMenu);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      document.removeEventListener("contextmenu", handleContextMenu);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!drawerState.isOpen || drawerState.isFullscreenSuppressed) {
      setContextMenu(null);
    }
  }, [drawerState.isOpen, drawerState.isFullscreenSuppressed]);

  return {
    contextMenu,
    setContextMenu,
    closeContextMenu: () => setContextMenu(null),
  };
}
