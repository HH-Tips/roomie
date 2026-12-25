import { describe, expect, it } from "vitest";
import {
  extractLastMascotEmotion,
  stripMascotEmotionTokens,
} from "@/lib/mascotEmotion";

describe("mascotEmotion", () => {
  it("extracts the last valid standalone emotion outside code blocks", () => {
    expect(extractLastMascotEmotion("Hello :happy: and then :love:!")).toBe("love");
    expect(extractLastMascotEmotion("No emotions here")).toBeNull();
    expect(extractLastMascotEmotion("Ignore `code :cry:` and ```\n:sad:\n```")).toBeNull();
    expect(extractLastMascotEmotion("URL foo:happy:bar should be ignored")).toBeNull();
    expect(extractLastMascotEmotion("Valid :surprised: before `:sad:`")).toBe("surprised");
  });

  it("strips valid emotion tokens cleanly while preserving code segments", () => {
    expect(stripMascotEmotionTokens("Great job :happy:!")).toBe("Great job!");
    expect(stripMascotEmotionTokens(":love: Thanks for waiting.")).toBe(
      "Thanks for waiting.",
    );
    expect(stripMascotEmotionTokens("Use `:happy:` literally")).toBe(
      "Use `:happy:` literally",
    );
    expect(stripMascotEmotionTokens("Unknown :wink: stays")).toBe(
      "Unknown :wink: stays",
    );
  });
});
