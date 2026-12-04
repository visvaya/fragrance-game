import { describe, expect, it } from "vitest";
import { commentsOf, languageProblems, polishWordsIn } from "./check-comment-language";

const words = ["jest", "dla", "pobiera", "gracza", "zwraca"];

describe("commentsOf", () => {
  it("finds line and block comments with their line numbers", () => {
    const source = ["const a = 1; // first", "/**", " * second", " */", "const b = 2;"].join("\n");
    expect(commentsOf(source)).toEqual([
      { line: 1, text: " first" },
      { line: 2, text: "*\n * second\n " },
    ]);
  });

  it("skips comment markers inside strings, template literals and URLs", () => {
    const source = [
      'const url = "https://example.com/a"; // real',
      "const t = `/* not a comment ${'//'} */`;",
      "const s = '// not either';",
    ].join("\n");
    expect(commentsOf(source)).toEqual([{ line: 1, text: " real" }]);
  });
});

describe("polishWordsIn", () => {
  it("matches whole words without Polish letters, ignoring case", () => {
    expect(polishWordsIn("Pobiera dane gracza", words)).toEqual(["pobiera", "gracza"]);
    expect(polishWordsIn("Zwraca wynik dla gracza", words)).toEqual(["zwraca", "dla", "gracza"]);
  });

  it("folds Polish letters to ASCII before matching", () => {
    expect(polishWordsIn("Jest to sesja dla gracza", ["jest", "sesja", "dla"])).toEqual(["jest", "sesja", "dla"]);
    expect(polishWordsIn(`Zwraca ${String.fromCodePoint(0x1_7c)}etony`, ["zetony", "zwraca"])).toEqual([
      "zwraca",
      "zetony",
    ]);
  });

  it("does not match a word inside a longer English word", () => {
    expect(polishWordsIn("adjusted jester", words)).toEqual([]);
  });
});

describe("languageProblems", () => {
  const config = { minWords: 2, words };

  it("reports a comment with enough Polish words and names the fix", () => {
    const problems = languageProblems("lib/a.ts", "// Pobiera dane gracza\nconst x = 1;", config);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^lib\/a\.ts:1: .*translate it/);
    expect(problems[0]).not.toMatch(/letter|character/i);
  });

  it("accepts English comments and a single shared word", () => {
    expect(languageProblems("lib/a.ts", "// Reads the player's row for jest tests", config)).toEqual([]);
  });
});
