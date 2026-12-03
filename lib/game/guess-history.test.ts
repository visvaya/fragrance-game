import { describe, expect, it } from "vitest";

import {
  buildGuessHistory,
  buildSessionClues,
  getArrayName,
  mapPerfumeDetails,
  guessedPerfumeIds,
  skipHistoryItem,
  toClueAnswer,
  type GuessedPerfumeRow,
  type GuessHistoryItem,
  type StoredGuess,
} from "@/lib/game/guess-history";
import { revealLetters } from "@/lib/game/scoring";

import type { ClueAnswer } from "@/lib/game/clue-reveal";

const GUESS_ID = "f47ac10b-58cc-4372-a567-0e02b2c3d471";

const ANSWER: ClueAnswer = {
  accords: null,
  brand: "Chanel",
  gender: "Feminine",
  isLinear: false,
  notes: { base: ["Vanilla"], heart: ["Rose"], top: ["Bergamot"] },
  perfumers: ["Jacques Polge"],
  year: 2001,
};

const emptyFeedback = {
  allNotesMatch: false,
  brandMatch: false,
  perfumerMatch: "none" as const,
  sharedNotes: 0,
  yearDirection: "equal" as const,
  yearMatch: "wrong" as const,
};

const guessedRow: GuessedPerfumeRow = {
  base_notes: null,
  brands: { name: "chanel" },
  concentrations: { name: "EDP" },
  gender: "feminine",
  id: GUESS_ID,
  middle_notes: null,
  name: "Allure",
  perfumers: ["Someone"],
  release_year: 2003,
  top_notes: ["Bergamot"],
};

const PERFUMES = new Map([[GUESS_ID, guessedRow]]);

const guess = (overrides: Partial<StoredGuess> = {}): StoredGuess => ({
  isCorrect: false,
  perfumeId: GUESS_ID,
  timestamp: "t",
  ...overrides,
});

describe("guessedPerfumeIds", () => {
  it("lists the perfumes of guesses, without skips", () => {
    expect(
      guessedPerfumeIds([
        guess({ isSkip: true, perfumeId: null }),
        guess(),
        guess({ perfumeId: null }),
      ]),
    ).toEqual([GUESS_ID]);
  });
});

describe("buildGuessHistory", () => {
  it("keeps skips and recomputes feedback for guesses stored without it", () => {
    const history = buildGuessHistory(
      [guess({ isSkip: true, perfumeId: null, timestamp: "t1" }), guess()],
      PERFUMES,
      ANSWER,
    );
    expect(history[0]).toEqual(skipHistoryItem("t1"));
    expect(history[1]).toEqual({
      brandName: "chanel",
      concentration: "EDP",
      feedback: {
        allNotesMatch: false,
        brandMatch: true,
        perfumerMatch: "none",
        sharedNotes: 1,
        yearDirection: "lower",
        yearMatch: "close",
      },
      gender: "feminine",
      hasGuessedNotes: true,
      isCorrect: false,
      perfumeId: GUESS_ID,
      perfumeName: "Allure",
      perfumers: ["Someone"],
      sameScentHit: false,
      timestamp: "t",
      year: 2003,
    });
  });

  it("marks a correct guess stored without feedback as a full match", () => {
    const [item] = buildGuessHistory(
      [guess({ isCorrect: true })],
      PERFUMES,
      ANSWER,
    );
    expect(item?.feedback).toMatchObject({
      allNotesMatch: true,
      perfumerMatch: "full",
      yearMatch: "correct",
    });
  });

  it("brings back the same-scent mark, and reads it as false for older guesses", () => {
    const [marked, older] = buildGuessHistory(
      [guess({ isCorrect: true, sameScentHit: true }), guess()],
      PERFUMES,
      ANSWER,
    );
    expect(marked?.sameScentHit).toBe(true);
    expect(older?.sameScentHit).toBe(false);
  });

  it("keeps stored feedback, adds what it misses and drops the old similarity", () => {
    const stored = {
      brandMatch: false,
      notesMatch: 0.5,
      perfumerMatch: "none" as const,
      yearDirection: "equal" as const,
      yearMatch: "wrong" as const,
    };
    const [item] = buildGuessHistory(
      [guess({ feedback: stored })],
      PERFUMES,
      ANSWER,
    );
    expect(item?.feedback).toEqual({ ...emptyFeedback, sharedNotes: 1 });
  });

  it("drops the gender match that games stored before the fourth attempt rule have", () => {
    const stored = {
      brandMatch: false,
      genderMatch: true,
      perfumerMatch: "none" as const,
      yearDirection: "equal" as const,
      yearMatch: "wrong" as const,
    };
    const [item] = buildGuessHistory(
      [guess({ feedback: stored })],
      PERFUMES,
      ANSWER,
    );
    expect(item?.feedback).not.toHaveProperty("genderMatch");
  });

  it("finds identical notes again for a game stored with the old similarity", () => {
    const sameNotes = {
      ...guessedRow,
      base_notes: ["Vanilla"],
      middle_notes: ["Rose"],
    };
    const stored = {
      brandMatch: false,
      notesMatch: 1,
      perfumerMatch: "none" as const,
      yearDirection: "equal" as const,
      yearMatch: "wrong" as const,
    };
    const [item] = buildGuessHistory(
      [guess({ feedback: stored })],
      new Map([[GUESS_ID, sameNotes]]),
      ANSWER,
    );
    expect(item?.feedback).toMatchObject({
      allNotesMatch: true,
      sharedNotes: 3,
    });
  });

  it("keeps a stored shared-note count", () => {
    const [item] = buildGuessHistory(
      [guess({ feedback: { ...emptyFeedback, sharedNotes: 4 } })],
      PERFUMES,
      ANSWER,
    );
    expect(item?.feedback.sharedNotes).toBe(4);
  });

  it("marks a missing year and missing notes the way a fresh guess does", () => {
    const bare = { ...guessedRow, release_year: null, top_notes: [] };
    const [item] = buildGuessHistory(
      [guess()],
      new Map([[GUESS_ID, bare]]),
      ANSWER,
    );
    expect(item).toMatchObject({ hasGuessedNotes: false, year: 0 });
  });

  it("drops a guess whose perfume row is missing", () => {
    expect(buildGuessHistory([guess()], new Map(), ANSWER)).toEqual([]);
  });
});

