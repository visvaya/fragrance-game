import { describe, expect, it } from "vitest";

import { isRecentSignIn } from "../recent-sign-in";

const NOW_MS = 1_800_000_000_000;
const MAX_AGE_MS = 10 * 60_000;
const secondsAgo = (seconds: number) => NOW_MS / 1000 - seconds;
const check = (amr: unknown) => isRecentSignIn(amr, NOW_MS, MAX_AGE_MS);

describe("isRecentSignIn", () => {
  it("accepts a password sign-in inside the window", () => {
    expect(check([{ method: "password", timestamp: secondsAgo(30) }])).toBe(
      true,
    );
  });

  it("accepts an OAuth sign-in inside the window", () => {
    expect(check([{ method: "oauth", timestamp: secondsAgo(120) }])).toBe(true);
  });

  it("rejects a sign-in older than the window", () => {
    expect(check([{ method: "password", timestamp: secondsAgo(601) }])).toBe(
      false,
    );
  });

  it("accepts a sign-in exactly at the edge of the window", () => {
    expect(check([{ method: "password", timestamp: secondsAgo(600) }])).toBe(
      true,
    );
  });

  it("ignores anonymous entries, however fresh", () => {
    expect(check([{ method: "anonymous", timestamp: secondsAgo(1) }])).toBe(
      false,
    );
  });

  it("judges by the most recent non-anonymous entry, which comes first", () => {
    expect(
      check([
        { method: "anonymous", timestamp: secondsAgo(1) },
        { method: "password", timestamp: secondsAgo(60) },
        { method: "oauth", timestamp: secondsAgo(86_400) },
      ]),
    ).toBe(true);
    expect(
      check([
        { method: "password", timestamp: secondsAgo(86_400) },
        { method: "oauth", timestamp: secondsAgo(60) },
      ]),
    ).toBe(false);
  });

  it("tolerates a clock a little ahead, not a timestamp far in the future", () => {
    expect(check([{ method: "password", timestamp: secondsAgo(-30) }])).toBe(
      true,
    );
    expect(check([{ method: "password", timestamp: secondsAgo(-3600) }])).toBe(
      false,
    );
  });

  it.each([
    ["missing", undefined],
    ["null", null],
    ["not an array", "password"],
    ["empty", []],
    ["an entry without a method", [{ timestamp: secondsAgo(1) }]],
    ["a non-numeric timestamp", [{ method: "password", timestamp: "now" }]],
  ])("treats %s amr as not recent", (_, amr) => {
    expect(check(amr)).toBe(false);
  });
});
