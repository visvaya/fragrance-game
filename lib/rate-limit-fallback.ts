/** A limit counted in this server instance's memory, for when Redis does not answer. */
export type FallbackRule = {
  readonly requests: number;
  readonly windowMs: number;
};

type Window = { readonly count: number; readonly startMs: number };

/** Keys one instance tracks at most; past that it forgets all, so memory stays bounded. */
const MAX_TRACKED_KEYS = 10_000;

/** The window after one more request: counted in the current window or opening a new one. */
const afterRequest = (
  window: Window | undefined,
  nowMs: number,
  rule: FallbackRule,
): Window =>
  window !== undefined && nowMs - window.startMs < rule.windowMs
    ? { count: window.count + 1, startMs: window.startMs }
    : { count: 1, startMs: nowMs };

/**
 * Makes a fixed-window limiter kept in memory. Each server instance counts only its own requests,
 * so it bounds a caller loosely; it stands in while the shared Redis limit is unavailable.
 * @param now - Clock in milliseconds.
 * @param maxKeys - Keys tracked at most before all are forgotten.
 * @returns Whether a request of the key in the scope stays within the rule; counts it.
 */
export function createFallbackLimiter(
  now: () => number,
  maxKeys = MAX_TRACKED_KEYS,
): (scope: string, key: string, rule: FallbackRule) => boolean {
  const windows = new Map<string, Window>();
  return (scope, key, rule) => {
    const id = `${scope}:${key}`;
    if (!windows.has(id) && windows.size >= maxKeys) windows.clear();
    const window = afterRequest(windows.get(id), now(), rule);
    windows.set(id, window);
    return window.count <= rule.requests;
  };
}
