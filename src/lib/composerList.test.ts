import { describe, expect, it } from "vitest";
import {
  handleListBackspace,
  handleListIndent,
  handleListNewline,
  handleListSpaceShortcut,
  normalizeBulletsForMarkdown,
} from "@/lib/composerList";

describe("composerList", () => {
  it("converts dash and ordered list starters on space", () => {
    expect(handleListSpaceShortcut("-", 1, 1)).toEqual({
      value: "  • ",
      selectionStart: 4,
      selectionEnd: 4,
    });
    expect(handleListSpaceShortcut("1.", 2, 2)).toEqual({
      value: "  1. ",
      selectionStart: 5,
      selectionEnd: 5,
    });
    expect(handleListSpaceShortcut("hello -", 7, 7)).toBeNull();
  });

  it("removes the entire marker on backspace", () => {
    expect(handleListBackspace("  • ", 4, 4)).toEqual({
      value: "",
      selectionStart: 0,
      selectionEnd: 0,
    });
    expect(handleListBackspace("  1. ", 5, 5)).toEqual({
      value: "",
      selectionStart: 0,
      selectionEnd: 0,
    });
  });

  it("continues and exits bulleted and numbered lists on Shift+Enter", () => {
    expect(handleListNewline("  • first", 9, 9)).toEqual({
      value: "  • first\n  • ",
      selectionStart: 14,
      selectionEnd: 14,
    });
    expect(handleListNewline("  1. first", 10, 10)).toEqual({
      value: "  1. first\n  2. ",
      selectionStart: 16,
      selectionEnd: 16,
    });
    expect(handleListNewline("  • ", 4, 4)).toEqual({
      value: "",
      selectionStart: 0,
      selectionEnd: 0,
    });
  });

  it("indents and outdents list items and normalizes visual bullets", () => {
    const indented = handleListIndent("• item", 0, 6, false);
    expect(indented?.value).toBe("  • item");
    const outdented = handleListIndent("  • item", 2, 8, true);
    expect(outdented?.value).toBe("• item");
    expect(handleListIndent("plain text", 0, 10, false)).toBeNull();
    expect(normalizeBulletsForMarkdown("  • one\n• two")).toBe("  - one\n- two");
  });
});
