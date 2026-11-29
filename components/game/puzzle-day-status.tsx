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
  type PlayedPuzzle,
  previousUtcDay,
  PUZZLE_DAY_CONFIG,
  type PuzzleDayPhase,
  unfinishedPreviousPuzzle,
} from "@/lib/game/puzzle-day";
import type { PuzzleOnScreen } from "@/lib/game/game-session-state";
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
  puzzle: PuzzleOnScreen | null,
  inProgress: boolean,
  notify: (left: PlayedPuzzle) => void,
) {
  const checked = useRef(false);
  useEffect(() => {
    if (puzzle === null) return;
    try {
      if (!checked.current) {
        checked.current = true;
        const left = unfinishedPreviousPuzzle(
          parsePlayedPuzzle(localStorage.getItem(PLAYED_PUZZLE_STORAGE_KEY)),
          puzzle.id,
        );
        if (left) notify(left);
      }
      const played: PlayedPuzzle = {
        challengeId: puzzle.id,
        date: puzzle.date,
        inProgress,
      };
      localStorage.setItem(PLAYED_PUZZLE_STORAGE_KEY, JSON.stringify(played));
    } catch {
      // Storage unavailable: the notice is a convenience, the game works without it.
    }
  }, [puzzle, inProgress, notify]);
}

/** Opens today's puzzle: the game page without the `day` parameter of an earlier one. */
const openTodaysPuzzle = () =>
  globalThis.location.assign(globalThis.location.pathname);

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
        onClick={openTodaysPuzzle}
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
 * notice when the player left an unfinished game of a puzzle that is no longer the daily one,
 * with a button to finish it outside the ranking when it is yesterday's.
 */
export function PuzzleDayNote() {
  const t = useTranslations("PuzzleDay");
  const locale = useLocale();
  const { attempts, gameState, puzzle } = useGameState();
  const day = usePuzzleDay(puzzle?.date ?? null);
  const playing = gameState === "playing";

  usePlayedPuzzleNotice(puzzle, playing && attempts.length > 0, (left) => {
    // The change happens at the same clock time every day, so the next one names it too.
    const changeTime = formatClockTime(nextPuzzleChangeAt(new Date()), locale);
    if (puzzle === null || left.date !== previousUtcDay(puzzle.date)) {
      toast.info(t("changedNotice", { time: changeTime }));
      return;
    }
    toast.info(t("changedNoticeResumable", { time: changeTime }), {
      action: {
        label: t("finishPrevious"),
        onClick: () => globalThis.location.assign(`?day=${left.date}`),
      },
      duration: PUZZLE_DAY_CONFIG.finishOfferDurationMs,
    });
  });

  // A game still going after its day ended: the change itself shows in the input bar.
  const pastItsDay = playing && day?.phase.kind === "changed";
  return (
    <p
      className="min-h-[1rem] px-4 pb-4 text-center text-xs text-muted-foreground"
      data-testid="puzzle-day-note"
    >
      {day && pastItsDay ? t("unranked") : null}
      {day && !pastItsDay ? (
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
  const { puzzle } = useGameState();
  const day = usePuzzleDay(puzzle?.date ?? null);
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
