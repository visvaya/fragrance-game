import { describe, expect, it } from "vitest";

import { deriveRateLimitKey, rateLimitKey } from "./rate-limit-key";

const KEY = deriveRateLimitKey("s".repeat(32));

describe("rateLimitKey", () => {
  it("does not reveal the IP address or the player id it counts", () => {
    for (const identifier of [
      "203.0.113.7",
      "2001:db8::1",
      "5f0c7a52-3c1e-4a8e-9a55-0d6f2a9f4b11",
    ]) {
      const key = rateLimitKey(KEY, identifier);
      expect(key).not.toContain(identifier);
      expect(key).toMatch(/^[\w-]{43}$/);
    }
  });

  it("gives one identifier the same key and two identifiers different keys", () => {
    expect(rateLimitKey(KEY, "203.0.113.7")).toBe(
      rateLimitKey(KEY, "203.0.113.7"),
    );
    expect(rateLimitKey(KEY, "203.0.113.7")).not.toBe(
      rateLimitKey(KEY, "203.0.113.8"),
    );
  });

  it("depends on the server secret, so the keys cannot be recomputed without it", () => {
    const otherKey = deriveRateLimitKey("o".repeat(32));
    expect(rateLimitKey(KEY, "203.0.113.7")).not.toBe(
      rateLimitKey(otherKey, "203.0.113.7"),
    );
  });
});
