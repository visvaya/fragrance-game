"use client";

// eslint-disable-next-line no-restricted-imports -- ANIMATION: timer that moves the countdown to the next second or phase
import { useEffect, useState } from "react";

import { useMountEffect } from "@/lib/hooks/use-mount-effect";
import {
  msUntilPhaseChange,
  nextPuzzleChangeAt,
  puzzleDayPhase,
  type PuzzleDayPhase,
} from "@/lib/game/puzzle-day";

type Clock = { changeAtMs: number; nowMs: number };

/**
 * Follows the day of the puzzle on screen: calm, counting down, or changed. The clock is
 * read only after mount, so the server render and hydration show nothing. The timer wakes
 * only when the display changes (start of the countdown, then every second), and a return
 * to the tab updates it at once, because background tabs delay timers.
 * @returns The phase and the change time, or null before mount.
 */
export function usePuzzleDay(): {
  changeAt: Date;
  phase: PuzzleDayPhase;
} | null {
  const [clock, setClock] = useState<Clock | null>(null);

  useMountEffect(() => {
    const now = new Date();
    setClock({
      changeAtMs: nextPuzzleChangeAt(now).getTime(),
      nowMs: now.getTime(),
    });
  });

  useEffect(() => {
    if (!clock) return;
    const delay = msUntilPhaseChange(clock.nowMs, clock.changeAtMs);
    if (delay === null) return;
    const tick = () =>
      setClock((current) => current && { ...current, nowMs: Date.now() });
    const timer = setTimeout(tick, delay);
    const onVisible = () => {
      if (document.visibilityState === "visible") tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [clock]);

  if (!clock) return null;
  return {
    changeAt: new Date(clock.changeAtMs),
    phase: puzzleDayPhase(clock.nowMs, clock.changeAtMs),
  };
}
