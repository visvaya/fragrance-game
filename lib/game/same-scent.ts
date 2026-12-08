import { sortedCopy } from "@/lib/utils/collections";
import type { NoteColumns } from "@/lib/game/guess-feedback";

/** The perfume columns that decide whether two catalogue rows are the same scent. */
export type ScentRow = NoteColumns & {
  brand_id: string;
  name: string;
  release_year: number | null;
};

/** Notes compared in any order: the order comes from the source listing and says nothing about the scent. */
const sameNotes = (a: string[] | null, b: string[] | null): boolean => {
  const left = sortedCopy(a ?? []);
  const right = sortedCopy(b ?? []);
  return (
    left.length === right.length &&
    left.every((note, index) => note === right[index])
  );
};

/**
 * Whether two catalogue rows are one scent that differs only in concentration: the same brand,
 * the same name (case and outer spaces ignored), the same known release year and the same
 * notes at every level, in any order. The caller compares the ids first; this does not.
 * @param guess - The guessed perfume.
 * @param answer - The perfume of the puzzle.
 */
export function isSameScent(guess: ScentRow, answer: ScentRow): boolean {
  return (
    guess.brand_id === answer.brand_id &&
    guess.name.trim().toLowerCase() === answer.name.trim().toLowerCase() &&
    guess.release_year !== null &&
    guess.release_year === answer.release_year &&
    sameNotes(guess.top_notes, answer.top_notes) &&
    sameNotes(guess.middle_notes, answer.middle_notes) &&
    sameNotes(guess.base_notes, answer.base_notes)
  );
}
