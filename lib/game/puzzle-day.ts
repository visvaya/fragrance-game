/**
 * Timing of the daily puzzle as the player sees it. The puzzle changes at midnight UTC
 * (the day of `daily_challenges.challenge_date`), which is a different clock time in
 * every time zone, so the UI announces it, counts down to it and explains it afterwards.
 */

/** Configuration of the puzzle day announcements. */
export const PUZZLE_DAY_CONFIG = {
  /** How long before the change the input bar counts down. */
  countdownWindowMs: 15 * 60 * 1000,
  /** How long the offer to finish yesterday's game stays on screen. */
  finishOfferDurationMs: 15 * 1000,
} as const;

/** Storage key of the puzzle the player last played in this browser. */
export const PLAYED_PUZZLE_STORAGE_KEY = "eauxle:playedPuzzle";

const MS_PER_SECOND = 1000;

/** Where the day stands: well before the change, counting down to it, or past it. */
export type PuzzleDayPhase =
  | { kind: "calm" }
  | { kind: "changed" }
  | { kind: "countdown"; remainingMs: number };

/**
 * The puzzle the player last played in this browser: its id, its UTC day and whether that
 * game was unfinished.
 */
export type PlayedPuzzle = {
  challengeId: string;
  /** Missing in records written before the day was stored. */
  date?: string;
  inProgress: boolean;
};

/** Reads the day choice needs; passed in, so the decision is tested without a database. */
export type PuzzleDayReads = {
  /** Id of the puzzle of a UTC day, or null when that day has none. */
  challengeIdFor: (day: string) => Promise<string | null>;
  /** Whether the player left that puzzle's game active with at least one move. */
  hasUnfinishedSession: (challengeId: string) => Promise<boolean>;
};

/**
 * Returns the next puzzle change after `now`: the following midnight UTC.
 * @param now - Current time.
 * @returns Midnight UTC that starts the next day.
 */
export function nextPuzzleChangeAt(now: Date): Date {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1),
  );
}

/**
 * Returns when a puzzle stops being the daily one: the midnight UTC that ends its day.
 * @param challengeDate - The puzzle's UTC day, `YYYY-MM-DD`.
 * @returns Midnight UTC after that day.
 */
export function puzzleEndsAt(challengeDate: string): Date {
  return nextPuzzleChangeAt(new Date(`${challengeDate}T00:00:00Z`));
}

/**
 * Returns the UTC day before a given one.
 * @param day - A UTC day, `YYYY-MM-DD`.
 * @returns The day before, `YYYY-MM-DD`.
 * @internal
 */
