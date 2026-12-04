// Plants one known violation per quality gate and requires that gate to fail on it, naming the planted
// file. A gate that passes on its canary checks nothing: fix the gate, never the canary.
// Usage: tsx scripts/gate-canaries.ts            (refuses to start on a dirty working tree)
// Not covered here, each with its reason:
// - secret scan: gitleaks runs as gitleaks-action over the commits of a pull request
//   (security-scan.yml), so a canary would need a pushed commit holding a token-shaped value;
// - coverage thresholds: a canary would need a full test run per threshold, the most expensive gate;
// - start-up JS budget and SEO guards: they measure the built app and fixed pages, not planted files;
// - knip in its default mode: the production mode is the stricter one, and it has a canary;
// - Markdown links (lychee), the pull request title (commitlint) and version:check: they read the
//   network, the pull request or the version history, not files of the checkout;
// - Python coverage (pytest fail_under): like the coverage thresholds above, a full test run;
// - pip-audit and pnpm audit: they read advisories, and a planted vulnerable package would need
//   an install.
// The em dash and emoji canary covers the `staged` mode of scripts/check-text.ts (the pre-commit
// hook); CI runs its `since <base>` mode, which reads commits, and a canary for it would have to
// commit in the checkout. Both modes share the same character test.
// Untracked files are invisible to the checks that list files through git (character scan, typed
// files, comment language), so every planted file is staged and unstaged again in `finally`.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { isMainModule } from "./is-main";

/** One gate, the files that break it and the text its output must hold. */
export type Canary = {
  /** Text appended to an existing file and removed afterwards (for rules scoped to named modules). */
  append?: { path: string; text: string };
  command: readonly string[];
  env?: Readonly<Record<string, string>>;
  /** Every string must appear in the gate's output; the first is the planted file. */
  expect: readonly string[];
  /** New files to plant, path relative to the app root. */
  files: Readonly<Record<string, string>>;
  gate: string;
};

const EM_DASH = String.fromCodePoint(0x20_14);
const DUPLICATED_BODY = [
  "  const totals: number[] = [];",
  "  for (const value of values) {",
  "    const doubled = value * 2;",
  "    const shifted = doubled + 7;",
  "    const clamped = Math.min(shifted, 100);",
  "    totals.push(clamped);",
  "  }",
  "  const sum = totals.reduce((a, b) => a + b, 0);",
  "  const mean = sum / Math.max(totals.length, 1);",
  "  return Math.round(mean * 100) / 100;",
].join("\n");
const SKIP_ENV = { SKIP_ENV_VALIDATION: "1" };

