"use client";

// eslint-disable-next-line no-restricted-imports -- ANIMATION: timer that moves the countdown to the next second or phase
import { useEffect, useState } from "react";

import {
  msUntilPhaseChange,
  puzzleDayPhase,
  puzzleEndsAt,
  type PuzzleDayPhase,
} from "@/lib/game/puzzle-day";
import { useMountEffect } from "@/lib/hooks/use-mount-effect";

/**
 * Follows the day of the puzzle on screen: calm, counting down, or changed. The change
 * time comes from the puzzle's own day, so a page that hydrates after midnight still shows
 * that its puzzle changed. The clock is read only after mount, so the server render and
 * hydration show nothing. The timer wakes only when the display changes (start of the
 * countdown, then every second), and a return to the tab updates it at once, because
 * background tabs delay timers.
 * @param puzzleDate - UTC day of the puzzle on screen, or null before one is loaded.
 * @returns The phase and the change time, or null before mount or without a puzzle.
 */
export function usePuzzleDay(puzzleDate: string | null): {
  changeAt: Date;
  phase: PuzzleDayPhase;
} | null {
  const [nowMs, setNowMs] = useState<number | null>(null);
  const changeAtMs =
    puzzleDate === null ? null : puzzleEndsAt(puzzleDate).getTime();

  useMountEffect(() => setNowMs(Date.now()));

  useEffect(() => {
    if (nowMs === null || changeAtMs === null) return;
    const delay = msUntilPhaseChange(nowMs, changeAtMs);
    if (delay === null) return;
    const tick = () => setNowMs(Date.now());
    const timer = setTimeout(tick, delay);
    const onVisible = () => {
      if (document.visibilityState === "visible") tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [nowMs, changeAtMs]);

  if (nowMs === null || changeAtMs === null) return null;
  return {
    changeAt: new Date(changeAtMs),
    phase: puzzleDayPhase(nowMs, changeAtMs),
  };
}
