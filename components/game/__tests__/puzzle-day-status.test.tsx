import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PLAYED_PUZZLE_STORAGE_KEY } from "@/lib/game/puzzle-day";
import { toast } from "@/lib/toast";

import { PuzzleDayAlert, PuzzleDayNote } from "../puzzle-day-status";

type GameStateDouble = {
  attempts: unknown[];
  gameState: "playing" | "won" | "lost";
};

const { gameState } = vi.hoisted(() => {
  const state: GameStateDouble = { attempts: [], gameState: "playing" };
  return { gameState: state };
});

vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: () => (key: string, values?: Record<string, string>) =>
    values?.["time"] === undefined ? key : `${key} ${values["time"]}`,
}));
vi.mock("../contexts", () => ({ useGameState: () => gameState }));
vi.mock("@/lib/toast", () => ({ toast: { info: vi.fn() } }));

const at = (iso: string) => vi.setSystemTime(new Date(iso));

describe("puzzle day status", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    gameState.attempts = [];
    gameState.gameState = "playing";
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("names the change time under the board and keeps the input bar quiet", () => {
    at("2026-11-29T12:00:00Z");
    render(
      <>
        <PuzzleDayNote challengeId="c-1" />
        <PuzzleDayAlert />
      </>,
    );

    expect(screen.getByTestId("puzzle-day-note")).toHaveTextContent(/^next /);
    expect(screen.queryByTestId("puzzle-day-alert")).not.toBeInTheDocument();
  });

  it("counts down in the input bar in the last minutes and offers the new puzzle at the change", () => {
    at("2026-11-29T23:59:58Z");
    render(<PuzzleDayAlert />);

    expect(screen.getByTestId("puzzle-day-alert")).toHaveTextContent(
      "countdown 0:02",
    );

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByTestId("puzzle-day-alert")).toHaveTextContent(
      "countdown 0:01",
    );

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByRole("status")).toHaveTextContent("changed");
    expect(screen.getByRole("button", { name: "show" })).toBeInTheDocument();
  });

  it("shows the countdown under the board once the game is over", () => {
    at("2026-11-29T23:50:00Z");
    gameState.gameState = "won";
    render(<PuzzleDayNote challengeId="c-1" />);

    expect(screen.getByTestId("puzzle-day-note")).toHaveTextContent(
      "countdown 10:00",
    );
  });

  it("explains the change when an unfinished game of another puzzle was left", () => {
    at("2026-11-30T00:05:00Z");
    localStorage.setItem(
      PLAYED_PUZZLE_STORAGE_KEY,
      JSON.stringify({ challengeId: "c-1", inProgress: true }),
    );
    render(<PuzzleDayNote challengeId="c-2" />);

    expect(toast.info).toHaveBeenCalledTimes(1);
    expect(vi.mocked(toast.info).mock.calls[0]?.[0]).toMatch(/^changedNotice /);
    expect(
      JSON.parse(localStorage.getItem(PLAYED_PUZZLE_STORAGE_KEY) ?? ""),
    ).toEqual({ challengeId: "c-2", inProgress: false });
  });

  it("stays silent after a finished game and remembers a game in progress", () => {
    at("2026-11-30T00:05:00Z");
    localStorage.setItem(
      PLAYED_PUZZLE_STORAGE_KEY,
      JSON.stringify({ challengeId: "c-1", inProgress: false }),
    );
    gameState.attempts = [{}];
    render(<PuzzleDayNote challengeId="c-2" />);

    expect(toast.info).not.toHaveBeenCalled();
    expect(
      JSON.parse(localStorage.getItem(PLAYED_PUZZLE_STORAGE_KEY) ?? ""),
    ).toEqual({ challengeId: "c-2", inProgress: true });
  });
});
