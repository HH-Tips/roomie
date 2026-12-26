import { describe, expect, it } from "vitest";
import { mergeBackendDrawerState } from "@/hooks/useDrawerLifecycle";
import type { DrawerState } from "@/types";

const baseState: DrawerState = {
  isOpen: true,
  isPinned: false,
  isFullscreenSuppressed: false,
  isNormalWindow: false,
  supportsAnchoredDrawer: true,
  status: "running",
  pendingApprovals: 2,
  permissionProfile: "ask",
};

describe("mergeBackendDrawerState", () => {
  it("returns the exact previous reference when backend-owned fields are unchanged", () => {
    const incoming: DrawerState = {
      ...baseState,
      status: "idle",
      pendingApprovals: 0,
    };

    const merged = mergeBackendDrawerState(baseState, incoming);
    expect(merged).toBe(baseState);
  });

  it("merges changed backend fields while preserving local status and pendingApprovals", () => {
    const incoming: DrawerState = {
      ...baseState,
      isOpen: false,
      isPinned: true,
      permissionProfile: "full_auto",
      status: "idle",
      pendingApprovals: 0,
    };

    const merged = mergeBackendDrawerState(baseState, incoming);
    expect(merged).not.toBe(baseState);
    expect(merged.isOpen).toBe(false);
    expect(merged.isPinned).toBe(true);
    expect(merged.permissionProfile).toBe("full_auto");
    expect(merged.status).toBe("running");
    expect(merged.pendingApprovals).toBe(2);
  });
});
