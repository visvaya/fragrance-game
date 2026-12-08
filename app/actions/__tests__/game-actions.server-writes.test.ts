/**
 * Game state is written only with the service role: the player's own client may read
 * its session rows but never writes them, and every write names the signed-in player.
 */
import * as Sentry from "@sentry/nextjs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { trackEvent } from "@/lib/analytics-server";
import { checkRateLimit } from "@/lib/redis";

import {
  initializeAndGuess,
  initializeAndSkip,
  initializeGame,
  skipAttempt,
  startGame,
  submitGuess,
} from "../game-actions";
import { played } from "./helpers/played";

import {
  ANSWER_ID,
  CHALLENGE_ID,
  FUTURE_DATE,
  GUESS_ID,
  makeSession,
  NONCE,
  NOW,
  PAST_DATE,
  type Query,
  SESSION_ID,
  USER_ID,
  useClients,
} from "./helpers/game-db-double";

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
  unstable_cache: vi.fn().mockImplementation((function_: unknown) => function_),
}));
vi.mock("@/lib/supabase/server", () => ({
  createAdminClient: vi.fn(),
  createClient: vi.fn(),
}));
vi.mock("@/lib/redis", () => ({
  checkRateLimit: vi.fn().mockResolvedValue(true),
}));
vi.mock("@/lib/analytics-server", () => ({
  identifyUser: vi.fn(),
  trackEvent: vi.fn(),
}));
vi.mock("@/lib/env", () => ({
  env: { NEXT_PUBLIC_ASSETS_HOST: "assets.test.com", NODE_ENV: "test" },
}));
vi.mock("@sentry/nextjs", () => ({
  captureException: vi.fn(),
  setUser: vi.fn(),
}));

const OTHER_PLAYER_ID = "55555555-5555-4555-8555-555555555555";

/** The one call that writes the final move and the result, with the result's columns. */
const finishCall = (result: Record<string, unknown>): unknown =>
  expect.objectContaining({
    op: "rpc",
    table: "finish_game_session",
    values: expect.objectContaining({
      p_expected_nonce: NONCE,
      p_player_id: USER_ID,
      p_result: expect.objectContaining(result),
      p_session_id: SESSION_ID,
    }),
  });

