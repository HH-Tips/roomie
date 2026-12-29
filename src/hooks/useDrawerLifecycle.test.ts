import { describe, expect, it } from "vitest";
import {
  mergeBackendDrawerState,
  resolveDrawerContentSuspended,
} from "@/hooks/useDrawerLifecycle";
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

describe("resolveDrawerContentSuspended", () => {
  it("keeps content suspended on initial closed state and while opening from closed", () => {
    expect(resolveDrawerContentSuspended(true, "closed", false)).toBe(true);
    expect(resolveDrawerContentSuspended(true, "opening", false)).toBe(true);
  });

  it("reveals content once open settles", () => {
    expect(resolveDrawerContentSuspended(true, "open", false)).toBe(false);
    expect(resolveDrawerContentSuspended(false, "open", false)).toBe(false);
  });

  it("keeps content visible during closing and suspends once closed settles", () => {
    expect(resolveDrawerContentSuspended(false, "closing", false)).toBe(false);
    expect(resolveDrawerContentSuspended(false, "closed", false)).toBe(true);
  });

  it("keeps content visible if reopened mid-close", () => {
    const duringClose = resolveDrawerContentSuspended(false, "closing", false);
    expect(duringClose).toBe(false);
    expect(resolveDrawerContentSuspended(duringClose, "opening", false)).toBe(false);
  });

  it("always keeps content unsuspended in normal window mode", () => {
    expect(resolveDrawerContentSuspended(true, "closed", true)).toBe(false);
    expect(resolveDrawerContentSuspended(true, "opening", true)).toBe(false);
    expect(resolveDrawerContentSuspended(true, "closing", true)).toBe(false);
    expect(resolveDrawerContentSuspended(false, "open", true)).toBe(false);
  });
});
