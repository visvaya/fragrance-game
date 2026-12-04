import {
  array,
  assert,
  double,
  mapToConstant,
  property,
  string,
} from "fast-check";
import { describe, expect, it } from "vitest";

import { MASK_CHAR } from "@/lib/constants";
import { revealLetters } from "@/lib/game/scoring";

/** Letters, digits and the punctuation that catalogue names use (ASCII, one code unit each). */
const letterArb = mapToConstant(
  { build: (v) => String.fromCodePoint(97 + v), num: 26 },
  { build: (v) => String.fromCodePoint(65 + v), num: 26 },
  { build: (v) => String.fromCodePoint(48 + v), num: 10 },
  { build: (v) => "&'.-".charAt(v), num: 4 },
);
/** Names as they appear in the catalogue: one to four words joined by single spaces. */
const nameArb = array(
  string({ maxLength: 12, minLength: 1, unit: letterArb }),
  {
    maxLength: 4,
    minLength: 1,
  },
).map((words) => words.join(" "));
const fractionArb = double({ max: 1, min: 0, noNaN: true });

/** The characters of an ASCII name. */
const chars = (text: string) => text.split("");

describe("revealLetters properties", () => {
  it("keeps the length and every space, and shows only letters of the name", () => {
    assert(
      property(nameArb, fractionArb, (name, fraction) => {
        const original = chars(name);
        // Unmasking a masked letter gives the name back; a masked space would show as "!".
        const unmasked = chars(revealLetters(name, fraction)).map(
          (char, index) => {
            if (char !== MASK_CHAR) return char;
            return original[index] === " " ? "!" : original[index];
          },
        );
        expect(unmasked).toEqual(original);
      }),
    );
  });

  it("never hides a letter that a smaller fraction already showed", () => {
    assert(
      property(nameArb, fractionArb, fractionArb, (name, a, b) => {
        const smaller = chars(revealLetters(name, Math.min(a, b)));
        const larger = chars(revealLetters(name, Math.max(a, b)));
        const keptFromLarger = smaller.map((char, index) =>
          char === MASK_CHAR ? MASK_CHAR : larger[index],
        );
        expect(keptFromLarger).toEqual(smaller);
      }),
    );
  });

  it("shows the whole name at 1 and hides every letter at 0", () => {
    assert(
      property(nameArb, (name) => {
        expect(revealLetters(name, 1)).toBe(name);
        expect(revealLetters(name, 0).replaceAll(MASK_CHAR, "x")).toBe(
          name.replaceAll(/[^ ]/g, "x"),
        );
      }),
    );
  });
});
