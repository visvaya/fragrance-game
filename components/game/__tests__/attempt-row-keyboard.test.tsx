/**
 * Keyboard access to the clue tooltips of an AttemptRow, with the real GameTooltip.
 */
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { describe, it, expect, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import { HIDDEN_CLUES } from "@/lib/game/clue-reveal";

import { AttemptRow } from "../attempt-row";

import type { Attempt } from "../contexts/game-state-context";

const MESSAGES = {
  AttemptLog: {
    columns: {
      brandTooltip: "Brand",
      genderTooltip: "Gender",
      notesTooltip: "Notes",
      perfumerTooltip: "Perfumer",
      yearTooltip: "Year",
    },
    tooltips: {
      answerMissing: "{clue}: No answer data",
      brandIncorrect: "Brand: Incorrect",
      guessMissing: "{clue}: No guess data",
      sameScentUnknown: "Correct: the same perfume in another concentration.",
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
  isCorrect: true,
  perfumeId: "perfume-1",
  perfumers: ["Ernest Beaux"],
  sameScentHit: true,
  year: 1921,
};

const CLUES = {
  ...HIDDEN_CLUES,
  answerHas: {
    brand: true,
    gender: false,
    notes: false,
    perfumer: false,
    year: false,
  },
};

function renderRow() {
  return render(
    <NextIntlClientProvider locale="en" messages={MESSAGES}>
      <TooltipProvider>
        <AttemptRow
          activeRowIndex={null}
          attempt={ATTEMPT}
          clues={CLUES}
          handleClick={vi.fn()}
          handlePointerDown={vi.fn()}
          index={0}
          isNew={false}
          isTouch={false}
          totalAttempts={1}
        />
      </TooltipProvider>
    </NextIntlClientProvider>,
  );
}

describe("AttemptRow: keyboard access to clues", () => {
  it("reaches a clue with Tab, opens its tooltip on focus and closes it on blur", async () => {
    const user = userEvent.setup();
    renderRow();

    const clue = screen.getByRole("button", { name: "Brand: Incorrect" });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    // Tab stops: the same-scent clue, then the brand clue.
    await user.tab();
    await user.tab();
    expect(clue).toHaveFocus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "Brand: Incorrect",
    );

    // Back to the same-scent clue: the brand tooltip closes and the marker's opens.
    await user.tab({ shift: true });
    await waitFor(() =>
      expect(screen.getByRole("tooltip")).toHaveTextContent(
        "Correct: the same perfume in another concentration.",
      ),
    );
    expect(screen.getAllByRole("tooltip")).toHaveLength(1);
  });

  it("toggles the tooltip with Enter", async () => {
    const user = userEvent.setup();
    renderRow();
    const clue = screen.getByRole("button", { name: "Brand: Incorrect" });
    act(() => clue.focus());
    expect(await screen.findByRole("tooltip")).toBeInTheDocument();
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument(),
    );
  });

  it("makes every clue focusable, including the same-scent marker", () => {
    renderRow();
    for (const name of [
      "Correct: the same perfume in another concentration.",
      "Brand: Incorrect",
      "Perfumer: No answer data",
      "Year: No answer data",
      "Gender: No answer data",
      "Notes: No answer data",
    ]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
  });

  it("toggles the tooltip with Space", async () => {
    const user = userEvent.setup();
    renderRow();
    const clue = screen.getByRole("button", { name: "Brand: Incorrect" });
    act(() => clue.focus());
    expect(await screen.findByRole("tooltip")).toBeInTheDocument();
    await user.keyboard(" ");
    await waitFor(() =>
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument(),
    );
  });

  it("keeps the clue name to the button while its tooltip is open", async () => {
    renderRow();
    const clue = screen.getByRole("button", { name: "Brand: Incorrect" });
    act(() => clue.focus());
    expect(await screen.findByRole("tooltip")).toBeInTheDocument();
    expect(
      screen.getAllByRole("button", { name: "Brand: Incorrect" }),
    ).toHaveLength(1);
  });

  it("leaves the perfume name out of the tab order", () => {
    renderRow();
    expect(screen.queryByRole("button", { name: /Chanel/ })).toBeNull();
  });
});
