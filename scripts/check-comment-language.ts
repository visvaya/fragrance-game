// Rejects code comments written in Polish: code comments are in English. A comment counts as Polish
// when it holds at least `minWords` different words of the list in scripts/comment-language.json,
// compared after folding Polish letters to ASCII, so a comment typed without them is caught too.
// Usage: tsx scripts/check-comment-language.ts
import { readFileSync } from "node:fs";

import { parseSync } from "oxc-parser";
import { z } from "zod";

import { isMainModule } from "./is-main";
import { reportProblems, trackedFiles } from "./check-runner";

const CONFIG_PATH = "scripts/comment-language.json";
const CODE_FILE = /\.(?:[cm]?[jt]s|[jt]sx)$/;

const configSchema = z.object({
  minWords: z.number().int().positive(),
  words: z.array(z.string().regex(/^[a-z]+$/)),
});

/** The word list and threshold, kept as data so other repositories and audits can reuse them. */
export type LanguageConfig = z.infer<typeof configSchema>;

/** A comment of a source file: its text without the markers, and the line it starts on. */
export type SourceComment = { line: number; text: string };

/**
 * Line and block comments of JavaScript or TypeScript source, as the parser reports them, and the
 * parser's first error: after a syntax error the comments that follow it may be missing.
 * @param file - Path; its extension tells the parser the language.
 * @param source - File content.
 */
export function commentsOf(
  file: string,
  source: string,
): { comments: SourceComment[]; error?: string } {
  const lineStarts = [
    0,
    ...Array.from(source.matchAll(/\n/g), (match) => match.index + 1),
  ];
  const lineOf = (index: number) =>
    lineStarts.findLastIndex((start) => start <= index) + 1;
  const { comments, errors } = parseSync(file, source);
  const found = comments.map(({ start, value }) => ({
    line: lineOf(start),
    text: value,
  }));
  const [firstError] = errors;
  return firstError
    ? { comments: found, error: firstError.message }
    : { comments: found };
}

/** Lower-case text with Polish letters folded to ASCII (the stroked l does not decompose). */
function foldToAscii(text: string): string {
  return text
    .normalize("NFD")
    .replaceAll(/\p{M}/gu, "")
    .replaceAll(String.fromCodePoint(0x1_42), "l")
    .replaceAll(String.fromCodePoint(0x1_41), "L")
    .toLowerCase();
}

/**
 * Words of the list that a text holds, in order of appearance, compared as whole words after folding.
 * @param text - Comment text.
 * @param words - Polish words in lower-case ASCII.
 */
export function polishWordsIn(
  text: string,
  words: readonly string[],
): string[] {
  const listed = new Set(words);
  return foldToAscii(text)
    .split(/[^a-z]+/)
    .filter((word) => listed.has(word));
}

/**
 * Comments of one file that look Polish, as messages that name the fix.
 * @param file - Path, for the message.
 * @param source - File content.
 * @param config - Word list and threshold.
 */
export function languageProblems(
  file: string,
  source: string,
  config: LanguageConfig,
): string[] {
  const { comments, error } = commentsOf(file, source);
  const unread =
    error === undefined
      ? []
      : [
          `${file}: the parser stopped at "${error}", so later comments are unchecked; fix the syntax.`,
        ];
  return [
    ...unread,
    ...comments.flatMap(({ line, text }) => {
      const found = [...new Set(polishWordsIn(text, config.words))];
      return found.length >= config.minWords
        ? [
            `${file}:${line}: the comment looks Polish (${found.join(", ")}). Comments in English; translate it.`,
          ]
        : [];
    }),
  ];
}

function main(): number {
  const config = configSchema.parse(
    JSON.parse(readFileSync(CONFIG_PATH, "utf8")),
  );
  const files = trackedFiles().filter(
    (file) => CODE_FILE.test(file) && !file.startsWith("public/"),
  );
  const problems = files.flatMap((file) =>
    languageProblems(file, readFileSync(file, "utf8"), config),
  );
  return reportProblems(problems);
}

if (isMainModule(import.meta.url, process.argv[1])) process.exitCode = main();
