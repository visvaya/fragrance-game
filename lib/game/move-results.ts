import type { RevealedClues } from "@/lib/game/clue-reveal";
import type { AttemptFeedback } from "@/lib/game/guess-feedback";
import type { GuessHistoryItem } from "@/lib/game/guess-history";
import type { DifficultyLevel } from "@/lib/game/scoring";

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
};

/** The answer's label and difficulty, sent only once the game is over. */
export type AnswerReveal = {
  answerConcentration?: string | undefined;
  answerDifficulty?: DifficultyLevel | undefined;
  answerName?: string | undefined;
};

/** A started or resumed session with its guesses so far. */
export type StartGameResponse = AnswerReveal & {
  graceDeadline: string;
  guesses: GuessHistoryItem[];
  imageUrl: string | null;
  nonce: string;
  revealed: RevealedClues;
  sessionId: string;
};

/** Outcome of one guess. */
export type SubmitGuessResult = AnswerReveal & {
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
  /** True when the guess was the answer's scent in another concentration. */
  sameScentHit?: boolean;
};

/** Outcome of one skipped attempt. */
export type SkipAttemptResult = AnswerReveal & {
  gameStatus: "active" | "won" | "lost";
  imageUrl?: string | null;
  newNonce: string;
  revealed: RevealedClues;
};
