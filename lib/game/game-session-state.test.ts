import { describe, expect, it } from "vitest";

import { MAX_GUESSES } from "@/lib/constants";
import { HIDDEN_CLUES, type RevealedClues } from "@/lib/game/clue-reveal";
import {
  SKELETON_PERFUME,
  SKIPPED_ATTEMPT,
  gameSessionReducer,
  initialGameSessionState,
  type GameSessionState,
} from "@/lib/game/game-session-state";

import type {
  DailyChallenge,
  SkipAttemptResult,
  StartGameResponse,
  SubmitGuessResult,
} from "@/lib/game/move-results";
import type { AttemptFeedback } from "@/lib/game/guess-feedback";
import type { GuessHistoryItem } from "@/lib/game/guess-history";

const MAX_ATTEMPTS = MAX_GUESSES;

const FEEDBACK: AttemptFeedback = {
  allNotesMatch: true,
  brandMatch: true,
  perfumerMatch: "none",
  sharedNotes: 5,
  yearDirection: "higher",
  yearMatch: "wrong",
};

const CHALLENGE_CLUES: RevealedClues = { ...HIDDEN_CLUES, brand: "C____l" };
const SESSION_CLUES: RevealedClues = { ...HIDDEN_CLUES, brand: "Ch___l" };
const NEXT_CLUES: RevealedClues = { ...HIDDEN_CLUES, brand: "Cha__l" };

const CHALLENGE: Pick<DailyChallenge, "challenge_date" | "id" | "revealed"> = {
  challenge_date: "2026-11-29",
  id: "challenge-1",
  revealed: CHALLENGE_CLUES,
};

function guessItem(
  overrides: Partial<GuessHistoryItem> = {},
): GuessHistoryItem {
  return {
    brandName: "Chanel",
    concentration: "EDP",
    feedback: FEEDBACK,
    gender: "Female",
    isCorrect: false,
    perfumeId: "perfume-1",
    perfumeName: "N5",
    perfumers: ["Polge"],
    timestamp: "2026-11-19T10:00:00Z",
    year: 1921,
    ...overrides,
  };
}

function session(
  overrides: Partial<StartGameResponse> = {},
): StartGameResponse {
  return {
    graceDeadline: "2026-11-20T00:00:00Z",
    guesses: [],
    imageUrl: "/session.jpg",
    nonce: "nonce-1",
    revealed: SESSION_CLUES,
    sessionId: "session-1",
    ...overrides,
  };
}

function guessResult(
  overrides: Partial<SubmitGuessResult> = {},
): SubmitGuessResult {
  return {
    feedback: FEEDBACK,
    gameStatus: "active",
    guessedPerfumeDetails: { concentration: "EDT", gender: "Male", year: 2015 },
    guessedPerfumers: ["Creator"],
    hasGuessedNotes: true,
    imageUrl: null,
    newNonce: "nonce-2",
    result: "incorrect",
    revealed: NEXT_CLUES,
    ...overrides,
  };
}

function skipResult(
  overrides: Partial<SkipAttemptResult> = {},
): SkipAttemptResult {
  return {
    gameStatus: "active",
    imageUrl: null,
    newNonce: "nonce-2",
    revealed: NEXT_CLUES,
    ...overrides,
  };
}

const GUESS = { brand: "Dior", perfumeId: "perfume-9", perfumeName: "Sauvage" };

function playing(overrides: Partial<GameSessionState> = {}): GameSessionState {
  return {
    ...initialGameSessionState({
      initialChallenge: CHALLENGE,
      initialSession: session(),
    }),
    ...overrides,
  };
}

