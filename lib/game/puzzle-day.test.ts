import { describe, expect, it } from "vitest";

import {
  formatClockTime,
  formatCountdown,
  msUntilPhaseChange,
  nextPuzzleChangeAt,
  parsePlayedPuzzle,
  puzzleChangedMidGame,
  puzzleDayPhase,
  puzzleEndsAt,
  PUZZLE_DAY_CONFIG,
} from "@/lib/game/puzzle-day";

const MIDNIGHT = Date.parse("2026-11-30T00:00:00.000Z");
const WINDOW = PUZZLE_DAY_CONFIG.countdownWindowMs;

describe("nextPuzzleChangeAt", () => {
  it("returns the next midnight UTC", () => {
    expect(nextPuzzleChangeAt(new Date("2026-11-29T12:34:56Z")).getTime()).toBe(
      MIDNIGHT,
    );
  });

  it("returns the following midnight exactly at a change", () => {
    expect(nextPuzzleChangeAt(new Date(MIDNIGHT)).getTime()).toBe(
      MIDNIGHT + 24 * 60 * 60 * 1000,
    );
  });

  it("crosses a month and a year", () => {
    expect(
      nextPuzzleChangeAt(new Date("2026-12-31T23:59:59Z")).toISOString(),
    ).toBe("2027-01-01T00:00:00.000Z");
  });
});

describe("puzzleEndsAt", () => {
  it("ends a puzzle at the midnight UTC after its day", () => {
    expect(puzzleEndsAt("2026-11-29").getTime()).toBe(MIDNIGHT);
    expect(puzzleEndsAt("2026-12-31").toISOString()).toBe(
      "2027-01-01T00:00:00.000Z",
    );
  });
});

describe("puzzleDayPhase", () => {
  it("stays calm before the countdown window", () => {
    expect(puzzleDayPhase(MIDNIGHT - WINDOW - 1, MIDNIGHT)).toEqual({
      kind: "calm",
    });
  });

  it("counts down inside the window", () => {
    expect(puzzleDayPhase(MIDNIGHT - WINDOW, MIDNIGHT)).toEqual({
      kind: "countdown",
      remainingMs: WINDOW,
    });
    expect(puzzleDayPhase(MIDNIGHT - 1, MIDNIGHT)).toEqual({
      kind: "countdown",
      remainingMs: 1,
    });
  });

  it("reports the change from the change time on", () => {
    expect(puzzleDayPhase(MIDNIGHT, MIDNIGHT)).toEqual({ kind: "changed" });
    expect(puzzleDayPhase(MIDNIGHT + 5000, MIDNIGHT)).toEqual({
      kind: "changed",
    });
  });
});

describe("msUntilPhaseChange", () => {
  it("waits for the countdown window when calm", () => {
    expect(msUntilPhaseChange(MIDNIGHT - WINDOW - 60_000, MIDNIGHT)).toBe(
      60_000,
    );
  });

  it("ticks on the next whole second of the countdown", () => {
    expect(msUntilPhaseChange(MIDNIGHT - 4250, MIDNIGHT)).toBe(250);
    expect(msUntilPhaseChange(MIDNIGHT - 4000, MIDNIGHT)).toBe(1000);
  });

  it("stops once the puzzle changed", () => {
    expect(msUntilPhaseChange(MIDNIGHT, MIDNIGHT)).toBeNull();
  });
});

describe("formatCountdown", () => {
  it("shows minutes and seconds, rounding the seconds up", () => {
    expect(formatCountdown(WINDOW)).toBe("15:00");
    expect(formatCountdown(4250)).toBe("0:05");
    expect(formatCountdown(61_000)).toBe("1:01");
    expect(formatCountdown(1)).toBe("0:01");
  });
});

describe("formatClockTime", () => {
  it("shows the change in the player's time zone", () => {
    expect(formatClockTime(new Date(MIDNIGHT), "pl", "Europe/Warsaw")).toBe(
      "1:00",
    );
    expect(
      formatClockTime(new Date(MIDNIGHT), "en", "America/New_York"),
    ).toMatch(/^7:00\sPM$/);
  });
});

describe("parsePlayedPuzzle", () => {
  it("reads a stored puzzle", () => {
    expect(
      parsePlayedPuzzle('{"challengeId":"c-1","inProgress":true}'),
    ).toEqual({ challengeId: "c-1", inProgress: true });
  });

  it("ignores missing, broken and foreign values", () => {
    expect(parsePlayedPuzzle(null)).toBeNull();
    expect(parsePlayedPuzzle("{")).toBeNull();
    expect(parsePlayedPuzzle("null")).toBeNull();
    expect(parsePlayedPuzzle('{"challengeId":1,"inProgress":true}')).toBeNull();
    expect(parsePlayedPuzzle('{"challengeId":"c-1"}')).toBeNull();
  });
});

describe("puzzleChangedMidGame", () => {
  it("is true only for an unfinished game of another puzzle", () => {
    expect(
      puzzleChangedMidGame({ challengeId: "c-1", inProgress: true }, "c-2"),
    ).toBe(true);
    expect(
      puzzleChangedMidGame({ challengeId: "c-1", inProgress: false }, "c-2"),
    ).toBe(false);
    expect(
      puzzleChangedMidGame({ challengeId: "c-2", inProgress: true }, "c-2"),
    ).toBe(false);
    expect(puzzleChangedMidGame(null, "c-2")).toBe(false);
  });
});
