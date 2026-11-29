import { describe, expect, it } from "vitest";

import changelog from "@/lib/changelog.json";
import plMessages from "@/messages/pl.json";

/**
 * Second-person pronouns. UI text is not a letter, so inside a sentence they are written in
 * lower case ("twoja gra", "wyślemy ci link"); only the first word of a sentence is capitalised.
 */
const CAPITALISED_PRONOUN =
  /(?<!\p{L})(Ty|Ciebie|Cię|Ci|Tobie|Tobą|Twój|Twoja|Twoje|Twojego|Twojej|Twojemu|Twoją|Twoim|Twoich|Twoimi|Wy|Was|Wam|Wami|Wasz|Wasza|Wasze|Waszego|Waszej|Waszym|Waszych)(?!\p{L})/gu;

/** Text before a sentence: nothing, or a sentence end followed by spaces. */
const SENTENCE_START = /(?:^|[.!?:…]\s+)$/u;

/** Every string in a nested message object, with its key path. */
function strings(value: unknown, path = ""): [string, string][] {
  if (typeof value === "string") return [[path, value]];
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, child]) =>
    strings(child, path ? `${path}.${key}` : key),
  );
}

/** Pronouns written in upper case inside a sentence. */
function capitalisedInsideSentence(text: string): string[] {
  return [...text.matchAll(CAPITALISED_PRONOUN)]
    .filter((match) => !SENTENCE_START.test(text.slice(0, match.index)))
    .map((match) => match[0]);
}

describe("Polish UI text", () => {
  it("writes second-person pronouns in lower case inside a sentence", () => {
    const texts = [
      ...strings(plMessages),
      ...changelog.flatMap((entry, index) =>
        entry.notes.map((note): [string, string] => [
          `changelog[${index}]`,
          note.pl,
        ]),
      ),
    ];

    const found = texts.flatMap(([path, text]) =>
      capitalisedInsideSentence(text).map((word) => `${path}: ${word}`),
    );
    expect(found).toEqual([]);
  });

  it("allows a pronoun that starts a sentence", () => {
    expect(capitalisedInsideSentence("Twoja sesja jest lokalna.")).toEqual([]);
    expect(capitalisedInsideSentence("Grasz. Twoja sesja.")).toEqual([]);
    expect(capitalisedInsideSentence("wyślemy Ci link")).toEqual(["Ci"]);
    expect(capitalisedInsideSentence("w trakcie Twojej gry")).toEqual([
      "Twojej",
    ]);
    expect(capitalisedInsideSentence("Cisza i Cięcie")).toEqual([]);
  });
});
