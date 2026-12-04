import { execFileSync } from "node:child_process";

/** Paths of the files git tracks, relative to the repository root. */
export function trackedFiles(): string[] {
  return execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n");
}

/**
 * Prints each problem of a check script to stderr and returns the script's exit code.
 * @param problems - Messages that name the fix; none means the check passed.
 * @returns 0 when there are no problems, 1 otherwise.
 */
export function reportProblems(problems: readonly string[]): number {
  for (const problem of problems) console.error(problem);
  return problems.length === 0 ? 0 : 1;
}
