import { describe, expect, it, vi } from "vitest";
import { reportProblems } from "./report-problems";

describe("reportProblems", () => {
  it("passes when there are no problems", () => {
    expect(reportProblems([])).toBe(0);
  });

  it("prints every problem and fails", () => {
    const printed = vi.spyOn(console, "error").mockReturnValue(undefined);
    expect(reportProblems(["first", "second"])).toBe(1);
    expect(printed.mock.calls).toEqual([["first"], ["second"]]);
  });
});
