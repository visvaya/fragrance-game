import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Warning period: the file must be renewed this long before it expires. */
const RENEW_BEFORE_DAYS = 30;
/** RFC 9116 recommends an expiry less than a year ahead. */
const MAX_AHEAD_DAYS = 366;

const fields = new Map(
  readFileSync("public/.well-known/security.txt", "utf8")
    .split("\n")
    .filter((line) => line.includes(": "))
    .map(
      (line) =>
        [
          line.slice(0, line.indexOf(": ")),
          line.slice(line.indexOf(": ") + 2),
        ] as const,
    ),
);

describe("security.txt (RFC 9116)", () => {
  it("names a contact and the policy", () => {
    expect(fields.get("Contact")?.startsWith("https://")).toBe(true);
    expect(fields.get("Policy")?.startsWith("https://")).toBe(true);
  });

  it(`expires between ${RENEW_BEFORE_DAYS} and ${MAX_AHEAD_DAYS} days from now; renew it with a date under a year ahead`, () => {
    const expires = Date.parse(fields.get("Expires") ?? "");
    const now = Date.now();
    expect(expires).toBeGreaterThan(now + RENEW_BEFORE_DAYS * DAY_MS);
    expect(expires).toBeLessThanOrEqual(now + MAX_AHEAD_DAYS * DAY_MS);
  });
});
