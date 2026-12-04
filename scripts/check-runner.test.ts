import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it, vi } from "vitest";
import { reportProblems, trackedFiles } from "./check-runner";

describe("trackedFiles", () => {
  it("lists a path with non-ASCII letters as it is, without git's quoting", () => {
    const repo = mkdtempSync(path.join(tmpdir(), "tracked-"));
    try {
      const name = `g${String.fromCodePoint(0x1_42)}owny.ts`;
      writeFileSync(path.join(repo, name), "");
      execFileSync("git", ["init", "-q"], { cwd: repo });
      execFileSync("git", ["add", name], { cwd: repo });
      expect(trackedFiles(repo)).toEqual([name]);
    } finally {
      rmSync(repo, { force: true, recursive: true });
    }
  });
});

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
