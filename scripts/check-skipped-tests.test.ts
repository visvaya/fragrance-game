import { describe, expect, it } from "vitest";
import { skippedTests } from "./check-skipped-tests";

const spec = (title: string, status: string, file = "e2e/a.spec.ts") => ({
  file,
  tests: [{ projectName: "chromium", status }],
  title,
});

describe("skippedTests", () => {
  it("lists the skipped tests of nested suites with file, project and title", () => {
    const report = {
      suites: [
        {
          specs: [spec("runs", "expected")],
          suites: [
            {
              specs: [spec("waits for data", "skipped", "e2e/b.spec.ts")],
              suites: [],
            },
          ],
        },
      ],
    };
    expect(skippedTests(report)).toEqual([
      "e2e/b.spec.ts [chromium] waits for data",
    ]);
  });

  it("does not count passed, failed or flaky tests", () => {
    const report = {
      suites: [
        {
          specs: [
            spec("a", "expected"),
            spec("b", "unexpected"),
            spec("c", "flaky"),
          ],
        },
      ],
    };
    expect(skippedTests(report)).toEqual([]);
  });

  it("rejects a file that is not a Playwright JSON report", () => {
    expect(() => skippedTests({ stats: {} })).toThrow(/suites/);
  });
});
