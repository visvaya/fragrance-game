// Keeps every code file under the type check: a tracked JavaScript file must be listed in ALLOWED_JS.
// Usage: tsx scripts/check-typed-files.ts
import { isMainModule } from "./is-main";
import { reportProblems, trackedFiles } from "./check-runner";

/** Tracked JavaScript files that stay JavaScript, each with the reason. They are checked by tsc (checkJs) unless the reason says otherwise. */
const ALLOWED_JS: Readonly<Record<string, string>> = {
  "lint/eauxle-plugin.mjs":
    "oxlint JS plugin format; the plugin API has no usable types for TypeScript",
  "lint/shared-plugin.mjs":
    "verbatim copy of the shared oxlint plugin, kept equal to its source; excluded from tsc as vendored code",
  "scripts/check-node-version.mjs":
    "preinstall guard: must run on a Node release too old for TypeScript",
  "stryker.config.mjs":
    "Stryker config: its loader takes JavaScript or JSON config files",
};

const JS_FILE = /\.(?:js|mjs|cjs|jsx)$/;

/**
 * Tracked JavaScript files (outside public/) that are not in the allowlist.
 * @param files - Paths from `git ls-files`.
 * @param allowed - Allowed paths mapped to their reasons.
 */
export function untypedFileProblems(
  files: readonly string[],
  allowed: Readonly<Record<string, string>>,
): string[] {
  return files
    .filter(
      (file) =>
        JS_FILE.test(file) &&
        !file.startsWith("public/") &&
        !Object.hasOwn(allowed, file),
    )
    .map(
      (file) =>
        `${file} is JavaScript: rewrite it in TypeScript, or add it to ALLOWED_JS in scripts/check-typed-files.ts with the reason.`,
    );
}

function main(): number {
  return reportProblems(untypedFileProblems(trackedFiles(), ALLOWED_JS));
}

if (isMainModule(import.meta.url, process.argv[1])) process.exitCode = main();
