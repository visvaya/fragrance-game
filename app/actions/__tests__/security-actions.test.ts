import { describe, expect, it, vi } from "vitest";

import { validatePasswordSafety } from "@/app/actions/security-actions";
import { checkRateLimit } from "@/lib/redis";

vi.mock("next/headers", () => ({
  headers: vi
    .fn()
    .mockResolvedValue(
      new Headers({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" }),
    ),
}));

vi.mock("@/lib/redis", () => ({
  checkRateLimit: vi.fn().mockResolvedValue(undefined),
}));

describe("validatePasswordSafety", () => {
  describe("rate limit", () => {
    it("counts each check against the client IP", async () => {
      await validatePasswordSafety("Eauxle!Fragrance2024$");
      expect(checkRateLimit).toHaveBeenCalledWith(
        "passwordCheck",
        "203.0.113.7",
      );
    });

    it("rejects without an answer once the limit is exceeded", async () => {
      vi.mocked(checkRateLimit).mockRejectedValueOnce(
        new Error("Rate limit exceeded"),
      );
      await expect(validatePasswordSafety("Passw0rd")).rejects.toThrow(
        "Rate limit exceeded",
      );
    });
  });

  describe("safe passwords", () => {
    it("returns isSafe: true for a strong password", async () => {
      const result = await validatePasswordSafety("Eauxle!Fragrance2024$");
      expect(result).toEqual({ isSafe: true });
    });

    it("returns isSafe: true for minimum length password (1 char)", async () => {
      const result = await validatePasswordSafety("x");
      expect(result).toEqual({ isSafe: true });
    });

    it("returns isSafe: true for exactly 128-char password", async () => {
      const result = await validatePasswordSafety("a".repeat(128));
      expect(result).toEqual({ isSafe: true });
    });

    it("returns isSafe: true for password with unicode characters", async () => {
      const result = await validatePasswordSafety("Château2024!Parfüm");
      expect(result).toEqual({ isSafe: true });
    });

    it("returns isSafe: true for password with spaces", async () => {
      const result = await validatePasswordSafety(
        "correct horse battery staple",
      );
      expect(result).toEqual({ isSafe: true });
    });
  });

  describe("common passwords", () => {
    it("returns isSafe: false for a known common password", async () => {
      // "Passw0rd" is in the COMMON_PASSWORDS list
      const result = await validatePasswordSafety("Passw0rd");
      expect(result).toEqual({ isSafe: false });
    });

    it("returns isSafe: false for another common password", async () => {
      // "Usuckballz1" is first entry in COMMON_PASSWORDS list
      const result = await validatePasswordSafety("Usuckballz1");
      expect(result).toEqual({ isSafe: false });
    });

    // The forms require a symbol, which almost no list entry has: the check must see past it.
    it.each(["Password1!", "Pass-word1", "!Password1?"])(
      "returns isSafe: false for a common password with symbols added (%s)",
      async (password) => {
        expect(await validatePasswordSafety(password)).toEqual({
          isSafe: false,
        });
      },
    );

    // Digits count: "Michael77!" is not the listed "Michael1".
    it("keeps the digits when comparing", async () => {
      expect(await validatePasswordSafety("Michael77!")).toEqual({
        isSafe: true,
      });
    });

    it.each(["passw0rd", "PASSW0RD"])(
      "ignores letter case (%s)",
      async (password) => {
        expect(await validatePasswordSafety(password)).toEqual({
          isSafe: false,
        });
      },
    );
  });

  describe("invalid input (schema rejection)", () => {
    it("returns isSafe: false for empty string", async () => {
      const result = await validatePasswordSafety("");
      expect(result).toEqual({ isSafe: false });
    });

    it("returns isSafe: false for password longer than 128 chars", async () => {
      const result = await validatePasswordSafety("a".repeat(129));
      expect(result).toEqual({ isSafe: false });
    });

    it("returns isSafe: false for non-string input (type coercion bypass attempt)", async () => {
      const result = await validatePasswordSafety(null as any);
      expect(result).toEqual({ isSafe: false });
    });
  });
});
