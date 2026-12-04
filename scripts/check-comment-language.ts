// Rejects code comments written in Polish: code comments are in English. A comment counts as Polish
// when it holds at least `minWords` different words of the list in scripts/comment-language.json,
// compared after folding Polish letters to ASCII, so a comment typed without them is caught too.
// Usage: tsx scripts/check-comment-language.ts
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { z } from "zod";

import { isMainModule } from "./is-main";

const CONFIG_PATH = "scripts/comment-language.json";
const CODE_FILE = /\.(?:[cm]?[jt]s|[jt]sx)$/;

const configSchema = z.object({
  excludedPaths: z.array(z.string()),
  minWords: z.number().int().positive(),
  words: z.array(z.string().regex(/^[a-z]+$/)),
});

/** The word list and threshold, kept as data so other repositories and audits can reuse them. */
export type LanguageConfig = Pick<z.infer<typeof configSchema>, "minWords" | "words">;

/** A comment of a source file: its text without the markers, and the line it starts on. */
export type SourceComment = { line: number; text: string };

/** Strings, template literals and comments; only the comments are kept, the rest is skipped over. */
const TOKEN = new RegExp(
  String.raw`"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|${"`"}(?:\\.|[^${"`"}\\])*${"`"}|//[^\n]*|/\*[\s\S]*?\*/`,
  "g",
);

/**
 * Line and block comments of JavaScript or TypeScript source. Strings and template literals are
 * skipped, so markers inside them do not count. A heuristic, not a parser: regular expression
 * literals are not recognised, so a quote inside one can hide a comment on the same line.
 * @param source - File content.
 */
export function commentsOf(source: string): SourceComment[] {
  const lineStarts = [0, ...Array.from(source.matchAll(/\n/g), (match) => match.index + 1)];
  const lineOf = (index: number) => lineStarts.findLastIndex((start) => start <= index) + 1;
  return [...source.matchAll(TOKEN)]
    .filter(([token]) => token.startsWith("/"))
    .map(({ 0: token, index }) => ({
      line: lineOf(index),
      text: token.startsWith("//") ? token.slice(2) : token.slice(2, -2),
    }));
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
export function polishWordsIn(text: string, words: readonly string[]): string[] {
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
export function languageProblems(file: string, source: string, config: LanguageConfig): string[] {
  return commentsOf(source).flatMap(({ line, text }) => {
    const found = [...new Set(polishWordsIn(text, config.words))];
    return found.length >= config.minWords
      ? [`${file}:${line}: the comment looks Polish (${found.join(", ")}). Comments in English; translate it.`]
      : [];
  });
}

function main(): number {
  const { excludedPaths, ...config } = configSchema.parse(JSON.parse(readFileSync(CONFIG_PATH, "utf8")));
  const files = execFileSync("git", ["ls-files"], { encoding: "utf8" })
    .split("\n")
    .filter((file) => CODE_FILE.test(file) && !excludedPaths.some((path) => file.startsWith(path)));
  const problems = files.flatMap((file) => languageProblems(file, readFileSync(file, "utf8"), config));
  for (const problem of problems) console.error(problem);
  return problems.length === 0 ? 0 : 1;
}

if (isMainModule(import.meta.url, process.argv[1])) process.exitCode = main();
