/**
 * Tests for the AttemptRow feedback cells driven by server feedback and clues.
 */
import { render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { describe, it, expect, vi } from "vitest";

import { HIDDEN_CLUES, type RevealedClues } from "@/lib/game/clue-reveal";

import { AttemptRow } from "../attempt-row";

import type { Attempt } from "../contexts/game-state-context";

vi.mock("@/components/game/game-tooltip", () => ({
  GameTooltip: ({
    children,
    content,
  }: {
    children: React.ReactNode;
    content: React.ReactNode;
  }) => (
    <div
      data-testid={
        typeof content === "string" ? `tooltip-${content}` : undefined
      }
    >
      {children}
    </div>
  ),
}));

const MESSAGES = {
  AttemptLog: {
    by: "by",
    columns: {
      brandTooltip: "Brand",
      genderTooltip: "Gender",
      notesTooltip: "Notes",
      perfumerTooltip: "Perfumer",
      yearTooltip: "Year",
    },
    skipped: "Skipped",
    tooltips: {
      answerMissing: "{clue}: No answer data",
      brandCorrect: "Brand: Correct",
      brandIncorrect: "Brand: Incorrect",
      genderCorrect: "Gender: Correct",
      genderHidden: "Gender: Hidden",
      genderIncorrect: "Gender: Incorrect",
      genderUnknown: "Gender: Unknown",
      guessMissing: "{clue}: No guess data",
      notesCorrect: "Notes: All correct",
      notesShared:
        "{count, plural, =0 {No shared notes} one {# shared note} other {# shared notes}}",
      perfumerFull: "Perfumer: Full",
      perfumerIncorrect: "Perfumer: Incorrect",
      perfumerPartial: "Perfumer: Partial",
      sameScent:
        "Correct: the same perfume in another concentration. The answer is {concentration}.",
      sameScentUnknown: "Correct: the same perfume in another concentration.",
      yearCloseHigher: "Year: Close higher",
      yearCloseLower: "Year: Close lower",
      yearCorrect: "Year: Correct",
      yearWrongHigher: "Year: Higher",
      yearWrongLower: "Year: Lower",
    },
  },
};

const ATTEMPT: Attempt = {
  brand: "Chanel",
  feedback: {
    allNotesMatch: false,
    brandMatch: false,
    perfumerMatch: "none",
    sharedNotes: 0,
    yearDirection: "higher",
    yearMatch: "wrong",
  },
  gender: "Female",
  guess: "No. 5",
  hasGuessedNotes: true,
  perfumeId: "perfume-1",
  perfumers: ["Ernest Beaux"],
  year: 1921,
};

const ALL_PRESENT = {
  ...HIDDEN_CLUES,
  answerHas: {
    brand: true,
    gender: true,
    notes: true,
    perfumer: true,
    year: true,
  },
};

/** Clues from the fourth attempt on: the answer's gender is shown. */
const GENDER_REVEALED: RevealedClues = { ...ALL_PRESENT, gender: "Female" };

function renderRow(
  attempt: Attempt,
  clues: RevealedClues = HIDDEN_CLUES,
  answerConcentration?: string,
) {
  return render(
    <NextIntlClientProvider locale="en" messages={MESSAGES}>
      <AttemptRow
        activeRowIndex={null}
        answerConcentration={answerConcentration}
        attempt={attempt}
        clues={clues}
        handleClick={vi.fn()}
        handlePointerDown={vi.fn()}
        index={0}
        isNew={false}
        isTouch={false}
        totalAttempts={1}
      />
    </NextIntlClientProvider>,
  );
}

describe("AttemptRow: same-scent marker", () => {
  const HIT: Attempt = { ...ATTEMPT, isCorrect: true, sameScentHit: true };
  const TEXT =
    "Correct: the same perfume in another concentration. The answer is EDP.";

  it("marks a hit on the same perfume with the answer's concentration", () => {
    renderRow(HIT, HIDDEN_CLUES, "EDP");
    expect(screen.getByTestId(`tooltip-${TEXT}`)).toHaveTextContent("≈");
    expect(screen.getByText(TEXT)).toHaveClass("sr-only");
  });

  it("leaves out the second sentence when the concentration is unknown", () => {
    renderRow(HIT);
    expect(
      screen.getByText("Correct: the same perfume in another concentration."),
    ).toBeInTheDocument();
  });

  it("shows no marker for an exact hit", () => {
    renderRow(
      { ...ATTEMPT, isCorrect: true, sameScentHit: false },
      HIDDEN_CLUES,
      "EDP",
    );
    expect(screen.queryByText("≈")).not.toBeInTheDocument();
  });
});

describe("AttemptRow: gender cell", () => {
  it("shows the check icon when the guess has the revealed gender", () => {
    renderRow(ATTEMPT, GENDER_REVEALED);
    expect(screen.getByTestId("tooltip-Gender: Correct")).toBeInTheDocument();
    expect(
      screen.queryByTestId("tooltip-Gender: Incorrect"),
    ).not.toBeInTheDocument();
  });

  it("shows the incorrect state when the guess has another gender", () => {
    renderRow(ATTEMPT, { ...GENDER_REVEALED, gender: "Male" });
    expect(screen.getByTestId("tooltip-Gender: Incorrect")).toBeInTheDocument();
  });

  it("shows no match information while the answer's gender is hidden", () => {
    renderRow(ATTEMPT, ALL_PRESENT);
    expect(screen.getByTestId("tooltip-Gender: Hidden")).toBeInTheDocument();
    expect(
      screen.queryByTestId("tooltip-Gender: Correct"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("tooltip-Gender: Incorrect"),
    ).not.toBeInTheDocument();
  });

  it("shows the missing placeholder when the answer has no gender", () => {
    renderRow(ATTEMPT, {
      ...HIDDEN_CLUES,
      answerHas: { ...HIDDEN_CLUES.answerHas, gender: false },
    });
    expect(
      screen.getByTestId("tooltip-Gender: No answer data"),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId("tooltip-Gender: Correct"),
    ).not.toBeInTheDocument();
  });

  it("shows the missing placeholder when the guess gender is unknown", () => {
    renderRow({ ...ATTEMPT, gender: "Unknown" }, ALL_PRESENT);
    expect(
      screen.getByTestId("tooltip-Gender: No guess data"),
    ).toBeInTheDocument();
  });
});

describe("AttemptRow: missing answer data", () => {
  it("uses answerHas for brand, perfumer, year and notes", () => {
    renderRow(ATTEMPT, {
      ...HIDDEN_CLUES,
      answerHas: {
        brand: false,
        gender: true,
        notes: false,
        perfumer: false,
        year: false,
      },
    });
    for (const label of [
      "Brand: No answer data",
      "Perfumer: No answer data",
      "Year: No answer data",
      "Notes: No answer data",
    ]) {
      expect(screen.getByTestId(`tooltip-${label}`)).toBeInTheDocument();
    }
  });
});

describe("AttemptRow: matched and unmatched clues", () => {
  it("shows the success tooltips when every clue matches", () => {
    renderRow(
      {
        ...ATTEMPT,
        feedback: {
          allNotesMatch: true,
          brandMatch: true,
          perfumerMatch: "full",
          sharedNotes: 7,
          yearDirection: "higher",
          yearMatch: "correct",
        },
      },
      GENDER_REVEALED,
    );
    for (const label of [
      "Brand: Correct",
      "Perfumer: Full",
      "Year: Correct",
      "Gender: Correct",
      "Notes: All correct",
    ]) {
      expect(screen.getByTestId(`tooltip-${label}`)).toBeInTheDocument();
    }
  });

  it("shows the incorrect tooltips for a brand and perfumer miss", () => {
    renderRow(ATTEMPT, ALL_PRESENT);
    expect(screen.getByTestId("tooltip-Brand: Incorrect")).toBeInTheDocument();
    expect(
      screen.getByTestId("tooltip-Perfumer: Incorrect"),
    ).toBeInTheDocument();
  });

  it.each([
    [0, "No shared notes", "text-muted-foreground"],
    [1, "1 shared note", "text-foreground"],
    [2, "2 shared notes", "text-foreground"],
    [3, "3 shared notes", "text-warning"],
  ])("shows %i shared notes as a number", (sharedNotes, tooltip, color) => {
    renderRow(
      { ...ATTEMPT, feedback: { ...ATTEMPT.feedback, sharedNotes } },
      ALL_PRESENT,
    );
    const cell = within(screen.getByTestId(`tooltip-${tooltip}`)).getByText(
      String(sharedNotes),
    );
    expect(cell).toHaveClass(color);
    expect(
      screen.getByRole("button", { name: new RegExp(tooltip) }),
    ).toBeInTheDocument();
  });
});
