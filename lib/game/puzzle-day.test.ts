import { describe, expect, it } from "vitest";

import {
  formatClockTime,
  formatCountdown,
  msUntilPhaseChange,
  nextPuzzleChangeAt,
  choosePuzzleDay,
  finishableDay,
  parsePlayedPuzzle,
  previousUtcDay,
  puzzleDayPhase,
  puzzleEndsAt,
  PUZZLE_DAY_CONFIG,
  resumableDay,
  unfinishedPreviousPuzzle,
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

describe("previousUtcDay and resumableDay", () => {
  it("steps back one UTC day across a month and a year", () => {
    expect(previousUtcDay("2026-12-01")).toBe("2026-11-30");
    expect(previousUtcDay("2027-01-01")).toBe("2026-12-31");
  });

  it("accepts only yesterday as a day to finish", () => {
    expect(resumableDay("2026-11-29", "2026-11-30")).toBe("2026-11-29");
    expect(resumableDay("2026-11-28", "2026-11-30")).toBeNull();
    expect(resumableDay("2026-11-30", "2026-11-30")).toBeNull();
    expect(resumableDay(["2026-11-29"], "2026-11-30")).toBeNull();
    expect(resumableDay(undefined, "2026-11-30")).toBeNull();
  });
});

const PLAYED = { challengeId: "c-1", date: "2026-11-29", inProgress: true };

describe("parsePlayedPuzzle", () => {
  it("reads a stored puzzle", () => {
    expect(parsePlayedPuzzle(JSON.stringify(PLAYED))).toEqual(PLAYED);
  });

  it("ignores missing, broken and foreign values", () => {
    expect(parsePlayedPuzzle(null)).toBeNull();
    expect(parsePlayedPuzzle("{")).toBeNull();
    expect(parsePlayedPuzzle("null")).toBeNull();
    expect(
      parsePlayedPuzzle(JSON.stringify({ ...PLAYED, challengeId: 1 })),
    ).toBeNull();
    expect(
      parsePlayedPuzzle(JSON.stringify({ ...PLAYED, date: 29 })),
    ).toBeNull();
  });

  it("reads a record written before the day was stored", () => {
    expect(
      parsePlayedPuzzle('{"challengeId":"c-1","inProgress":true}'),
    ).toEqual({ challengeId: "c-1", inProgress: true });
  });
});

describe("unfinishedPreviousPuzzle", () => {
  it("returns an unfinished game of another puzzle", () => {
    expect(unfinishedPreviousPuzzle(PLAYED, "c-2")).toEqual(PLAYED);
  });

  it("ignores a finished game, the same puzzle and nothing stored", () => {
    expect(
      unfinishedPreviousPuzzle({ ...PLAYED, inProgress: false }, "c-2"),
    ).toBeNull();
    expect(unfinishedPreviousPuzzle(PLAYED, "c-1")).toBeNull();
    expect(unfinishedPreviousPuzzle(null, "c-2")).toBeNull();
  });
});

describe("finishableDay", () => {
  it("offers only the day right before the puzzle on screen", () => {
    expect(finishableDay(PLAYED, "2026-11-30")).toBe("2026-11-29");
    expect(finishableDay(PLAYED, "2026-12-01")).toBeNull();
    expect(
      finishableDay({ challengeId: "c-1", inProgress: true }, "2026-11-30"),
    ).toBeNull();
  });
});

describe("choosePuzzleDay", () => {
  const TODAY = "2026-11-30";
  const reads = (unfinished: boolean, hasPuzzle = true) => {
    const checked: string[] = [];
    return {
      checked,
      reads: {
        challengeIdFor: async (day: string) => {
          await Promise.resolve();
          return hasPuzzle ? `id-${day}` : null;
        },
        hasUnfinishedSession: async (id: string) => {
          await Promise.resolve();
          checked.push(id);
          return unfinished;
        },
      },
    };
  };

  it("opens yesterday when the player left that game unfinished", async () => {
    const { checked, reads: r } = reads(true);
    await expect(choosePuzzleDay("2026-11-29", TODAY, r)).resolves.toBe(
      "2026-11-29",
    );
    expect(checked).toEqual(["id-2026-11-29"]);
  });

  it("shows today without an unfinished game or a puzzle for yesterday", async () => {
    await expect(
      choosePuzzleDay("2026-11-29", TODAY, reads(false).reads),
    ).resolves.toBe(TODAY);
    await expect(
      choosePuzzleDay("2026-11-29", TODAY, reads(true, false).reads),
    ).resolves.toBe(TODAY);
  });

  it("never reads a session for other days", async () => {
    const { checked, reads: r } = reads(true);
    for (const requested of [undefined, "2026-11-28", TODAY, ["2026-11-29"]]) {
      await expect(choosePuzzleDay(requested, TODAY, r)).resolves.toBe(TODAY);
    }
    expect(checked).toEqual([]);
  });
});
