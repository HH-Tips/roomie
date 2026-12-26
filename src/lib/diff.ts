/**
 * Extracts the starting new-file line number from the first unified diff hunk header.
 */
export function extractFirstHunkLine(unified: string): number | undefined {
  if (!unified) return undefined;
  const match = unified.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/m);
  if (!match) return undefined;
  const line = Number.parseInt(match[1], 10);
  return Number.isFinite(line) && line > 0 ? line : undefined;
}
