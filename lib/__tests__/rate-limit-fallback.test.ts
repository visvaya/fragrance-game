import { describe, expect, it } from "vitest";

import { createFallbackLimiter } from "../rate-limit-fallback";

const rule = { requests: 2, windowMs: 60_000 };

/** A limiter whose clock the test moves. */
const limiterAt = (startMs: number) => {
  let nowMs = startMs;
  const allows = createFallbackLimiter(() => nowMs, 3);
  return {
    allows,
    wait: (ms: number) => {
      nowMs += ms;
    },
  };
};

describe("createFallbackLimiter", () => {
  it("allows the rule's number of requests in one window, then refuses", () => {
    const { allows } = limiterAt(0);

    expect([
      allows("search", "a", rule),
      allows("search", "a", rule),
      allows("search", "a", rule),
    ]).toEqual([true, true, false]);
  });

  it("starts a new window when the old one has passed", () => {
    const { allows, wait } = limiterAt(0);
    allows("search", "a", rule);
    allows("search", "a", rule);

    wait(60_000);

    expect(allows("search", "a", rule)).toBe(true);
  });

  it("counts each scope and key on its own", () => {
    const { allows } = limiterAt(0);
    allows("search", "a", rule);
    allows("search", "a", rule);

    expect(allows("search", "b", rule)).toBe(true);
    expect(allows("api", "a", rule)).toBe(true);
  });

  it("keeps the counts of running windows when new keys reach its bound", () => {
    const { allows } = limiterAt(0);
    allows("search", "a", rule);
    allows("search", "a", rule);
    allows("search", "b", rule);
    allows("search", "c", rule);

    expect(allows("search", "d", rule)).toBe(true);
    expect(allows("search", "a", rule)).toBe(false);
  });

  it("makes room for a new key by dropping ended windows", () => {
    const { allows, wait } = limiterAt(0);
    allows("search", "a", rule);
    allows("search", "b", rule);
    allows("search", "c", rule);
    wait(60_000);

    allows("search", "d", rule);
    allows("search", "d", rule);

    expect(allows("search", "d", rule)).toBe(false);
  });
});
