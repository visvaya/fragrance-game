import { describe, expect, it } from "vitest";

import { authErrorKey } from "@/lib/auth/auth-error-key";
import enMessages from "@/messages/en.json";
import plMessages from "@/messages/pl.json";

describe("authErrorKey", () => {
  it("returns a known code unchanged", () => {
    expect(authErrorKey("email_not_confirmed")).toBe("email_not_confirmed");
    expect(authErrorKey("invalid_credentials")).toBe("invalid_credentials");
  });

  it("falls back to the general message for an unknown or missing code", () => {
    expect(authErrorKey("some_new_code")).toBe("unknown");
    expect(authErrorKey("")).toBe("unknown");
    expect(authErrorKey(null)).toBe("unknown");
    expect(authErrorKey(undefined)).toBe("unknown");
  });

  it.each([
    ["English", enMessages],
    ["Polish", plMessages],
  ])(
    "only has %s messages for codes it knows, and the general one",
    (_name, messages) => {
      const catalogue = Object.keys(messages.Auth.errors);
      expect(catalogue).toContain("unknown");
      for (const key of catalogue) expect(authErrorKey(key)).toBe(key);
    },
  );
});
