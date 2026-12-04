// Points per attempt (1st attempt = 1000, 6th = 168): 1000 * 0.7 ^ (attempt - 1), rounded.
// Kept in this small module, not in the scoring module, so that the game state provider does not
// pull the whole scoring module into the start-up JS.
export const ATTEMPT_POINTS = [1000, 700, 490, 343, 240, 168];

// Image blur per reveal level (1 = first clue); the last level is sharp.
const BLUR_LEVELS = [10, 9.5, 8.5, 7.5, 6, 0];

/**
 * Points on offer for the current attempt; an attempt past the last one still shows the last one's.
 * @param attempt - Number of the attempt being played, from 1.
 */
export function potentialScoreAt(attempt: number): number {
  return ATTEMPT_POINTS[Math.min(attempt, ATTEMPT_POINTS.length) - 1] ?? 0;
}

/**
 * Blur of the bottle image: lower with each reveal level, none once the game is over.
 * @param revealLevel - Reveal level of the current attempt, from 1.
 * @param isGameOver - Whether the game was won or lost.
 */
export function blurLevelAt(revealLevel: number, isGameOver: boolean): number {
  if (isGameOver) return 0;
  return BLUR_LEVELS[Math.min(revealLevel, BLUR_LEVELS.length) - 1] ?? 0;
}
