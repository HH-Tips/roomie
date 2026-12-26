import { describe, expect, it } from "vitest";
import { extractFirstHunkLine } from "@/lib/diff";

describe("diff helpers", () => {
  it("extracts the first new-file hunk line", () => {
    const unified = [
      "--- a/src/app.ts",
      "+++ b/src/app.ts",
      "@@ -10,4 +42,7 @@ function foo() {",
      "-old",
      "+new",
      "@@ -90,2 +120,3 @@",
    ].join("\n");
    expect(extractFirstHunkLine(unified)).toBe(42);
  });

  it("supports single-line hunks without comma counts", () => {
    expect(extractFirstHunkLine("@@ -1 +7 @@\n-a\n+b")).toBe(7);
  });

  it("returns undefined when no valid hunk header is present", () => {
    expect(extractFirstHunkLine("")).toBeUndefined();
    expect(extractFirstHunkLine("plain text diff")).toBeUndefined();
    expect(extractFirstHunkLine("@@ -1 +0 @@")).toBeUndefined();
  });
});