export function previousUtcDay(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  return new Date(date.getTime() - 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
}

/**
 * Decides which earlier day a request may open to finish a game: only yesterday, so a
 * player can finish the puzzle the day change interrupted but cannot browse old puzzles.
 * @param requested - The `day` search parameter as the router gives it.
 * @param today - Today's UTC day, `YYYY-MM-DD`.
 * @returns Yesterday when it was requested, otherwise null.
 * @internal
 */
export function resumableDay(
  requested: string | string[] | undefined,
  today: string,
): string | null {
  return requested === previousUtcDay(today) ? requested : null;
}

/**
 * Chooses the day whose puzzle the page shows: today, or yesterday when the request asks for
 * it and the player left that game unfinished. Anything else gives today, so the parameter
 * neither opens older puzzles nor leads to a new session for an earlier day.
 * @param requested - The `day` search parameter as the router gives it.
 * @param today - Today's UTC day, `YYYY-MM-DD`.
 * @param reads - The puzzle and session reads the decision needs.
 * @returns The UTC day to show.
 */
export async function choosePuzzleDay(
  requested: string | string[] | undefined,
  today: string,
  reads: PuzzleDayReads,
): Promise<string> {
  const day = resumableDay(requested, today);
  if (day === null) return today;
  const challengeId = await reads.challengeIdFor(day);
  if (challengeId === null) return today;
  return (await reads.hasUnfinishedSession(challengeId)) ? day : today;
}

/**
 * Tells whether an unfinished game can still be finished from the puzzle on screen: only
 * when it belongs to the day right before it.
 * @param left - The unfinished game left in this browser.
 * @param puzzleDate - UTC day of the puzzle on screen.
 * @returns The day to open, or null when the game is older or its day is unknown.
 */
export function finishableDay(
  left: PlayedPuzzle,
  puzzleDate: string,
): string | null {
  return left.date === previousUtcDay(puzzleDate) ? left.date : null;
}

/**
 * Tells the phase of the day of the puzzle on screen.
 * @param nowMs - Current time in milliseconds since the epoch.
 * @param changeAtMs - When the puzzle on screen stops being the daily one.
 * @returns The phase, with the time left during the countdown.
 */
export function puzzleDayPhase(
  nowMs: number,
  changeAtMs: number,
): PuzzleDayPhase {
  const remainingMs = changeAtMs - nowMs;
  if (remainingMs <= 0) return { kind: "changed" };
  if (remainingMs > PUZZLE_DAY_CONFIG.countdownWindowMs)
    return { kind: "calm" };
  return { kind: "countdown", remainingMs };
}

/**
 * Tells how long the phase shown now stays valid: until the countdown starts, until the
 * countdown's next whole second, or for good once the puzzle changed.
 * @param nowMs - Current time in milliseconds since the epoch.
 * @param changeAtMs - When the puzzle on screen stops being the daily one.
 * @returns Milliseconds until the display must update, or null when it never needs to.
 */
export function msUntilPhaseChange(
  nowMs: number,
  changeAtMs: number,
): number | null {
  const phase = puzzleDayPhase(nowMs, changeAtMs);
  if (phase.kind === "changed") return null;
  if (phase.kind === "calm") {
    return changeAtMs - PUZZLE_DAY_CONFIG.countdownWindowMs - nowMs;
  }
  const toNextSecond = phase.remainingMs % MS_PER_SECOND;
  return toNextSecond === 0 ? MS_PER_SECOND : toNextSecond;
}

/**
 * Formats the time left as minutes and seconds, rounding up so the countdown never shows
 * 0:00 before the change.
 * @param remainingMs - Time left, positive.
 * @returns Text such as `4:05`.
 */
export function formatCountdown(remainingMs: number): string {
  const totalSeconds = Math.ceil(remainingMs / MS_PER_SECOND);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/**
 * Formats a moment as the clock time the player sees, in their language and time zone.
 * @param date - Moment to show.
 * @param locale - Language of the page.
 * @param timeZone - Time zone; the browser's own when omitted.
 * @returns Text such as `01:00` or `7:00 PM`.
 */
export function formatClockTime(
  date: Date,
  locale: string,
  timeZone?: string,
): string {
  return new Intl.DateTimeFormat(locale, {
    hour: "numeric",
    minute: "2-digit",
    ...(timeZone === undefined ? {} : { timeZone }),
  }).format(date);
}

/** Parses JSON text; broken text gives undefined. */
function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/**
 * Reads the stored last played puzzle; anything else than the expected shape is ignored.
 * @param raw - Stored text, or null when nothing is stored.
 * @returns The puzzle, or null.
 */
export function parsePlayedPuzzle(raw: string | null): PlayedPuzzle | null {
  if (raw === null) return null;
  const value = parseJson(raw);
  if (
    typeof value === "object" &&
    value !== null &&
    "challengeId" in value &&
    typeof value.challengeId === "string" &&
    "inProgress" in value &&
    typeof value.inProgress === "boolean"
  ) {
    const base = {
      challengeId: value.challengeId,
      inProgress: value.inProgress,
    };
    if (!("date" in value)) return base;
    return typeof value.date === "string"
      ? { ...base, date: value.date }
      : null;
  }
  return null;
}

/**
 * Finds the game the player left unfinished on a puzzle that is not the one on screen.
 * @param previous - The puzzle last played in this browser, if any.
 * @param currentChallengeId - The puzzle on screen now.
 * @returns That unfinished puzzle, or null.
 */
export function unfinishedPreviousPuzzle(
  previous: PlayedPuzzle | null,
  currentChallengeId: string,
): PlayedPuzzle | null {
  return previous?.inProgress === true &&
    previous.challengeId !== currentChallengeId
    ? previous
    : null;
}
