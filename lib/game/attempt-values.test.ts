import { describe, expect, it } from "vitest";

import { blurLevelAt, potentialScoreAt } from "@/lib/game/attempt-values";
import { calculateBaseScore } from "@/lib/game/scoring";

describe("potentialScoreAt", () => {
  it("returns the points of each attempt, as the scoring module awards them", () => {
    const attempts = [1, 2, 3, 4, 5, 6];

    expect(attempts.map((attempt) => potentialScoreAt(attempt))).toEqual(
      attempts.map((attempt) => calculateBaseScore(attempt)),
    );
  });

  it("stays at the last attempt's points past the last attempt", () => {
    expect(potentialScoreAt(7)).toBe(168);
  });
});

describe("blurLevelAt", () => {
  it("lowers the blur with each reveal level while the game runs", () => {
    expect(
      [1, 2, 3, 4, 5, 6].map((level) => blurLevelAt(level, false)),
    ).toEqual([10, 9.5, 8.5, 7.5, 6, 0]);
  });

  it("clamps a reveal level past the last one", () => {
    expect(blurLevelAt(9, false)).toBe(0);
  });

  it("shows the bottle sharp once the game is over", () => {
    expect(blurLevelAt(1, true)).toBe(0);
  });
});
