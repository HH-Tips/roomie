import { describe, expect, it } from "vitest";
import { parseCommandArgs } from "@/lib/commandArgs";

describe("parseCommandArgs", () => {
  it("parses simple whitespace-separated args", () => {
    expect(parseCommandArgs("--flag value -x")).toEqual(["--flag", "value", "-x"]);
    expect(parseCommandArgs("   ")).toEqual([]);
  });

  it("handles single quotes, double quotes, and escapes", () => {
    expect(parseCommandArgs(`--dir "/tmp/my dir" --note 'hello world'`)).toEqual([
      "--dir",
      "/tmp/my dir",
      "--note",
      "hello world",
    ]);
    expect(parseCommandArgs(String.raw`a\ b "c\"d"`)).toEqual(["a b", 'c"d']);
  });

  it("throws on unclosed quotes", () => {
    expect(() => parseCommandArgs('--bad "unterminated')).toThrow(
      /Unclosed quote/i,
    );
  });
});
