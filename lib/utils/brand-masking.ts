import { MASK_CHAR } from "@/lib/constants";

/**
 * Masks the release year progressively.
 * Logic matches GameProvider:
 * | attempts_count | Year Reveal | Example (1979) |
 * |----------------|-------------|----------------|
 * | 1              | ⎵⎵⎵⎵        | ⎵⎵⎵⎵           |
 * | 2              | 1st digit   | 1⎵⎵⎵           |
 * | 3              | 2 digits    | 19⎵⎵           |
 * | 4              | 3 digits    | 197⎵           |
 * | 5+             | Full        | 1979           |
 * @param year - Release year to mask; null or 0 gives null.
 * @param attemptsCount - Current attempt number, 1-based, skips included (see the table).
 */
export function maskYear(
  year: number | null,
  attemptsCount: number,
): string | null {
  if (year === null || year === 0) return null;

  // attemptsCount corresponds to revealLevel
  // Level 1: ⎵⎵⎵⎵
  // Level 2: 1⎵⎵⎵
  // Level 3: 19⎵⎵
  // Level 4: 197⎵
  // Level 5: 1979

  const safeAttempts = Math.min(attemptsCount, 6);
  const yearString = year.toString();

  if (safeAttempts >= 5) return yearString;
  if (safeAttempts === 4) return yearString.slice(0, 3) + MASK_CHAR;
  if (safeAttempts === 3) return yearString.slice(0, 2) + MASK_CHAR.repeat(2);
  if (safeAttempts === 2) return yearString.slice(0, 1) + MASK_CHAR.repeat(3);

  return MASK_CHAR.repeat(4);
}
