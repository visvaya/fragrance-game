"use client";

// eslint-disable-next-line no-restricted-imports -- DOM_SYNC: remembers the played puzzle in localStorage as the game progresses
import { useEffect, useRef } from "react";

import { useLocale, useTranslations } from "next-intl";

import {
  formatClockTime,
  formatCountdown,
  nextPuzzleChangeAt,
  parsePlayedPuzzle,
  PLAYED_PUZZLE_STORAGE_KEY,
  puzzleChangedMidGame,
  type PuzzleDayPhase,
} from "@/lib/game/puzzle-day";
import { toast } from "@/lib/toast";

import { useGameState } from "./contexts";
import { usePuzzleDay } from "./use-puzzle-day";

/**
 * Remembers in this browser which puzzle the player is on and whether the game is
 * unfinished; on the first run, tells the player when the puzzle they left unfinished is
 * no longer the daily one. Storage can be unavailable (private modes, blocked site data);
 * then nothing is remembered and nothing is shown.
 */
function usePlayedPuzzleNotice(
  challengeId: string | null,
  inProgress: boolean,
  notify: () => void,
) {
  const checked = useRef(false);
  useEffect(() => {
    if (challengeId === null) return;
    try {
      if (!checked.current) {
        checked.current = true;
        const previous = parsePlayedPuzzle(
          localStorage.getItem(PLAYED_PUZZLE_STORAGE_KEY),
        );
        if (puzzleChangedMidGame(previous, challengeId)) notify();
      }
      localStorage.setItem(
        PLAYED_PUZZLE_STORAGE_KEY,
        JSON.stringify({ challengeId, inProgress }),
      );
    } catch {
      // Storage unavailable: the notice is a convenience, the game works without it.
    }
  }, [challengeId, inProgress, notify]);
}

/** Text of one phase; the calm phase names the clock time of the change. */
function PhaseText({
  changeAt,
  phase,
}: Readonly<{ changeAt: Date; phase: PuzzleDayPhase }>) {
  const t = useTranslations("PuzzleDay");
  const locale = useLocale();
  if (phase.kind === "calm") {
    return t("next", { time: formatClockTime(changeAt, locale) });
  }
  if (phase.kind === "countdown") {
    return t("countdown", { time: formatCountdown(phase.remainingMs) });
  }
  return (
    <output>
      {t("changed")}{" "}
      <button
        className="font-medium text-primary underline underline-offset-2"
        onClick={() => globalThis.location.reload()}
        type="button"
      >
        {t("show")}
      </button>
    </output>
  );
}

/**
 * Line under the board: when the puzzle changes in the player's time zone, and after a
 * finished game also the countdown and the change itself. During a game those two show in
 * the input bar instead ({@link PuzzleDayAlert}), so they are not repeated here. Shows the
 * notice when the player left an unfinished game of a puzzle that is no longer the daily one.
 * `challengeId` is the puzzle on screen; null when it came without the server render.
 */
export function PuzzleDayNote({
  challengeId,
}: Readonly<{ challengeId: string | null }>) {
  const t = useTranslations("PuzzleDay");
  const locale = useLocale();
  const { attempts, gameState } = useGameState();
  const day = usePuzzleDay();
  const playing = gameState === "playing";

  usePlayedPuzzleNotice(challengeId, playing && attempts.length > 0, () => {
    // The change happens at the same clock time every day, so the next one names it too.
    const changeTime = formatClockTime(nextPuzzleChangeAt(new Date()), locale);
    toast.info(t("changedNotice", { time: changeTime }));
  });

  return (
    <p
      className="min-h-[1rem] px-4 pb-4 text-center text-xs text-muted-foreground"
      data-testid="puzzle-day-note"
    >
      {day ? (
        <PhaseText
          changeAt={day.changeAt}
          phase={playing ? { kind: "calm" } : day.phase}
        />
      ) : null}
    </p>
  );
}

/** Countdown and change notice above the status bar of the input, during a game. */
export function PuzzleDayAlert() {
  const day = usePuzzleDay();
  if (!day || day.phase.kind === "calm") return null;
  return (
    <p
      className="mt-1 pl-1 text-xs text-muted-foreground lining-nums tabular-nums"
      data-testid="puzzle-day-alert"
    >
      <PhaseText changeAt={day.changeAt} phase={day.phase} />
    </p>
  );
}
