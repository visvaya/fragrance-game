import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PLAYED_PUZZLE_STORAGE_KEY } from "@/lib/game/puzzle-day";
import { toast } from "@/lib/toast";

import { PuzzleDayAlert, PuzzleDayNote } from "../puzzle-day-status";

type GameStateDouble = {
  attempts: unknown[];
  gameState: "playing" | "won" | "lost";
  puzzle: { date: string; id: string } | null;
};

const NOV_29 = { date: "2026-11-29", id: "c-1" };
const NOV_30 = { date: "2026-11-30", id: "c-2" };

const { gameState } = vi.hoisted(() => {
  const state: GameStateDouble = {
    attempts: [],
    gameState: "playing",
    puzzle: null,
  };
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
const storedPuzzle = () =>
  JSON.parse(localStorage.getItem(PLAYED_PUZZLE_STORAGE_KEY) ?? "") as unknown;

describe("puzzle day status", () => {
  beforeEach(() => {
    vi.stubGlobal("location", { assign: vi.fn(), pathname: "/pl" });
    vi.useFakeTimers();
    localStorage.clear();
    gameState.attempts = [];
    gameState.gameState = "playing";
    gameState.puzzle = NOV_29;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("names the change time under the board and keeps the input bar quiet", () => {
    at("2026-11-29T12:00:00Z");
    render(
      <>
        <PuzzleDayNote />
        <PuzzleDayAlert />
      </>,
    );

    expect(screen.getByTestId("puzzle-day-note")).toHaveTextContent(/^next /);
    expect(screen.queryByTestId("puzzle-day-alert")).not.toBeInTheDocument();
  });

  it("shows nothing before a puzzle is loaded", () => {
    at("2026-11-29T23:59:00Z");
    gameState.puzzle = null;
    render(
      <>
        <PuzzleDayNote />
        <PuzzleDayAlert />
      </>,
    );

    expect(screen.getByTestId("puzzle-day-note")).toBeEmptyDOMElement();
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

  it("reports the change at once when yesterday's puzzle hydrates after midnight", () => {
    at("2026-11-30T00:00:03Z");
    render(<PuzzleDayAlert />);

    expect(screen.getByRole("status")).toHaveTextContent("changed");
  });

  it("shows the countdown under the board once the game is over", () => {
    at("2026-11-29T23:50:00Z");
    gameState.gameState = "won";
    render(<PuzzleDayNote />);

    expect(screen.getByTestId("puzzle-day-note")).toHaveTextContent(
      "countdown 10:00",
    );
  });

  it("offers to finish yesterday's unfinished game outside the ranking", () => {
    at("2026-11-30T00:05:00Z");
    gameState.puzzle = NOV_30;
    localStorage.setItem(
      PLAYED_PUZZLE_STORAGE_KEY,
      JSON.stringify({
        challengeId: NOV_29.id,
        date: NOV_29.date,
        inProgress: true,
      }),
    );
    render(<PuzzleDayNote />);

    expect(toast.info).toHaveBeenCalledTimes(1);
    const [message, options] = vi.mocked(toast.info).mock.calls[0] ?? [];
    expect(message).toMatch(/^changedNoticeResumable /);
    expect(options?.action).toMatchObject({ label: "finishPrevious" });
    const action = options?.action as { onClick: () => void } | undefined;
    action?.onClick();
    expect(location.assign).toHaveBeenCalledWith("?day=2026-11-29");
  });

  it("keeps offering yesterday's game until a move in today's", () => {
    at("2026-11-30T00:05:00Z");
    gameState.puzzle = NOV_30;
    const left = {
      challengeId: NOV_29.id,
      date: NOV_29.date,
      inProgress: true,
    };
    localStorage.setItem(PLAYED_PUZZLE_STORAGE_KEY, JSON.stringify(left));
    const { rerender } = render(<PuzzleDayNote />);

    expect(storedPuzzle()).toEqual(left);

    gameState.attempts = [{}];
    rerender(<PuzzleDayNote />);
    expect(storedPuzzle()).toEqual({
      challengeId: NOV_30.id,
      date: NOV_30.date,
      inProgress: true,
    });
  });

  it("explains the change without an offer for a record without its day", () => {
    at("2026-11-30T00:05:00Z");
    gameState.puzzle = NOV_30;
    localStorage.setItem(
      PLAYED_PUZZLE_STORAGE_KEY,
      JSON.stringify({ challengeId: NOV_29.id, inProgress: true }),
    );
    render(<PuzzleDayNote />);

    expect(vi.mocked(toast.info).mock.calls).toEqual([
      [expect.stringMatching(/^changedNotice /)],
    ]);
  });

  it("only explains the change for an older unfinished game", () => {
    at("2026-11-30T00:05:00Z");
    gameState.puzzle = NOV_30;
    localStorage.setItem(
      PLAYED_PUZZLE_STORAGE_KEY,
      JSON.stringify({
        challengeId: "c-0",
        date: "2026-11-27",
        inProgress: true,
      }),
    );
    render(<PuzzleDayNote />);

    expect(vi.mocked(toast.info).mock.calls).toEqual([
      [expect.stringMatching(/^changedNotice /)],
    ]);
  });

  it("stays silent after a finished game and remembers a game in progress", () => {
    at("2026-11-30T00:05:00Z");
    gameState.puzzle = NOV_30;
    localStorage.setItem(
      PLAYED_PUZZLE_STORAGE_KEY,
      JSON.stringify({
        challengeId: NOV_29.id,
        date: NOV_29.date,
        inProgress: false,
      }),
    );
    gameState.attempts = [{}];
    render(<PuzzleDayNote />);

    expect(toast.info).not.toHaveBeenCalled();
    expect(storedPuzzle()).toEqual({
      challengeId: NOV_30.id,
      date: NOV_30.date,
      inProgress: true,
    });
  });

  it("tells a game going on past its day that it is unranked and leads to today's puzzle", async () => {
    at("2026-11-30T00:05:00Z");
    render(
      <>
        <PuzzleDayNote />
        <PuzzleDayAlert />
      </>,
    );

    expect(screen.getByTestId("puzzle-day-note")).toHaveTextContent("unranked");
    // The clock was read at mount; user-event's own waits need real timers.
    vi.useRealTimers();
    await userEvent.setup().click(screen.getByRole("button", { name: "show" }));
    expect(location.assign).toHaveBeenCalledWith("/pl");
  });
});
