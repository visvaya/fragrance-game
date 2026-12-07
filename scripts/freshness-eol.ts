// A release line against its end of support on endoflife.date, for the weekly freshness check.
import { z } from "zod";

import { sortedCopy } from "../lib/utils/collections.ts";

/** One day in milliseconds. */
export const DAY_MS = 24 * 60 * 60 * 1000;
const EOL_LEAD_DAYS = 365;

/** Outcome of one line check. */
export type EolOutcome = {
  readonly status: "ok" | "outdated" | "unreadable";
  readonly text: string;
};

const EolLineSchema = z.object({
  codename: z.string().nullable().optional(),
  eolFrom: z.string().nullable().optional(),
  isEol: z.boolean().nullable().optional(),
  isLts: z.boolean().nullable().optional(),
  name: z.string(),
});
export const EolProductSchema = z.object({
  result: z.object({ releases: z.array(EolLineSchema) }),
});

/** A release line as endoflife.date lists it. */
export type EolLine = z.infer<typeof EolLineSchema>;

// The line by name ("26"), codename ("bookworm") or a version inside it ("1.4.6" in "1.4").
const findLine = (
  lines: readonly EolLine[],
  cycle: string,
): EolLine | undefined => {
  const wanted = cycle.toLowerCase();
  const exact = lines.find(
    (line) => line.name === cycle || line.codename?.toLowerCase() === wanted,
  );
  return (
    exact ??
    sortedCopy(
      lines.filter((line) => cycle.startsWith(`${line.name}.`)),
      (a, b) => b.name.length - a.name.length,
    )[0]
  );
};

const isSupported = (line: EolLine, nowMs: number): boolean =>
  line.isEol !== true &&
  (line.eolFrom === null ||
    line.eolFrom === undefined ||
    Date.parse(line.eolFrom) > nowMs);

/**
 * Outcome of a release line against endoflife.date (lines newest first): out of support is outdated;
 * within a year of its end it is outdated only when a newer supported line exists to move to (for an
 * LTS line, a newer LTS line: a short regular line is no move for a project that chose LTS).
 * @param input - The line and the product's lines.
 * @param input.cycle - Line read from the repository, undefined when the pattern no longer matches.
 * @param input.lines - Lines of the product, newest first.
 * @param input.nowMs - Current time in milliseconds.
 */
export function eolResult(input: {
  readonly cycle: string | undefined;
  readonly lines: readonly EolLine[];
  readonly nowMs: number;
}): EolOutcome {
  const { cycle, lines, nowMs } = input;
  if (cycle === undefined || cycle === "")
    return {
      status: "unreadable",
      text: "line not found: fix file or pattern in the freshness list",
    };
  const line = findLine(lines, cycle);
  if (line === undefined)
    return {
      status: "unreadable",
      text: `line ${cycle} is not listed by endoflife.date`,
    };
  if (line.eolFrom === null || line.eolFrom === undefined)
    return {
      status: "ok",
      text: `line ${line.name} has no announced end date`,
    };
  const endsMs = Date.parse(line.eolFrom);
  if (Number.isNaN(endsMs))
    return {
      status: "unreadable",
      text: `line ${line.name} has an end date endoflife.date gives as "${line.eolFrom}"`,
    };
  const newer = lines
    .slice(0, lines.indexOf(line))
    .find(
      (release) =>
        isSupported(release, nowMs) &&
        (line.isLts !== true || release.isLts === true),
    );
  const kind = line.isLts === true ? "LTS line" : "line";
  const successor =
    newer === undefined
      ? `no newer supported ${kind} yet`
      : `newest supported ${newer.name}`;
  if (endsMs <= nowMs)
    return {
      status: "outdated",
      text: `line ${line.name} out of support since ${line.eolFrom}, ${successor}`,
    };
  if (endsMs - nowMs > EOL_LEAD_DAYS * DAY_MS)
    return {
      status: "ok",
      text: `line ${line.name} supported until ${line.eolFrom}`,
    };
  return {
    status: newer === undefined ? "ok" : "outdated",
    text: `line ${line.name} support ends ${line.eolFrom}, ${successor}`,
  };
}