describe("toClueAnswer", () => {
  it("falls back to Unknown, 0 and empty lists", () => {
    expect(
      toClueAnswer({
        base_notes: null,
        middle_notes: null,
        perfumers: null,
        release_year: null,
        top_notes: null,
      }),
    ).toEqual({
      accords: null,
      brand: "Unknown",
      gender: "Unknown",
      isLinear: false,
      notes: { base: [], heart: [], top: [] },
      perfumers: [],
      year: 0,
    });
  });

  it.each([
    ["no picture", null, ["Woody", "Fresh"], ["Woody", "Fresh"]],
    ["a picture", { perfume_id: "p" }, ["Woody", "Fresh"], null],
    ["neither a picture nor accords", null, [], null],
    ["a picture that was not read", undefined, ["Woody", "Fresh"], null],
  ])("takes the accords of a perfume with %s", (_case, picture, row, taken) => {
    expect(
      toClueAnswer({
        base_notes: null,
        main_accords: row,
        middle_notes: null,
        perfume_assets: picture,
        perfumers: null,
        release_year: null,
        top_notes: null,
      }).accords,
    ).toEqual(taken);
  });
});

describe("buildSessionClues", () => {
  it("takes the level from attempts_count, not from the history", () => {
    const clues = buildSessionClues(
      ANSWER,
      { attempts_count: 3, status: "active" },
      [],
    );
    expect(clues.brand).toBe(revealLetters("Chanel", 0.4));
    expect(clues.brand).not.toBe("Chanel");
  });

  it("keeps the gender hidden until the fourth attempt, whatever the guesses matched", () => {
    const history = buildGuessHistory([guess()], PERFUMES, ANSWER);
    const clueAt = (attempts_count: number) =>
      buildSessionClues(ANSWER, { attempts_count, status: "active" }, history);
    expect(clueAt(1).gender).toBeNull();
    expect(clueAt(2).gender).toBeNull();
    expect(clueAt(3).gender).toBe("Feminine");
  });

  it("reveals everything when the game is lost", () => {
    const history: GuessHistoryItem[] = [skipHistoryItem("t")];
    const clues = buildSessionClues(
      ANSWER,
      { attempts_count: 1, status: "lost" },
      history,
    );
    expect(clues).toMatchObject({
      brand: "Chanel",
      notes: {
        base: ["Vanilla"],
        heart: ["Rose"],
        kind: "pyramid",
        top: ["Bergamot"],
      },
      perfumer: "Jacques Polge",
      year: "2001",
    });
  });
});

describe("getArrayName", () => {
  it("reads the name of one embedded row, the first of an array, or nothing", () => {
    expect(getArrayName({ name: "EDP" })).toBe("EDP");
    expect(getArrayName([{ name: "EDT" }, { name: "EDP" }])).toBe("EDT");
    expect(getArrayName([])).toBeUndefined();
    expect(getArrayName(null)).toBeUndefined();
  });
});

describe("mapPerfumeDetails", () => {
  it("maps the row with Unknown and 0 for missing values", () => {
    expect(
      mapPerfumeDetails({
        concentrations: { name: "EDP" },
        gender: "Male",
        release_year: 2015,
      }),
    ).toEqual({ concentration: "EDP", gender: "Male", year: 2015 });
    expect(
      mapPerfumeDetails({ concentrations: null, release_year: null }),
    ).toEqual({
      concentration: "Unknown",
      gender: "Unknown",
      year: 0,
    });
  });
});