describe("game state writes go through the service role", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("creates a new session for the signed-in player", async () => {
    const writes = useClients({ session: makeSession(0) });

    await startGame(CHALLENGE_ID);

    expect(writes).toEqual([
      expect.objectContaining({
        op: "insert",
        table: "game_sessions",
        values: expect.objectContaining({
          attempts_count: 0,
          challenge_id: CHALLENGE_ID,
          player_id: USER_ID,
          status: "active",
        }),
      }),
    ]);
  });

  it("reads the session of a move by its id and the signed-in player", async () => {
    const reads: Query[] = [];
    useClients({ reads, session: makeSession(2) });

    await played(submitGuess(SESSION_ID, ANSWER_ID, NONCE));

    expect(reads).toContainEqual(
      expect.objectContaining({
        eqs: { id: SESSION_ID, player_id: USER_ID },
        table: "game_sessions",
      }),
    );
  });

  it.each([
    ["guess", async () => submitGuess(SESSION_ID, ANSWER_ID, NONCE)],
    ["skip", async () => skipAttempt(SESSION_ID, NONCE)],
  ])(
    "refuses a %s in another player's session and writes nothing",
    async (_kind, move) => {
      const writes = useClients({
        session: { ...makeSession(2), player_id: OTHER_PLAYER_ID },
      });

      await expect(move()).rejects.toThrow("Session not found");
      expect(writes).toEqual([]);
    },
  );

  it("applies a winning guess and records the result in one write", async () => {
    const writes = useClients({ session: makeSession(2) });

    const result = await played(submitGuess(SESSION_ID, ANSWER_ID, NONCE));

    expect(result.gameStatus).toBe("won");
    expect(writes).toEqual([
      finishCall({ attempts: 3, session_id: SESSION_ID, status: "won" }),
    ]);
  });

  it("scores a win with the difficulty stored when the puzzle was published", async () => {
    const writes = useClients({
      admin: { snapshot: { xsolve: 1 } },
      session: makeSession(2),
    });

    await played(submitGuess(SESSION_ID, ANSWER_ID, NONCE));

    // 490 points for the third attempt, +30% at the stored score 1; the live 0.5 would give 564.
    expect(writes).toEqual([finishCall({ score: 637, score_raw: 490 })]);
  });

  it.each([
    ["guess", async () => submitGuess(SESSION_ID, ANSWER_ID, NONCE)],
    ["skip", async () => skipAttempt(SESSION_ID, NONCE)],
  ])(
    "dates the whole %s by its arrival, however long the rest takes",
    async (_kind, move) => {
      const writes = useClients({ session: makeSession(5) });
      // The first wait of a move: everything after it would read a later clock.
      vi.mocked(checkRateLimit).mockImplementationOnce(async () => {
        await Promise.resolve();
        vi.setSystemTime(NOW.getTime() + 60_000);
      });

      await move();

      const startTime = new Date(makeSession(5).start_time);
      expect(writes.map(({ values }) => values)).toEqual([
        expect.objectContaining({
          p_guesses: [
            expect.objectContaining({ timestamp: NOW.toISOString() }),
          ],
          p_last_guess: NOW.toISOString(),
          p_result: expect.objectContaining({
            time_seconds: (NOW.getTime() - startTime.getTime()) / 1000,
          }),
        }),
      ]);
    },
  );

  it("records the loss after the final skip", async () => {
    const writes = useClients({ session: makeSession(5) });

    const result = await played(skipAttempt(SESSION_ID, NONCE));

    expect(result.gameStatus).toBe("lost");
    expect(writes).toEqual([
      finishCall({ attempts: 6, score: 0, status: "lost" }),
    ]);
  });

  it("keeps a won game started as a guest out of the ranking", async () => {
    const writes = useClients({
      session: { ...makeSession(2), metadata: { started_as_guest: true } },
    });

    await played(submitGuess(SESSION_ID, ANSWER_ID, NONCE));

    expect(writes).toEqual([
      finishCall({
        is_ranked: false,
        ranked_reason: "started_as_guest",
        status: "won",
      }),
    ]);
  });

  it("keeps a lost game started as a guest out of the ranking", async () => {
    const writes = useClients({
      session: { ...makeSession(5), metadata: { started_as_guest: true } },
    });

    await played(skipAttempt(SESSION_ID, NONCE));

    expect(writes).toEqual([
      finishCall({
        is_ranked: false,
        ranked_reason: "started_as_guest",
        status: "lost",
      }),
    ]);
  });

  it("reports a conflict when the nonce changed before the skip was written", async () => {
    useClients({
      admin: { updateMatchesNoRow: true },
      session: makeSession(1),
    });

    await expect(skipAttempt(SESSION_ID, NONCE)).resolves.toEqual({
      error: "conflict",
      ok: false,
    });
  });

  // A skip whose response was lost reaches a game it already ended; it must not reopen it.
  it("reports a conflict for a skip on a finished game and writes nothing", async () => {
    const writes = useClients({
      session: { ...makeSession(3), status: "won" },
    });

    await expect(skipAttempt(SESSION_ID, NONCE)).resolves.toEqual({
      error: "conflict",
      ok: false,
    });
    expect(writes.filter(({ op }) => op === "update")).toHaveLength(0);
  });

  it("reports a conflict when the nonce changed before the guess was written", async () => {
    useClients({
      admin: { updateMatchesNoRow: true },
      session: makeSession(1),
    });

    await expect(submitGuess(SESSION_ID, GUESS_ID, NONCE)).resolves.toEqual({
      error: "conflict",
      ok: false,
    });
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });

  it("reports a failed guess write to Sentry instead of a conflict", async () => {
    useClients({ admin: { updateFails: true }, session: makeSession(1) });

    const move = submitGuess(SESSION_ID, GUESS_ID, NONCE);

    await expect(move).rejects.toThrow("Game session update failed");
    expect(Sentry.captureException).toHaveBeenCalledTimes(1);
    expect(Sentry.captureException).toHaveBeenCalledWith(expect.any(Error), {
      extra: expect.objectContaining({ dbCode: "57014" }),
    });
  });

  it("reports a failed skip write to Sentry instead of a conflict", async () => {
    useClients({ admin: { updateFails: true }, session: makeSession(1) });

    const move = skipAttempt(SESSION_ID, NONCE);

    await expect(move).rejects.toThrow("Game session update failed");
    expect(Sentry.captureException).toHaveBeenCalledTimes(1);
    expect(Sentry.captureException).toHaveBeenCalledWith(expect.any(Error), {
      extra: expect.objectContaining({ dbCode: "57014" }),
    });
  });

  it.each([
    ["guess", async () => submitGuess(SESSION_ID, GUESS_ID, NONCE)],
    ["skip", async () => skipAttempt(SESSION_ID, NONCE)],
  ])(
    "throws and reports when the %s that ends the game cannot be written",
    async (_kind, move) => {
      useClients({ admin: { finishFails: true }, session: makeSession(5) });

      await expect(move()).rejects.toThrow("Game session update failed");
      expect(Sentry.captureException).toHaveBeenCalledTimes(1);
      expect(trackEvent).not.toHaveBeenCalledWith(
        "game_completed",
        expect.anything(),
        USER_ID,
      );
    },
  );

  it.each([
    ["guess", async () => submitGuess(SESSION_ID, GUESS_ID, NONCE)],
    ["skip", async () => skipAttempt(SESSION_ID, NONCE)],
  ])(
    "reports a conflict when another move finished the game before this %s",
    async (_kind, move) => {
      useClients({
        admin: { updateMatchesNoRow: true },
        session: makeSession(5),
      });

      await expect(move()).resolves.toEqual({ error: "conflict", ok: false });
    },
  );

  it("refuses the final skip and writes nothing when the challenge timing is missing", async () => {
    const writes = useClients({
      admin: { timingMissing: true },
      session: makeSession(5),
    });

    await expect(skipAttempt(SESSION_ID, NONCE)).rejects.toThrow(
      "Challenge data missing",
    );
    expect(writes).toEqual([]);
  });

  it("tracks the finished game only after it is written", async () => {
    const writes = useClients({ session: makeSession(2) });
    const writtenBeforeTracking: string[][] = [];
    vi.mocked(trackEvent).mockImplementation(() => {
      writtenBeforeTracking.push(writes.map(({ table }) => table));
    });

    await played(submitGuess(SESSION_ID, ANSWER_ID, NONCE));

    expect(writtenBeforeTracking).toEqual([
      ["finish_game_session"],
      ["finish_game_session"],
    ]);
    expect(vi.mocked(trackEvent).mock.calls.map(([name]) => name)).toEqual([
      "guess_submitted",
      "game_completed",
    ]);
  });

  it("creates the session and applies the first guess without client writes", async () => {
    const writes = useClients({ session: makeSession(0) });

    await played(initializeAndGuess(CHALLENGE_ID, GUESS_ID));

    expect(writes.map(({ op, table }) => `${op} ${table}`)).toEqual([
      "insert game_sessions",
      "update game_sessions",
    ]);
    expect(writes[1]?.eqs).toEqual({
      id: SESSION_ID,
      last_nonce: writes[0]?.values["last_nonce"],
      player_id: USER_ID,
    });
  });

  it("reads each row a first guess needs without re-reading what it already has", async () => {
    const reads: Query[] = [];
    useClients({ reads, session: makeSession(0) });

    await played(initializeAndGuess(CHALLENGE_ID, GUESS_ID));

    // No start picture or start clues (the move's own response replaces them), and the
    // picture after the move comes from the known answer and progress, not a session re-read.
    expect(reads.map(({ table }) => table)).toEqual([
      "game_sessions", // the player has no session yet
      "daily_challenges", // the challenge is startable
      "game_sessions", // the move loads the session it plays in
      "daily_challenges", // answer, grace deadline and snapshot
      "perfumes", // the guessed perfume
      "perfumes", // the answer
      "perfume_assets", // the picture for the next step
    ]);
  });

  it.each([
    ["the daily game", async () => initializeGame(), 1],
    ["the first skip", async () => initializeAndSkip(CHALLENGE_ID), 0],
  ])(
    "returns an exceeded start limit of %s as a value, not an empty board",
    async (_kind, start, readsBeforeStart) => {
      const writes = useClients({ session: makeSession(0) });
      for (let read = 0; read < readsBeforeStart; read++) {
        vi.mocked(checkRateLimit).mockResolvedValueOnce(undefined);
      }
      vi.mocked(checkRateLimit).mockRejectedValueOnce(
        new Error("Rate limit exceeded for startGame. Please try again later."),
      );

      await expect(start()).resolves.toEqual({
        error: "rate_limited",
        ok: false,
      });
      expect(writes).toEqual([]);
    },
  );

  it("rejects the daily game when the session cannot be created, so the client shows a failed start", async () => {
    vi.spyOn(console, "error").mockReturnValue(undefined);
    useClients({
      admin: { insertError: { code: "XX000", message: "internal error" } },
      session: makeSession(0),
    });

    await expect(initializeGame()).rejects.toThrow("Failed to create session");
    expect(Sentry.captureException).toHaveBeenCalledOnce();
  });

  it("refuses to start tomorrow's challenge and writes nothing", async () => {
    const writes = useClients({
      admin: { challengeDate: FUTURE_DATE },
      session: makeSession(0),
    });

    await expect(startGame(CHALLENGE_ID)).rejects.toThrow(
      "Challenge not available yet",
    );
    expect(writes).toEqual([]);
  });

  it("refuses to start an unknown challenge and writes nothing", async () => {
    const writes = useClients({
      admin: { challengeDate: null },
      session: makeSession(0),
    });

    await expect(startGame(CHALLENGE_ID)).rejects.toThrow(
      "Challenge not found",
    );
    expect(writes).toEqual([]);
  });

  it("refuses the first guess on tomorrow's challenge before any write", async () => {
    const writes = useClients({
      admin: { challengeDate: FUTURE_DATE },
      session: makeSession(0),
    });

    await expect(initializeAndGuess(CHALLENGE_ID, GUESS_ID)).rejects.toThrow(
      "Challenge not available yet",
    );
    expect(writes).toEqual([]);
  });

  it("still starts a challenge from an earlier day", async () => {
    const writes = useClients({
      admin: { challengeDate: PAST_DATE },
      session: makeSession(0),
    });

    await startGame(CHALLENGE_ID);

    expect(writes.map(({ op, table }) => `${op} ${table}`)).toEqual([
      "insert game_sessions",
    ]);
  });

  it("reads the only stored session without ordering or limiting", async () => {
    const existing = makeSession(2);
    useClients({ existing, session: existing });

    const result = await startGame(CHALLENGE_ID);

    expect(result.sessionId).toBe(SESSION_ID);
  });

  it("reports a failed session lookup to Sentry and starts a new session", async () => {
    const lookupError = { code: "57014", message: "statement timeout" };
    const writes = useClients({
      admin: { lookupError },
      session: makeSession(0),
    });

    await startGame(CHALLENGE_ID);

    expect(Sentry.captureException).toHaveBeenCalledWith(
      new Error("Session lookup failed"),
      { extra: { dbCode: "57014", dbError: "statement timeout" } },
    );
    expect(writes.map(({ op, table }) => `${op} ${table}`)).toEqual([
      "insert game_sessions",
    ]);
  });

  it("returns the history of the session it resumed, for a page rendered without it", async () => {
    const existing = makeSession(1);
    useClients({ existing, session: existing });
    const { guesses } = await startGame(CHALLENGE_ID);

    const result = await played(initializeAndGuess(CHALLENGE_ID, GUESS_ID));

    expect(result.priorGuesses).toEqual(guesses);
  });

  it("resumes an existing session without checking the challenge date", async () => {
    const existing = makeSession(1);
    const writes = useClients({
      admin: { challengeDate: FUTURE_DATE },
      existing,
      session: existing,
    });

    const result = await startGame(CHALLENGE_ID);

    expect(result.sessionId).toBe(SESSION_ID);
    expect(writes).toEqual([]);
  });

  it("reports a failed challenge read instead of a missing challenge", async () => {
    vi.spyOn(console, "error").mockReturnValue(undefined);
    const writes = useClients({
      admin: { challengeReadFails: true },
      session: makeSession(0),
    });

    await expect(startGame(CHALLENGE_ID)).rejects.toThrow(
      "Failed to load challenge",
    );
    expect(writes).toEqual([]);
  });

  describe("a parallel start already created the session", () => {
    const UNIQUE_VIOLATION = {
      code: "23505",
      message: "duplicate key value violates unique constraint",
    };
    const parallelSession = (status: string) => ({
      attempts_count: 1,
      guesses: [],
      id: SESSION_ID,
      last_nonce: "n1",
      player_id: USER_ID,
      status,
    });

    it("resumes the stored active session instead of failing", async () => {
      const writes = useClients({
        admin: {
          insertError: UNIQUE_VIOLATION,
          storedByParallelStart: parallelSession("active"),
        },
        session: makeSession(0),
      });

      const result = await startGame(CHALLENGE_ID);

      expect(result.sessionId).toBe(SESSION_ID);
      expect(result.nonce).toBe("n1");
      expect(result.answerName).toBeUndefined();
      expect(writes.filter(({ op }) => op === "insert")).toHaveLength(1);
    });

    it("resumes a stored finished game with the answer", async () => {
      useClients({
        admin: {
          insertError: UNIQUE_VIOLATION,
          storedByParallelStart: parallelSession("won"),
        },
        session: makeSession(0),
      });

      const result = await startGame(CHALLENGE_ID);

      expect(result.sessionId).toBe(SESSION_ID);
      expect(result.answerName).toBe("Coco");
    });

    it("plays a first guess in the session a parallel start created", async () => {
      const writes = useClients({
        admin: {
          insertError: UNIQUE_VIOLATION,
          storedByParallelStart: parallelSession("active"),
        },
        session: { ...makeSession(1), last_nonce: "n1" },
      });

      const result = await played(initializeAndGuess(CHALLENGE_ID, GUESS_ID));

      expect(result.sessionId).toBe(SESSION_ID);
      const update = writes.find(({ op }) => op === "update");
      expect(update?.eqs["last_nonce"]).toBe("n1");
    });

    // A page rendered without the session (a second tab on the first visit) must not get a
    // made-up attempt appended to a finished board; the conflict makes the client reload it.
    it.each([
      ["guess", async () => initializeAndGuess(CHALLENGE_ID, GUESS_ID)],
      ["skip", async () => initializeAndSkip(CHALLENGE_ID)],
    ])(
      "reports a conflict when the first %s finds the game already finished",
      async (_move, move) => {
        const finished = { ...makeSession(3), status: "won" };
        const writes = useClients({ existing: finished, session: finished });

        await expect(move()).resolves.toEqual({
          error: "conflict",
          ok: false,
        });
        expect(writes.filter(({ op }) => op === "update")).toHaveLength(0);
      },
    );

    it("fails when the conflicting session cannot be read back", async () => {
      vi.spyOn(console, "error").mockReturnValue(undefined);
      useClients({
        admin: { insertError: UNIQUE_VIOLATION, storedByParallelStart: null },
        session: makeSession(0),
      });

      await expect(startGame(CHALLENGE_ID)).rejects.toThrow(
        "Failed to create session",
      );
    });

    it("keeps failing on other insert errors", async () => {
      vi.spyOn(console, "error").mockReturnValue(undefined);
      useClients({
        admin: {
          insertError: { code: "XX000", message: "internal error" },
          storedByParallelStart: parallelSession("active"),
        },
        session: makeSession(0),
      });

      await expect(startGame(CHALLENGE_ID)).rejects.toThrow(
        "Failed to create session",
      );
    });
  });
});
