export interface ComposerEditResult {
  value: string;
  selectionStart: number;
  selectionEnd: number;
}

const LIST_INDENT = "  ";
const BULLET_LINE_RE = /^(\s*)([-*•])\s+(.*)$/;
const ORDERED_LINE_RE = /^(\s*)(\d+)([.)])\s+(.*)$/;
const DASH_BEFORE_SPACE_RE = /^(\s*)-$/;
const ORDERED_BEFORE_SPACE_RE = /^(\d+[.)])$/;
const MARKER_BEFORE_CURSOR_RE = /^(\s*)(?:[•\-*]|\d+[.)]) $/;

function getLineStart(value: string, pos: number): number {
  return pos <= 0 ? 0 : value.lastIndexOf("\n", pos - 1) + 1;
}

function getLineBounds(value: string, start: number, end: number) {
  const lineStart = getLineStart(value, start);
  const lineEndIndex = value.indexOf("\n", end);
  const lineEnd = lineEndIndex === -1 ? value.length : lineEndIndex;
  return { lineStart, lineEnd };
}

/**
 * Handles Space right after a list starter at the beginning of a line:
 * - Converts "- " into an indented visual bullet "  • ".
 * - Indents a top-level numbered marker like "1. " into "  1. ".
 * Preserves existing indentation if the line is already indented.
 */
export function handleListSpaceShortcut(
  value: string,
  selectionStart: number,
  selectionEnd: number,
): ComposerEditResult | null {
  if (selectionStart !== selectionEnd) return null;
  const lineStart = getLineStart(value, selectionStart);
  const beforeCursor = value.slice(lineStart, selectionStart);

  const dashMatch = beforeCursor.match(DASH_BEFORE_SPACE_RE);
  if (dashMatch) {
    const indent = dashMatch[1] || LIST_INDENT;
    const replacement = `${indent}• `;
    const nextValue =
      value.slice(0, lineStart) + replacement + value.slice(selectionEnd);
    const cursor = lineStart + replacement.length;
    return { value: nextValue, selectionStart: cursor, selectionEnd: cursor };
  }

  const orderedMatch = beforeCursor.match(ORDERED_BEFORE_SPACE_RE);
  if (orderedMatch) {
    const replacement = `${LIST_INDENT}${orderedMatch[1]} `;
    const nextValue =
      value.slice(0, lineStart) + replacement + value.slice(selectionEnd);
    const cursor = lineStart + replacement.length;
    return { value: nextValue, selectionStart: cursor, selectionEnd: cursor };
  }

  return null;
}

/**
 * Handles Backspace right after a bullet ("• ") or numbered list marker ("1. "):
 * deletes the entire marker (number + dot + space, or bullet + space) in one step.
 * If the item only has the default list indent, removes that indent too.
 */
export function handleListBackspace(
  value: string,
  selectionStart: number,
  selectionEnd: number,
): ComposerEditResult | null {
  if (selectionStart !== selectionEnd) return null;
  const lineStart = getLineStart(value, selectionStart);
  const beforeCursor = value.slice(lineStart, selectionStart);
  const match = beforeCursor.match(MARKER_BEFORE_CURSOR_RE);
  if (!match) return null;

  const indent = match[1] === LIST_INDENT ? "" : match[1];
  const nextValue =
    value.slice(0, lineStart) + indent + value.slice(selectionEnd);
  const cursor = lineStart + indent.length;
  return { value: nextValue, selectionStart: cursor, selectionEnd: cursor };
}

/**
 * Handles Shift+Enter continuation/exit when the cursor is inside a Markdown
 * bulleted or numbered list. Returns null if the current line is not a list item.
 */
export function handleListNewline(
  value: string,
  selectionStart: number,
  selectionEnd: number,
): ComposerEditResult | null {
  const { lineStart, lineEnd } = getLineBounds(value, selectionStart, selectionEnd);

  const beforeCursor = value.slice(lineStart, selectionStart);
  const afterCursorOnLine = value.slice(selectionEnd, lineEnd);

  const bulletMatch = beforeCursor.match(BULLET_LINE_RE);
  if (bulletMatch) {
    const [, indent, marker, content] = bulletMatch;
    if (content.trim() === "" && afterCursorOnLine.trim() === "") {
      const nextValue = value.slice(0, lineStart) + value.slice(lineEnd);
      return {
        value: nextValue,
        selectionStart: lineStart,
        selectionEnd: lineStart,
      };
    }
    const nextMarker = marker === "-" || marker === "*" ? "•" : marker;
    const insertion = `\n${indent}${nextMarker} `;
    const nextValue =
      value.slice(0, selectionStart) + insertion + value.slice(selectionEnd);
    const cursor = selectionStart + insertion.length;
    return { value: nextValue, selectionStart: cursor, selectionEnd: cursor };
  }

  const orderedMatch = beforeCursor.match(ORDERED_LINE_RE);
  if (orderedMatch) {
    const [, indent, numStr, punct, content] = orderedMatch;
    if (content.trim() === "" && afterCursorOnLine.trim() === "") {
      const nextValue = value.slice(0, lineStart) + value.slice(lineEnd);
      return {
        value: nextValue,
        selectionStart: lineStart,
        selectionEnd: lineStart,
      };
    }
    const nextNum = Number.parseInt(numStr, 10) + 1;
    const insertion = `\n${indent}${nextNum}${punct} `;
    const nextValue =
      value.slice(0, selectionStart) + insertion + value.slice(selectionEnd);
    const cursor = selectionStart + insertion.length;
    return { value: nextValue, selectionStart: cursor, selectionEnd: cursor };
  }

  return null;
}

/**
 * Indents or outdents list lines with Tab / Shift+Tab.
 * Returns null if none of the selected lines are list items (allowing normal Tab navigation).
 */
export function handleListIndent(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  outdent: boolean,
): ComposerEditResult | null {
  const { lineStart, lineEnd } = getLineBounds(value, selectionStart, selectionEnd);
  const block = value.slice(lineStart, lineEnd);
  const lines = block.split("\n");

  const hasListLine = lines.some(
    (line) => BULLET_LINE_RE.test(line) || ORDERED_LINE_RE.test(line),
  );
  if (!hasListLine) return null;

  let firstDelta = 0;
  let totalDelta = 0;

  const nextLines = lines.map((line, index) => {
    if (outdent) {
      const match = line.match(/^( {1,2})/);
      const removed = match ? match[1].length : 0;
      if (index === 0) firstDelta = -removed;
      totalDelta -= removed;
      return line.slice(removed);
    }
    if (index === 0) firstDelta = LIST_INDENT.length;
    totalDelta += LIST_INDENT.length;
    return `${LIST_INDENT}${line}`;
  });

  if (totalDelta === 0) return null;

  const nextBlock = nextLines.join("\n");
  const nextValue = value.slice(0, lineStart) + nextBlock + value.slice(lineEnd);
  const nextStart = Math.max(lineStart, selectionStart + firstDelta);
  const nextEnd = Math.max(nextStart, selectionEnd + totalDelta);

  return { value: nextValue, selectionStart: nextStart, selectionEnd: nextEnd };
}

/**
 * Normalizes visual bullets ("• ") back to Markdown ("- ") on submit so chat
 * rendering and ACP agents receive standard Markdown lists.
 */
export function normalizeBulletsForMarkdown(text: string): string {
  return text.replace(/^(\s*)• /gm, "$1- ");
}
