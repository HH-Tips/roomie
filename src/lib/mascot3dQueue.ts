type QueuedInit = {
  task: () => void;
  cancelled: boolean;
};

const queue: QueuedInit[] = [];
let scheduled = false;

function scheduleNextFrame(callback: () => void): void {
  if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
    window.requestAnimationFrame(callback);
  } else {
    setTimeout(callback, 16);
  }
}

function flushOne(): void {
  scheduled = false;
  while (queue.length > 0) {
    const entry = queue.shift()!;
    if (entry.cancelled) continue;
    try {
      entry.task();
    } finally {
      if (queue.length > 0 && !scheduled) {
        scheduled = true;
        scheduleNextFrame(flushOne);
      }
    }
    return;
  }
}

/**
 * Serializes heavy 3D/WebGL context initialization to at most one task per
 * animation frame so multiple mounted mascots don't stall the main thread.
 */
export function scheduleMascot3DInit(task: () => void): () => void {
  const entry: QueuedInit = { task, cancelled: false };
  queue.push(entry);
  if (!scheduled) {
    scheduled = true;
    scheduleNextFrame(flushOne);
  }
  return () => {
    entry.cancelled = true;
  };
}