export const CANARIES: readonly Canary[] = [
  {
    command: ["pnpm", "typecheck"],
    env: SKIP_ENV,
    expect: ["lib/gate-canary-type.ts"],
    files: {
      "lib/gate-canary-type.ts": 'export const gateCanary: number = "x";\n',
    },
    gate: "type check",
  },
  {
    command: ["pnpm", "lint:strict"],
    expect: [
      "lib/gate-canary-lint.ts",
      "no-floating-promises",
      "no-explicit-any",
    ],
    files: {
      "lib/gate-canary-lint.ts": [
        "/** Canary. */",
        "export async function gateCanaryLoad(): Promise<number> {",
        "  return 1;",
        "}",
        "/** Canary. */",
        "export function gateCanaryRun(value: any): unknown {",
        "  gateCanaryLoad();",
        "  return value;",
        "}",
        "",
      ].join("\n"),
    },
    gate: "type-aware lint",
  },
  {
    command: ["pnpm", "lint:strict"],
    expect: [
      "lib/game/gate-canary-layer.ts",
      "no-restricted-imports",
      "no-restricted-properties",
    ],
    files: {
      "lib/game/gate-canary-layer.ts": [
        'import { gameHeader } from "@/components/game/game-header";',
        "",
        "/** Canary. */",
        "export function gateCanaryNow(): unknown {",
        "  return [gameHeader, Date.now()];",
        "}",
        "",
      ].join("\n"),
    },
    gate: "layer boundaries",
  },
  {
    command: ["pnpm", "exec", "knip", "--production"],
    expect: ["lib/gate-canary-dead.ts"],
    files: {
      "lib/gate-canary-dead.test.ts": [
        'import { expect, it } from "vitest";',
        "",
        'import { gateCanaryDead } from "./gate-canary-dead";',
        "",
        'it("calls the canary", () => {',
        "  expect(gateCanaryDead()).toBe(1);",
        "});",
        "",
      ].join("\n"),
      "lib/gate-canary-dead.ts":
        "/** Canary. */\nexport function gateCanaryDead(): number {\n  return 1;\n}\n",
    },
    gate: "dead code (production)",
  },
  {
    command: ["pnpm", "lint:duplicates"],
    expect: ["lib/gate-canary-dup.ts"],
    files: {
      "lib/gate-canary-dup.ts": [
        "/** Canary. */",
        "export function gateCanaryFirst(values: number[]): number {",
        DUPLICATED_BODY,
        "}",
        "/** Canary. */",
        "export function gateCanarySecond(values: number[]): number {",
        DUPLICATED_BODY,
        "}",
        "",
      ].join("\n"),
    },
    gate: "duplication",
  },
  {
    command: ["pnpm", "exec", "tsx", "scripts/check-text.ts", "staged"],
    expect: ["lib/gate-canary-text.ts"],
    files: {
      "lib/gate-canary-text.ts": `/** Canary ${EM_DASH} planted dash. */\nexport const gateCanaryText = 1;\n`,
    },
    gate: "em dash and emoji scan",
  },
  {
    command: ["pnpm", "format:check"],
    expect: ["lib/gate-canary-format.ts", "scripts/gate-canary-format.ts"],
    files: {
      "lib/gate-canary-format.ts": "export const   gateCanaryFormat = {a:1}\n",
      "scripts/gate-canary-format.ts":
        "export const   gateCanaryFormat = {a:1}\n",
    },
    gate: "format",
  },
  {
    command: ["pnpm", "lint:markdown"],
    expect: ["docs/gate-canary.md"],
    files: { "docs/gate-canary.md": "#Canary heading without a space\n" },
    gate: "markdown lint",
  },
  {
    command: ["pnpm", "lint:comment-language"],
    expect: ["lib/gate-canary-comment.ts"],
    files: {
      "lib/gate-canary-comment.ts":
        "// Ten komentarz jest napisany po polsku, więc bramka języka komentarzy musi go odrzucić.\nexport const gateCanaryComment = 1;\n",
    },
    gate: "comment language",
  },
  {
    command: ["pnpm", "lint:typed-files"],
    expect: ["lib/gate-canary-js.js"],
    files: { "lib/gate-canary-js.js": "export const gateCanaryJs = 1;\n" },
    gate: "typed files",
  },
  {
    command: ["pnpm", "lint:public-assets"],
    expect: ["gate-canary.txt"],
    files: { "public/gate-canary.txt": "canary\n" },
    gate: "unused public assets",
  },
  {
    command: ["uv", "run", "ruff", "check", "."],
    expect: ["scripts/gate_canary_ruff.py", "S101"],
    files: {
      "scripts/gate_canary_ruff.py":
        '"""Canary."""\n\n\ndef gate_canary_ruff(value: int) -> int:\n    assert value\n    return value\n',
    },
    gate: "ruff lint",
  },
  {
    command: ["uv", "run", "ruff", "format", "--check", "."],
    expect: ["scripts/gate_canary_format.py"],
    files: {
      "scripts/gate_canary_format.py": '"""Canary."""\nGATE_CANARY = {"a":1}\n',
    },
    gate: "ruff format",
  },
  {
    command: ["uv", "run", "mypy"],
    expect: ["scripts/gate_canary_mypy.py"],
    files: {
      "scripts/gate_canary_mypy.py":
        '"""Canary."""\n\n\ndef gate_canary_mypy(value):\n    return value\n',
    },
    gate: "mypy strict",
  },
  {
    command: ["uv", "run", "vulture"],
    expect: ["scripts/gate_canary_vulture.py"],
    files: {
      "scripts/gate_canary_vulture.py":
        '"""Canary."""\n\n\ndef gate_canary_unused() -> int:\n    return 1\n',
    },
    gate: "vulture",
  },
  {
    append: {
      path: "scripts/catalogue/xsolve.py",
      text: "\nimport requests  # gate canary\n",
    },
    command: ["uv", "run", "lint-imports"],
    env: { PYTHONPATH: "scripts" },
    expect: ["catalogue.xsolve", "requests"],
    files: {},
    gate: "import-linter",
  },
];

