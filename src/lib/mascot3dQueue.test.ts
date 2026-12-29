import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scheduleMascot3DInit } from "@/lib/mascot3dQueue";

describe("scheduleMascot3DInit", () => {
  let frames: Array<() => void> = [];

  beforeEach(() => {
    frames = [];
    vi.stubGlobal("window", {
      requestAnimationFrame: (cb: () => void) => {
        frames.push(cb);
        return frames.length;
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("runs queued tasks FIFO one per animation frame", () => {
    const order: string[] = [];
    scheduleMascot3DInit(() => order.push("first"));
    scheduleMascot3DInit(() => order.push("second"));
    scheduleMascot3DInit(() => order.push("third"));

    expect(order).toEqual([]);
    expect(frames.length).toBe(1);

    frames.shift()!();
    expect(order).toEqual(["first"]);
    expect(frames.length).toBe(1);

    frames.shift()!();
    expect(order).toEqual(["first", "second"]);
    expect(frames.length).toBe(1);

    frames.shift()!();
    expect(order).toEqual(["first", "second", "third"]);
    expect(frames.length).toBe(0);
  });

  it("skips cancelled tasks without stalling later ones", () => {
    const order: string[] = [];
    scheduleMascot3DInit(() => order.push("first"));
    const cancelSecond = scheduleMascot3DInit(() => order.push("second"));
    scheduleMascot3DInit(() => order.push("third"));

    cancelSecond();

    frames.shift()!();
    expect(order).toEqual(["first"]);
    expect(frames.length).toBe(1);

    frames.shift()!();
    expect(order).toEqual(["first", "third"]);
    expect(frames.length).toBe(0);
  });

  it("continues draining the queue if a task throws", () => {
    const order: string[] = [];
    scheduleMascot3DInit(() => {
      order.push("boom");
      throw new Error("init failed");
    });
    scheduleMascot3DInit(() => order.push("recovered"));

    expect(() => frames.shift()!()).toThrow("init failed");
    expect(order).toEqual(["boom"]);
    expect(frames.length).toBe(1);

    frames.shift()!();
    expect(order).toEqual(["boom", "recovered"]);
    expect(frames.length).toBe(0);
  });
});
