// Fails when Playwright JSON reports list more skipped tests than the budget allows. A skipped test
// proves nothing, and conditional skips tend to multiply until a suite passes without testing
// anything, so CI holds the count at the budget (0 unless a run says otherwise).
// Usage: tsx scripts/check-skipped-tests.ts <budget> <report.json>...
import { readFileSync } from "node:fs";

import { z } from "zod";

import { isMainModule } from "./is-main";

type Suite = {
  specs?:
    | {
        file: string;
        tests: { projectName: string; status: string }[];
        title: string;
      }[]
    | undefined;
  suites?: Suite[] | undefined;
};

const suiteSchema: z.ZodType<Suite> = z.lazy(() =>
  z.object({
    specs: z
      .array(
        z.object({
          file: z.string(),
          tests: z.array(
            z.object({ projectName: z.string(), status: z.string() }),
          ),
          title: z.string(),
        }),
      )
      .optional(),
    suites: z.array(suiteSchema).optional(),
  }),
);

const reportSchema = z.object({ suites: z.array(suiteSchema) });

function collect(suite: Suite): string[] {
  const own = (suite.specs ?? []).flatMap((spec) =>
    spec.tests
      .filter((test) => test.status === "skipped")
      .map((test) => `${spec.file} [${test.projectName}] ${spec.title}`),
  );
  return [...own, ...(suite.suites ?? []).flatMap((child) => collect(child))];
}

/**
 * Skipped tests of a Playwright JSON report, as "file [project] title".
 * @param report - The parsed JSON report; anything else throws.
 */
export function skippedTests(report: unknown): string[] {
  return reportSchema.parse(report).suites.flatMap((suite) => collect(suite));
}

function main(): number {
  const [budgetArgument, ...files] = process.argv.slice(2);
  const budget = Number(budgetArgument);
  if (!Number.isInteger(budget) || budget < 0 || files.length === 0) {
    console.error(
      "Usage: tsx scripts/check-skipped-tests.ts <budget> <report.json>...",
    );
    return 2;
  }
  const skipped = files.flatMap((file) =>
    skippedTests(JSON.parse(readFileSync(file, "utf8"))),
  );
  if (skipped.length <= budget) return 0;
  console.error(
    `${skipped.length} skipped tests, budget ${budget}: make each one run or remove it.`,
  );
  for (const test of skipped) console.error(`  ${test}`);
  return 1;
}

if (isMainModule(import.meta.url, process.argv[1])) process.exitCode = main();
