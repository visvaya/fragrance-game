import { describe, expect, it } from "vitest";

import { CANARIES, canaryProblems } from "./gate-canaries";

const canary = {
  command: ["pnpm", "x"],
  expect: ["lib/a.ts", "rule-x"],
  files: { "lib/a.ts": "" },
  gate: "g",
};

describe("canaryProblems", () => {
  it("reports a gate that passed on its canary as blind", () => {
    expect(canaryProblems(canary, { output: "", status: 0 })).toEqual([
      "g: passed on its canary, so the gate is blind (fix the gate)",
    ]);
  });

  it("does not count a failure that does not name what was planted", () => {
    expect(
      canaryProblems(canary, { output: "lib/a.ts: other-rule", status: 1 }),
    ).toHaveLength(1);
  });

  it("accepts a failure that names the file and the rule", () => {
    expect(
      canaryProblems(canary, { output: "lib/a.ts:1:1 rule-x", status: 1 }),
    ).toEqual([]);
  });
});

describe("CANARIES", () => {
  it("plants only files with the canary name, so cleanup cannot touch real files", () => {
    const planted = CANARIES.flatMap((entry) => Object.keys(entry.files));
    expect(planted.every((file) => /gate[-_]canary/.test(file))).toBe(true);
    expect(new Set(planted).size).toBe(planted.length);
  });

  it("names the planted file first in each expectation", () => {
    for (const entry of CANARIES.filter(
      (item) => Object.keys(item.files).length > 0,
    )) {
      expect(
        Object.keys(entry.files).some((file) =>
          file.endsWith(entry.expect[0] ?? "?"),
        ),
      ).toBe(true);
    }
  });
});
