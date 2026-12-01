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
    skipped: "Skipped",
    tooltips: {
      brandCorrect: "Brand: Correct",
      brandIncorrect: "Brand: Incorrect",
      brandMissing: "Brand: No data",
      genderCorrect: "Gender: Correct",
      genderIncorrect: "Gender: Incorrect",
      genderMissing: "Gender: No data",
      genderUnknown: "Gender: Unknown",
      notesCorrect: "Notes: All correct",
      notesMissing: "Notes: No data",
      notesShared:
        "{count, plural, =0 {No shared notes} one {# shared note} other {# shared notes}}",
      perfumerFull: "Perfumer: Full",
      perfumerIncorrect: "Perfumer: Incorrect",
      perfumerMissing: "Perfumer: No data",
      perfumerPartial: "Perfumer: Partial",
      yearCloseHigher: "Year: Close higher",
      yearCloseLower: "Year: Close lower",
      yearCorrect: "Year: Correct",
      yearMissing: "Year: No data",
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
    genderMatch: true,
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

function renderRow(attempt: Attempt, clues: RevealedClues = HIDDEN_CLUES) {
  return render(
    <NextIntlClientProvider locale="en" messages={MESSAGES}>
      <AttemptRow
        activeRowIndex={null}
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

describe("AttemptRow: gender cell", () => {
  it("shows the check icon when the server reports a gender match", () => {
    renderRow(ATTEMPT);
    expect(screen.getByTestId("tooltip-Gender: Correct")).toBeInTheDocument();
    expect(
      screen.queryByTestId("tooltip-Gender: Incorrect"),
    ).not.toBeInTheDocument();
  });

  it("shows the incorrect state when the server reports no match", () => {
    renderRow({
      ...ATTEMPT,
      feedback: { ...ATTEMPT.feedback, genderMatch: false },
    });
    expect(screen.getByTestId("tooltip-Gender: Incorrect")).toBeInTheDocument();
  });

  it("shows the missing placeholder when the answer has no gender", () => {
    renderRow(ATTEMPT, {
      ...HIDDEN_CLUES,
      answerHas: { ...HIDDEN_CLUES.answerHas, gender: false },
    });
    expect(screen.getByTestId("tooltip-Gender: No data")).toBeInTheDocument();
    expect(
      screen.queryByTestId("tooltip-Gender: Correct"),
    ).not.toBeInTheDocument();
  });

  it("shows the missing placeholder when the guess gender is unknown", () => {
    renderRow({ ...ATTEMPT, gender: "Unknown" });
    expect(screen.getByTestId("tooltip-Gender: No data")).toBeInTheDocument();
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
      "Brand: No data",
      "Perfumer: No data",
      "Year: No data",
      "Notes: No data",
    ]) {
      expect(screen.getByTestId(`tooltip-${label}`)).toBeInTheDocument();
    }
  });
});

describe("AttemptRow: matched and unmatched clues", () => {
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

  it("shows the success tooltips when every clue matches", () => {
    renderRow(
      {
        ...ATTEMPT,
        feedback: {
          allNotesMatch: true,
          brandMatch: true,
          genderMatch: true,
          perfumerMatch: "full",
          sharedNotes: 7,
          yearDirection: "higher",
          yearMatch: "correct",
        },
      },
      ALL_PRESENT,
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
  });
});
