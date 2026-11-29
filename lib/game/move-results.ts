import type { RevealedClues } from "@/lib/game/clue-reveal";
import type { AttemptFeedback } from "@/lib/game/guess-feedback";
import type { GuessHistoryItem } from "@/lib/game/guess-history";

// Shapes the game actions return to the client. They live here, not in the actions,
// so lib/game and the UI can name them without importing the server layer.

/** Today's challenge as the client sees it, without the answer. */
export type DailyChallenge = {
  challenge_date: string;
  grace_deadline_at_utc: string;
  id: string;
  mode: string;
  /** Level-1 clues computed on the server (no guesses yet). */
  revealed: RevealedClues;
  /** Difficulty score of the answer, used for the score multiplier. */
  xsolve: number;
};

/** A started or resumed session with its guesses so far. */
export type StartGameResponse = {
  answerConcentration?: string | undefined;
  answerName?: string | undefined;
  graceDeadline: string;
  guesses: GuessHistoryItem[];
  imageUrl: string | null;
  nonce: string;
  revealed: RevealedClues;
  sessionId: string;
};

/** Outcome of one guess. */
export type SubmitGuessResult = {
  answerConcentration?: string | undefined;
  answerName?: string | undefined;
  feedback: AttemptFeedback;
  finalScore?: number | undefined;
  gameStatus: "active" | "won" | "lost";
  guessedPerfumeDetails?: {
    concentration: string;
    gender: string;
    year: number;
  };
  guessedPerfumers?: string[];
  hasGuessedNotes: boolean;
  imageUrl?: string | null;
  message?: string;
  newNonce: string;
  result: "correct" | "incorrect";
  revealed: RevealedClues;
};

/** Outcome of one skipped attempt. */
export type SkipAttemptResult = {
  answerConcentration?: string | undefined;
  answerName?: string | undefined;
  gameStatus: "active" | "won" | "lost";
  imageUrl?: string | null;
  newNonce: string;
  revealed: RevealedClues;
};