type Run = { output: string; status: number };

function run(
  command: readonly string[],
  env: Readonly<Record<string, string>> = {},
): Run {
  const [program = "", ...args] = command;
  const result = spawnSync(program, args, {
    encoding: "utf8",
    env: { ...process.env, ...env },
    // pnpm and uv are .cmd shims on Windows, which spawn finds only through a shell.
    shell: process.platform === "win32",
  });
  const output =
    `${result.stdout}${result.stderr}${result.error?.message ?? ""}`.replaceAll(
      String.fromCodePoint(92),
      "/",
    );
  return { output, status: result.status ?? 1 };
}

function git(...args: string[]): string {
  return run(["git", ...args]).output.trim();
}

/**
 * Problems of one canary run: a gate that passed, or failed without naming what was planted.
 * @param canary - The canary that ran.
 * @param result - Exit status and output of its gate.
 */
export function canaryProblems(canary: Canary, result: Run): string[] {
  if (result.status === 0)
    return [
      `${canary.gate}: passed on its canary, so the gate is blind (fix the gate)`,
    ];
  return canary.expect
    .filter((text) => !result.output.includes(text))
    .map(
      (text) =>
        `${canary.gate}: failed, but its output does not name "${text}" (a failure caused by something else does not count)`,
    );
}

function plantAndRun(canary: Canary): string[] {
  const paths = Object.keys(canary.files);
  const original = canary.append
    ? readFileSync(canary.append.path, "utf8")
    : undefined;
  try {
    for (const [file, text] of Object.entries(canary.files)) {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, text);
    }
    if (canary.append && original !== undefined)
      writeFileSync(canary.append.path, original + canary.append.text);
    if (paths.length > 0) git("add", "--", ...paths);
    return canaryProblems(canary, run(canary.command, canary.env));
  } finally {
    if (paths.length > 0) git("reset", "-q", "--", ...paths);
    for (const file of paths) rmSync(file, { force: true });
    if (canary.append && original !== undefined)
      writeFileSync(canary.append.path, original);
  }
}

function main(): number {
  if (git("status", "--porcelain") !== "") {
    console.error(
      "gate-canaries: the working tree is not clean; commit or move your changes first. After an interrupted run: git reset -q, delete the *gate-canary* and *gate_canary* files, and restore scripts/catalogue/xsolve.py.",
    );
    return 1;
  }
  const gateProblems = CANARIES.flatMap((canary) => {
    // A gate that already fails would pass every canary trivially.
    const clean = run(canary.command, canary.env);
    const found =
      clean.status === 0
        ? plantAndRun(canary)
        : [
            `${canary.gate}: fails on the clean checkout, so its canary proves nothing:\n${clean.output.slice(-2000)}`,
          ];
    console.log(`${found.length === 0 ? "ok  " : "FAIL"} ${canary.gate}`);
    return found;
  });
  const leftovers =
    git("status", "--porcelain") === ""
      ? []
      : [
          "the working tree is not clean after the run: a planted file was left behind",
        ];
  const problems = [...gateProblems, ...leftovers];
  for (const problem of problems) console.error(problem);
  return problems.length === 0 ? 0 : 1;
}

if (isMainModule(import.meta.url, process.argv[1])) process.exitCode = main();