describe("initialGameSessionState", () => {
  it("is empty and not ready without a challenge and a session", () => {
    expect(initialGameSessionState({})).toEqual({
      attempts: [],
      clues: HIDDEN_CLUES,
      dailyPerfume: SKELETON_PERFUME,
      gameState: "playing",
      imageUrl: "/placeholder.svg?height=400&width=400",
      nonce: "",
      puzzle: null,
      sessionId: null,
      sessionReady: false,
    });
  });

  it("uses the SSR challenge without a session: its clues, not ready", () => {
    expect(
      initialGameSessionState({
        initialChallenge: CHALLENGE,
        initialImageUrl: "/ssr.jpg",
        initialSession: null,
      }),
    ).toEqual({
      attempts: [],
      clues: CHALLENGE_CLUES,
      dailyPerfume: {
        concentration: undefined,
        difficulty: undefined,
        id: "daily",
        imageUrl: "/ssr.jpg",
        name: "Mystery Perfume",
      },
      gameState: "playing",
      imageUrl: "/ssr.jpg",
      nonce: "",
      puzzle: { date: "2026-11-29", id: "challenge-1" },
      sessionId: null,
      sessionReady: false,
    });
  });

  it("restores a session in progress", () => {
    const state = initialGameSessionState({
      initialChallenge: CHALLENGE,
      initialSession: session({
        guesses: [guessItem(), guessItem({ isSkip: true })],
      }),
    });

    expect(state.attempts).toHaveLength(2);
    expect(state.attempts[0]).toMatchObject({ brand: "Chanel", guess: "N5" });
    expect(state.attempts[1]).toMatchObject({ guess: "", isSkipped: true });
    expect(state).toMatchObject({
      clues: SESSION_CLUES,
      gameState: "playing",
      imageUrl: "/session.jpg",
      nonce: "nonce-1",
      sessionId: "session-1",
      sessionReady: true,
    });
  });

  it("restores a won session", () => {
    const state = initialGameSessionState({
      initialChallenge: CHALLENGE,
      initialSession: session({
        answerConcentration: "EDP",
        answerDifficulty: 2,
        answerName: "N5",
        guesses: [guessItem({ isCorrect: true })],
      }),
    });

    expect(state.gameState).toBe("won");
    expect(state.dailyPerfume).toMatchObject({
      concentration: "EDP",
      difficulty: 2,
      name: "N5",
    });
  });

  it("restores a session lost by the number of attempts", () => {
    const state = initialGameSessionState({
      initialChallenge: CHALLENGE,
      initialSession: session({
        guesses: Array.from({ length: MAX_ATTEMPTS }, () => guessItem()),
      }),
    });

    expect(state.gameState).toBe("lost");
  });
});

