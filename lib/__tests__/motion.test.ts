import { afterEach, describe, expect, it, vi } from "vitest";

import { scrollBehavior } from "../motion";

describe("scrollBehavior", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    [true, "instant"],
    [false, "smooth"],
  ])("with reduced motion %s is %s", (matches, behavior) => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: matches && query === "(prefers-reduced-motion: reduce)",
    }));

    expect(scrollBehavior()).toBe(behavior);
  });
});
