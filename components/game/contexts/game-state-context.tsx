"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";

import { blurLevelAt, potentialScoreAt } from "@/lib/game/attempt-values";

import type { RevealedClues } from "@/lib/game/clue-reveal";
import type {
  Attempt,
  DailyPerfume,
  GameState,
  PuzzleOnScreen,
} from "@/lib/game/game-session-state";
import type { User } from "@supabase/supabase-js";

export type {
  Attempt,
  DailyPerfume,
  GameState,
} from "@/lib/game/game-session-state";

/** Maps server clues to the reveal values exposed by useGameState(). */
function toRevealValues(clues: RevealedClues) {
  return {
    revealedBrand: clues.brand,
    revealedPerfumer: clues.perfumer,
    revealedYear: clues.year,
  };
}

type GameStateContextType = {
  // Core state
  attempts: Attempt[];
  /** True when the anonymous sign-in gave up; a guess queued for it is dropped. */
  authFailed: boolean;
  /** True once anonymous auth JWT is ready – guards lazy startGame in game-actions-context */
  authReady: boolean;
  blurLevel: number;
  /** Clues computed on the server for the current progress. */
  clues: RevealedClues;
  currentAttempt: number;
  dailyPerfume: DailyPerfume;
  gameState: GameState;
  // Boolean flags (derived)
  loading: boolean;

  maxAttempts: number;
  potentialScore: number;
  /** The daily puzzle on screen; null until one is loaded. */
  puzzle: PuzzleOnScreen | null;
  revealedBrand: string;

  revealedPerfumer: string;
  revealedYear: string;
  revealLevel: number;
  sessionId: string | null;
  sessionReady: boolean;
  /** True when the start-up fetch failed, as opposed to a day without a puzzle. */
  startFailed: boolean;
  user: User | null;
};

const GameStateContext = createContext<GameStateContextType | undefined>(
  undefined,
);

type GameStateProviderProperties = {
  // State from parent orchestrator
  attempts: Attempt[];
  /** True when the anonymous sign-in gave up. */
  authFailed?: boolean;
  /** True once anonymous auth JWT is ready – guards lazy startGame in game-actions-context */
  authReady?: boolean;
  children: ReactNode;
  clues: RevealedClues;
  dailyPerfume: DailyPerfume;
  gameState: GameState;
  loading: boolean;
  maxAttempts: number;
  puzzle: PuzzleOnScreen | null;
  sessionId: string | null;
  sessionReady: boolean;
  /** True when the start-up fetch failed. */
  startFailed?: boolean;
  user: User | null;
};

/**
 * GameStateProvider - exposes core game state and the server-computed clues.
 * The provider never masks anything itself: it only passes clues through.
 */
export function GameStateProvider({
  attempts,
  authFailed = false,
  authReady = false,
  children,
  clues,
  dailyPerfume,
  gameState,
  loading,
  maxAttempts,
  puzzle,
  sessionId,
  sessionReady,
  startFailed = false,
  user,
}: Readonly<GameStateProviderProperties>) {
  const currentAttempt = attempts.length + 1;
  const revealLevel = Math.min(currentAttempt, maxAttempts);

  const blurLevel = blurLevelAt(
    revealLevel,
    gameState === "won" || gameState === "lost",
  );
  const potentialScore = potentialScoreAt(currentAttempt);

  // useMemo prevents a new context value object on every render –
  // without it, all useGameState() consumers re-render even when nothing changed.
  const value = useMemo<GameStateContextType>(
    () => ({
      ...toRevealValues(clues),
      attempts,
      authFailed,
      authReady,
      blurLevel,
      clues,
      currentAttempt,
      dailyPerfume,
      gameState,
      loading,
      maxAttempts,
      potentialScore,
      puzzle,
      revealLevel,
      sessionId,
      sessionReady,
      startFailed,
      user,
    }),
    [
      attempts,
      authFailed,
      authReady,
      blurLevel,
      clues,
      currentAttempt,
      dailyPerfume,
      gameState,
      loading,
      maxAttempts,
      potentialScore,
      puzzle,
      revealLevel,
      sessionId,
      sessionReady,
      startFailed,
      user,
    ],
  );

  // jscpd:ignore-start -- each context has its own provider value and error message and changes independently
  return (
    <GameStateContext.Provider value={value}>
      {children}
    </GameStateContext.Provider>
  );
}

/**
 * useGameState - Hook to access game state
 * Use this for components that need game data (clues, attempts, progress)
 */
export function useGameState() {
  const context = useContext(GameStateContext);
  if (!context) {
    throw new Error("useGameState must be used within GameStateProvider");
  }
  return context;
}
// jscpd:ignore-end