describe("gameSessionReducer", () => {
  it("sessionHydrated: loads the session of the client-side init", () => {
    const initial = initialGameSessionState({});

    const state = gameSessionReducer(initial, {
      challenge: CHALLENGE,
      session: session({
        answerConcentration: "EDP",
        answerDifficulty: 4,
        answerName: "N5",
        guesses: [guessItem(), guessItem({ isCorrect: true })],
      }),
      type: "sessionHydrated",
    });

    expect(state.attempts).toHaveLength(2);
    expect(state).toMatchObject({
      clues: SESSION_CLUES,
      dailyPerfume: {
        concentration: "EDP",
        difficulty: 4,
        id: "daily",
        imageUrl: "/placeholder.svg",
        name: "N5",
      },
      gameState: "won",
      imageUrl: "/session.jpg",
      nonce: "nonce-1",
      puzzle: { date: "2026-11-29", id: "challenge-1" },
      sessionId: "session-1",
    });
  });

  it("sessionHydrated: keeps the name secret and the image when the session has none", () => {
    const initial = initialGameSessionState({});

    const state = gameSessionReducer(initial, {
      challenge: CHALLENGE,
      session: session({ imageUrl: null }),
      type: "sessionHydrated",
    });

    expect(state.dailyPerfume.name).toBe("Mystery Perfume");
    expect(state.imageUrl).toBe(initial.imageUrl);
    expect(state.gameState).toBe("playing");
  });

  it("sessionHydrated: keeps the missing-data marks of a guess", () => {
    const state = gameSessionReducer(initialGameSessionState({}), {
      challenge: CHALLENGE,
      session: session({
        guesses: [guessItem({ hasGuessedNotes: false, year: 0 })],
      }),
      type: "sessionHydrated",
    });
    expect(state.attempts[0]).toMatchObject({
      hasGuessedNotes: false,
      year: 0,
    });
  });

  it("sessionHydrated: keeps the same-scent mark of a guess", () => {
    const state = gameSessionReducer(initialGameSessionState({}), {
      challenge: CHALLENGE,
      session: session({ guesses: [guessItem({ sameScentHit: true })] }),
      type: "sessionHydrated",
    });
    expect(state.attempts[0]?.sameScentHit).toBe(true);
  });

  it("sessionReady: marks the session ready", () => {
    const state = gameSessionReducer(playing({ sessionReady: false }), {
      type: "sessionReady",
    });

    expect(state.sessionReady).toBe(true);
  });

  it("lazySessionStarted: stores the new session and marks it ready", () => {
    const state = gameSessionReducer(
      playing({ nonce: "", sessionId: null, sessionReady: false }),
      {
        session: {
          imageUrl: "/lazy.jpg",
          nonce: "lazy-nonce",
          sessionId: "lazy-1",
        },
        type: "lazySessionStarted",
      },
    );

    expect(state).toMatchObject({
      imageUrl: "/lazy.jpg",
      nonce: "lazy-nonce",
      sessionId: "lazy-1",
      sessionReady: true,
    });
  });

  it("lazySessionStarted: shows moves the session already had, then the new one", () => {
    // The page came without the player's session (a failed read), so the board was empty.
    const started = gameSessionReducer(playing(), {
      session: {
        imageUrl: null,
        nonce: "n",
        priorGuesses: [guessItem()],
        sessionId: "s",
      },
      type: "lazySessionStarted",
    });
    const state = gameSessionReducer(started, {
      guess: GUESS,
      result: guessResult(),
      type: "guessResolved",
    });

    expect(state.attempts.map((attempt) => attempt.guess)).toEqual([
      "N5",
      GUESS.perfumeName,
    ]);
  });

  it("lazySessionStarted: keeps the board when the session had no earlier moves", () => {
    const before = gameSessionReducer(playing(), {
      guess: GUESS,
      result: guessResult(),
      type: "guessResolved",
    });
    const state = gameSessionReducer(before, {
      session: { imageUrl: null, nonce: "n", priorGuesses: [], sessionId: "s" },
      type: "lazySessionStarted",
    });

    expect(state.attempts).toEqual(before.attempts);
  });

  it("guessResolved: records a guess whose perfume details are missing", () => {
    const { guessedPerfumeDetails: _details, ...withoutDetails } =
      guessResult();
    const state = gameSessionReducer(playing(), {
      guess: GUESS,
      result: withoutDetails,
      type: "guessResolved",
    });

    expect(state.attempts.at(-1)).toMatchObject({
      concentration: undefined,
      gender: undefined,
      guess: GUESS.perfumeName,
      year: undefined,
    });
  });

  it("lazySessionStarted: keeps the image when the session has none", () => {
    const state = gameSessionReducer(playing({ imageUrl: "/before.jpg" }), {
      session: { imageUrl: null, nonce: "n", sessionId: "s" },
      type: "lazySessionStarted",
    });

    expect(state.imageUrl).toBe("/before.jpg");
  });

  it("guessResolved: appends the attempt and takes clues, nonce and image from the result", () => {
    const state = gameSessionReducer(playing(), {
      guess: GUESS,
      result: guessResult({ imageUrl: "/step2.jpg" }),
      type: "guessResolved",
    });

    expect(state.attempts).toEqual([
      {
        brand: "Dior",
        concentration: "EDT",
        feedback: FEEDBACK,
        gender: "Male",
        guess: "Sauvage",
        hasGuessedNotes: true,
        isCorrect: false,
        perfumeId: "perfume-9",
        perfumers: ["Creator"],
        year: 2015,
      },
    ]);
    expect(state).toMatchObject({
      clues: NEXT_CLUES,
      gameState: "playing",
      imageUrl: "/step2.jpg",
      nonce: "nonce-2",
    });
  });

  it("guessResolved: takes the same-scent mark from the result", () => {
    const state = gameSessionReducer(playing(), {
      guess: GUESS,
      result: guessResult({ result: "correct", sameScentHit: true }),
      type: "guessResolved",
    });
    expect(state.attempts[0]?.sameScentHit).toBe(true);
  });

  it("guessResolved: keeps nonce and image the result does not carry", () => {
    const state = gameSessionReducer(playing(), {
      guess: GUESS,
      result: guessResult({ newNonce: "" }),
      type: "guessResolved",
    });

    expect(state).toMatchObject({ imageUrl: "/session.jpg", nonce: "nonce-1" });
  });

  it("guessResolved: a correct guess wins and reveals the answer", () => {
    const state = gameSessionReducer(playing(), {
      guess: GUESS,
      result: guessResult({
        answerConcentration: "EDP",
        answerDifficulty: 5,
        answerName: "Sauvage",
        gameStatus: "won",
        result: "correct",
      }),
      type: "guessResolved",
    });

    expect(state.gameState).toBe("won");
    expect(state.attempts[0]?.isCorrect).toBe(true);
    expect(state.dailyPerfume).toMatchObject({
      concentration: "EDP",
      difficulty: 5,
      name: "Sauvage",
    });
  });

  it("guessResolved: the server's lost status loses the game", () => {
    const state = gameSessionReducer(playing(), {
      guess: GUESS,
      result: guessResult({ answerName: "Sauvage", gameStatus: "lost" }),
      type: "guessResolved",
    });

    expect(state.gameState).toBe("lost");
  });

  it("guessResolved: the last attempt loses the game even when the server says active", () => {
    const state = gameSessionReducer(
      playing({
        attempts: Array.from(
          { length: MAX_ATTEMPTS - 1 },
          () => SKIPPED_ATTEMPT,
        ),
      }),
      {
        guess: GUESS,
        result: guessResult(),
        type: "guessResolved",
      },
    );

    expect(state.attempts).toHaveLength(MAX_ATTEMPTS);
    expect(state.gameState).toBe("lost");
  });

  it("skipResolved: appends a skipped attempt and takes clues, nonce and image", () => {
    const state = gameSessionReducer(playing(), {
      result: skipResult({ imageUrl: "/step2.jpg" }),
      type: "skipResolved",
    });

    expect(state.attempts).toEqual([SKIPPED_ATTEMPT]);
    expect(state).toMatchObject({
      clues: NEXT_CLUES,
      gameState: "playing",
      imageUrl: "/step2.jpg",
      nonce: "nonce-2",
    });
  });

  it("skipResolved: a lost game reveals the answer", () => {
    const state = gameSessionReducer(playing(), {
      result: skipResult({
        answerConcentration: "EDP",
        answerDifficulty: 5,
        answerName: "Sauvage",
        gameStatus: "lost",
      }),
      type: "skipResolved",
    });

    expect(state.gameState).toBe("lost");
    expect(state.dailyPerfume).toMatchObject({
      concentration: "EDP",
      difficulty: 5,
      name: "Sauvage",
    });
  });

  it("resetCleared: drops the session but keeps it ready", () => {
    const state = gameSessionReducer(
      playing({ attempts: [SKIPPED_ATTEMPT], gameState: "lost" }),
      { type: "resetCleared" },
    );

    expect(state).toEqual({
      attempts: [],
      clues: HIDDEN_CLUES,
      dailyPerfume: SKELETON_PERFUME,
      gameState: "playing",
      imageUrl: "/placeholder.svg",
      nonce: "",
      // A reset replays the same day, so the puzzle on screen stays until the reload.
      puzzle: { date: "2026-11-29", id: "challenge-1" },
      sessionId: null,
      sessionReady: true,
    });
  });

  it("resetReloaded: loads the new session with the session id as the image cache buster", () => {
    const cleared = gameSessionReducer(playing(), { type: "resetCleared" });

    const state = gameSessionReducer(cleared, {
      challenge: CHALLENGE,
      session: session({ sessionId: "session-2" }),
      type: "resetReloaded",
    });

    expect(state).toMatchObject({
      attempts: [],
      clues: SESSION_CLUES,
      dailyPerfume: {
        concentration: undefined,
        difficulty: undefined,
        id: "daily",
        imageUrl: "/placeholder.svg",
        name: "Mystery Perfume",
      },
      gameState: "playing",
      imageUrl: "/session.jpg?reset=session-2",
      nonce: "nonce-1",
      sessionId: "session-2",
    });
  });

  it("resetReloaded: falls back to the placeholder image when the session has none", () => {
    const state = gameSessionReducer(playing(), {
      challenge: CHALLENGE,
      session: session({ imageUrl: null }),
      type: "resetReloaded",
    });

    expect(state.imageUrl).toBe("/placeholder.svg");
  });

  it("does not mutate the previous state", () => {
    const before = playing();
    const snapshot = structuredClone(before);

    gameSessionReducer(before, {
      guess: GUESS,
      result: guessResult(),
      type: "guessResolved",
    });

    expect(before).toEqual(snapshot);
  });
});
