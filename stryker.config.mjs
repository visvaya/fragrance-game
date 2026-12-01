// Mutation testing of critical game logic: checks that the unit tests fail when the logic changes.
// Advisory, not part of the gate: `pnpm test:mutation`, reports in reports/mutation/.
const config = {
  concurrency: 2,
  coverageAnalysis: "perTest",
  htmlReporter: { fileName: "reports/mutation/index.html" },
  // Kept out of the sandbox copy: the Python environment, build output and test artefacts.
  ignorePatterns: [
    "/.venv",
    "/.next",
    "/reports",
    "/coverage",
    "/test-results",
    "/playwright-report",
  ],
  jsonReporter: { fileName: "reports/mutation/mutation.json" },
  mutate: [
    "lib/game/scoring.ts",
    "lib/game/clue-reveal.ts",
    "lib/game/guess-feedback.ts",
    "lib/game/game-result.ts",
    "lib/game/game-session-state.ts",
    "lib/auth/guest-ticket-token.ts",
  ],
  plugins: ["@stryker-mutator/vitest-runner"],
  reporters: ["clear-text", "progress", "html", "json"],
  tempDirName: "reports/stryker-tmp",
  testRunner: "vitest",
  // TypeScript 7 has no compiler API, which Stryker 10 calls to rewrite tsconfig project
  // references (stryker-js #6110). This project has no references, so a missing file skips it.
  tsconfigFile: "tsconfig.stryker-none.json",
  vitest: { configFile: "vitest.config.mts", related: true },
};

export default config;
