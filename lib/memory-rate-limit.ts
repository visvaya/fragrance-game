/** A limit counted in this server instance's memory, without asking Redis. */
export type MemoryRule = {
  readonly requests: number;
  readonly windowMs: number;
};

type Window = {
  readonly count: number;
  readonly startMs: number;
  readonly windowMs: number;
};

/** Keys one instance tracks at most, so memory stays bounded. */
const MAX_TRACKED_KEYS = 10_000;

const hasEnded = (window: Window, nowMs: number): boolean =>
  nowMs - window.startMs >= window.windowMs;

/** The window after one more request: counted in the current window or opening a new one. */
const afterRequest = (
  window: Window | undefined,
  nowMs: number,
  rule: MemoryRule,
): Window =>
  window !== undefined && !hasEnded(window, nowMs)
    ? { ...window, count: window.count + 1 }
    : { count: 1, startMs: nowMs, windowMs: rule.windowMs };

/**
 * Makes a fixed-window limiter kept in memory. Each server instance counts only its own requests,
 * so it bounds a caller loosely: in front of Redis reads, and in place of the shared Redis limit
 * while Redis does not answer. When every tracked window is still running and the bound is
 * reached, a new key passes untracked: clearing the counts instead would let a flood of new keys
 * reset everyone's limit.
 * @param now - Clock in milliseconds.
 * @param maxKeys - Keys tracked at most.
 * @returns Whether a request of the key in the scope stays within the rule; counts it.
 */
export function createMemoryLimiter(
  now: () => number,
  maxKeys = MAX_TRACKED_KEYS,
): (scope: string, key: string, rule: MemoryRule) => boolean {
  const windows = new Map<string, Window>();
  return (scope, key, rule) => {
    const id = `${scope}:${key}`;
    const nowMs = now();
    if (!windows.has(id) && windows.size >= maxKeys) {
      for (const [trackedId, window] of windows) {
        if (hasEnded(window, nowMs)) windows.delete(trackedId);
      }
      if (windows.size >= maxKeys) return true;
    }
    const window = afterRequest(windows.get(id), nowMs, rule);
    windows.set(id, window);
    return window.count <= rule.requests;
  };
}
