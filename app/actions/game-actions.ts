"use server";

import { revalidatePath } from "next/cache";

import * as Sentry from "@sentry/nextjs";
import { z } from "zod";

import { trackEvent, identifyUser } from "@/lib/analytics-server";
import { ensureGuestTicket } from "@/lib/auth/guest-ticket-cookie";
import { cacheFound } from "@/lib/cache/cache-found";
import { getClientIp } from "@/lib/client-ip";
import { MAX_GUESSES } from "@/lib/constants";
import { env } from "@/lib/env";
import { assetUrl } from "@/lib/game/asset-url";
import {
  enrichGuessHistory,
  fetchAnswerLabel,
  fetchChallengeAnswer,
  type AnswerPerfumeRow,
} from "@/lib/game/challenge-answer";
import {
  isChallengeAvailable,
  toUtcDateString,
} from "@/lib/game/challenge-availability";
import { calculateFeedback } from "@/lib/game/guess-feedback";
import { isSameScent } from "@/lib/game/same-scent";
import {
  buildSessionClues,
  SKIP_FEEDBACK,
  skipHistoryItem,
  toClueAnswer,
  type StoredGuess,
  getArrayName,
  hasNotes,
  mapPerfumeDetails,
} from "@/lib/game/guess-history";
import type {
  DailyChallenge,
  SkipAttemptResult,
  StartGameResponse,
  SubmitGuessResult,
} from "@/lib/game/move-results";
import { gameResultValues } from "@/lib/game/game-result";
import { challengeXsolve } from "@/lib/game/challenge-snapshot";
import {
  calculateBaseScore,
  calculateFinalScore,
  difficultyLevel,
} from "@/lib/game/scoring";
import {
  finishGameSession,
  insertGameSession,
  isNoRowMatched,
  isUniqueViolation,
  type MoveTarget,
  type SessionWriteResult,
  updateGameSession,
} from "@/lib/game/session-writes";
import {
  catchRateLimit,
  isRateLimitError,
  type RateLimited,
} from "@/lib/rate-limit-error";
import {
  catchMoveRefusal,
  MOVE_CONFLICT_MESSAGE,
  type MoveOutcome,
} from "@/lib/move-refusal";
import { checkRateLimit } from "@/lib/redis";
import { createAdminClient } from "@/lib/supabase/server";
import { getRequestUser } from "@/lib/supabase/request-user";

import type { TablesUpdate } from "@/types/supabase";

// --- Types ---

type InitializeGameResponse = {
  challenge: DailyChallenge | null;
  session: StartGameResponse | null;
};

// --- Helpers ---

/**
 * Turns the error of a move write into the error the action throws. No row matched
 * means another move changed the session first: the conflict error, which the action
 * returns as a refusal. Any other database error is reported to Sentry and thrown.
 * @param error - Database error from the session update, or null when it succeeded.
 * @param sessionId - Session the move was written to.
 */
function throwIfMoveNotWritten(
  error: SessionWriteResult["error"],
  sessionId: string,
): void {
  if (!error) return;
  if (isNoRowMatched(error)) throw new Error(MOVE_CONFLICT_MESSAGE);
  const failure = new Error("Game session update failed");
  Sentry.captureException(failure, {
    extra: { dbCode: error.code, dbError: error.message, sessionId },
  });
  throw failure;
}

/**
 * Generates a cryptographically secure nonce as a string.
 * Uses 6 random bytes (48 bits) to stay well within Number.MAX_SAFE_INTEGER
 * (2^53 - 1), so the value survives JS number round-trips through Supabase
 * without precision loss.
 */
function generateNonce(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const value = bytes.reduce(
    (accumulator, byte) => accumulator * 256 + byte,
    0,
  );
  return value.toString();
}

const NEW_SESSION = { attempts_count: 0, status: "active" } as const;

/** The challenge data a read found; throws when the challenge is missing. */
function challengeOrThrow<T>(data: T | null | undefined): T {
  if (!data) throw new Error("Challenge data missing");
  return data;
}

/** Loads the challenge answer or fails; every game response needs it for the clues. */
async function requireChallengeAnswer(challengeId: string) {
  return challengeOrThrow(await fetchChallengeAnswer(challengeId));
}

/**
 * Authenticates the caller of a session action. getUser() validates the JWT with the auth
 * server; getSession() only reads the cookie, so it is not used as a fallback.
 * @param unauthorizedLog - Message logged when there is no user.
 * @param logContext - What the action was called for (session or challenge id), logged with the failure.
 */
async function requireUser(
  unauthorizedLog: string,
  logContext: Record<string, string>,
) {
  const { error: userError, user } = await getRequestUser();

  if (!user) {
    console.error(unauthorizedLog, { ...logContext, userError });
    throw new Error("Unauthorized");
  }
  return user;
}

/** Row of `game_sessions` that a move (guess or skip) reads. */
type MoveSession = {
  attempts_count: number;
  challenge_id: string;
  guesses: StoredGuess[] | null;
  id: string;
  last_nonce: string | number;
  metadata: unknown;
  player_id: string;
  start_time: string;
  status: string;
};

/**
 * Loads the session a move is made in; throws when it is not found. The server client
 * bypasses RLS, so the owner filter is what keeps a player out of another player's session.
 */
async function loadMoveSession(
  sessionId: string,
  playerId: string,
): Promise<MoveSession> {
  const { data: session, error: sessionError } = (await createAdminClient()
    .from("game_sessions")
    .select(
      "id, last_nonce, status, attempts_count, challenge_id, player_id, guesses, start_time, metadata",
    )
    .eq("id", sessionId)
    .eq("player_id", playerId)
    .limit(1)
    .single()) as { data: MoveSession | null; error: Error | null };

  if (sessionError || !session) throw new Error("Session not found");
  return session;
}

/**
 * Common start of a move: authenticates the caller, rate limits the action, loads the
 * session and rejects a stale nonce with the conflict error.
 */
async function beginMove(
  action: "skipAttempt" | "submitGuess",
  sessionId: string,
  clientNonce: string,
) {
  // One time for the whole move of a started game: a guess made before the deadline counts, even
  // when the writes end after it. A game's first move is dated after its session is created.
  const now = new Date();
  const user = await requireUser(`${action}: Unauthorized access`, {
    sessionId,
  });
  await checkRateLimit(action, user.id);

  const session = await loadMoveSession(sessionId, user.id);
  if (String(session.last_nonce) !== clientNonce) {
    throw new Error(MOVE_CONFLICT_MESSAGE);
  }
  return { now, session, user };
}

const challengeTimingSchema = z
  .object({
    grace_deadline_at_utc: z.string(),
    perfume_id: z.string(),
    // Parsed by challengeXsolve, which treats a missing snapshot as an old challenge.
    snapshot_metadata: z.unknown().optional(),
  })
  .nullable();

/** Perfume, grace deadline and snapshot of a challenge, read with the service-role client; null when missing. */
async function fetchChallengeTiming(challengeId: string) {
  const { data } = await createAdminClient()
    .from("daily_challenges")
    .select("perfume_id, grace_deadline_at_utc, snapshot_metadata")
    .eq("id", challengeId)
    .single();
  return challengeTimingSchema.parse(data);
}

/** A read that failed is not a missing row: throws, so that the caller does not treat it as one. */
function throwIfReadFailed(
  error: { code?: string; message: string } | null,
  what: string,
): void {
  if (error && !isNoRowMatched(error)) {
    throw new Error(`Reading ${what} failed: ${error.message}`);
  }
}

/** Perfume id of a challenge, read with the service-role client; undefined when missing. */
async function fetchChallengePerfumeId(challengeId: string) {
  const { data, error } = await createAdminClient()
    .from("daily_challenges")
    .select("perfume_id")
    .eq("id", challengeId)
    .single();
  throwIfReadFailed(error, "the challenge");
  return z.object({ perfume_id: z.string() }).nullable().parse(data)
    ?.perfume_id;
}

/** A row of `daily_challenges_public`; the view marks every column nullable, the id stays so. */
const publicChallengeSchema = z.object({
  challenge_date: z.string(),
  grace_deadline_at_utc: z.string(),
  id: z.string().nullable(),
  mode: z.string(),
  snapshot_metadata: z.record(z.string(), z.unknown()),
});

/** The statuses a move can leave a session in; "abandoned" is allowed by the table but never written. */
const gameStatusSchema = z.enum(["active", "won", "lost"]);

/** The public view row of the challenge for a date, read with the service-role client. */
async function queryPublicChallenge(targetDate: string) {
  const { data, error } = await createAdminClient()
    .from("daily_challenges_public")
    .select(
      "challenge_date, grace_deadline_at_utc, id, mode, snapshot_metadata",
    )
    .eq("challenge_date", targetDate)
    .limit(1)
    .single();
  return error
    ? { data: null, error }
    : { data: publicChallengeSchema.parse(data), error: null };
}

/**
 * Writes a move made at `now`. A move that ends the game is written together with the game's
 * result in one transaction; any other move updates the session.
 */
async function writeMove(
  target: MoveTarget,
  session: { challenge_id: string; metadata: unknown; start_time: string },
  move: {
    attempts: number;
    ending:
      | {
          graceDeadline: string;
          score: number;
          scoreRaw: number;
          status: "won" | "lost";
        }
      | undefined;
    guesses: StoredGuess[];
    newNonce: string;
    now: Date;
  },
) {
  const { attempts, ending, guesses, newNonce, now } = move;
  if (!ending) {
    return updateGameSession(target, {
      attempts_count: attempts,
      guesses,
      last_guess: now.toISOString(),
      last_nonce: newNonce,
      status: "active",
    } satisfies TablesUpdate<"game_sessions">);
  }
  return finishGameSession(
    target,
    { guesses, lastGuess: now.toISOString(), newNonce },
    gameResultValues({
      ...ending,
      attempts,
      challengeId: session.challenge_id,
      metadata: session.metadata,
      now,
      sessionId: target.sessionId,
      startTime: session.start_time,
    }),
  );
}

/** Score and difficulty of a game that ends with this move; reads the answer's xSolve score. */
async function scoreFinishedGame(
  challenge: { perfume_id: string; snapshot_metadata?: unknown },
  isCorrect: boolean,
  attempts: number,
) {
  const { data: targetPerfume } = (await createAdminClient()
    .from("perfumes")
    .select("xsolve_score")
    .eq("id", challenge.perfume_id)
    .single()) as { data: { xsolve_score: number } | null };

  const xsolve = challengeXsolve(
    challenge.snapshot_metadata,
    targetPerfume?.xsolve_score ?? null,
  );
  const baseScore = isCorrect ? calculateBaseScore(attempts) : 0;
  return {
    baseScore,
    difficulty: xsolve == null ? undefined : difficultyLevel(xsolve),
    score: isCorrect ? calculateFinalScore(baseScore, xsolve ?? 0) : 0,
  };
}

// --- Actions ---

/**
 * The daily challenge: the public view, with details read by the service-role client.
 * @internal
 */
export async function getDailyChallenge(): Promise<DailyChallenge | null> {
  // daily_challenges_public is a security_invoker view and anon/authenticated have no
  // SELECT on daily_challenges, so server actions read the
  // view through the service-role client. The user client stays for auth only.
  // Rate limiting
  try {
    const { user } = await getRequestUser();
    await (user
      ? checkRateLimit("getDailyChallenge", user.id)
      : checkRateLimit("getDailyChallenge_anon", await getClientIp()));
  } catch (error) {
    // A Redis or auth outage still serves the puzzle; an exceeded limit stops the call.
    if (isRateLimitError(error)) {
      throw error;
    }
  }

  const targetDate = toUtcDateString(new Date());

  const { data, error } = await queryPublicChallenge(targetDate);

  if (error) {
    if (
      typeof error === "object" &&
      "code" in error &&
      error.code === "PGRST116"
    ) {
      console.warn("[getDailyChallenge] No challenge found (PGRST116)");
      return null;
    }
    console.error("Error fetching daily challenge:", error);
    throw new Error("Failed to fetch daily challenge");
  }

  const { id } = data;
  if (id == null) {
    throw new Error("Challenge id is missing from public view");
  }

  const perfumeId = await fetchChallengePerfumeId(id);

  if (perfumeId === undefined) {
    throw new Error("Challenge integrity error");
  }

  const adminSupabase = createAdminClient();

  const { data: perfume } = (await adminSupabase
    .from("perfumes")
    .select(
      `
            name,
            release_year,
            gender,
            is_linear,
            xsolve_score,
            top_notes,
            middle_notes,
            base_notes,
            perfumers,
            brands (name),
            main_accords,
            perfume_assets (perfume_id)
        `,
    )
    .eq("id", perfumeId)
    .single()) as { data: AnswerPerfumeRow | null };

  if (!perfume) {
    throw new Error("Perfume not found for challenge");
  }

  // CRITICAL: xsolve must be present for difficulty calculation
  // The daily cron draws only perfumes with a score (choose_daily_perfume) and stores it with the
  // challenge, but we validate defensively to catch any manual insertions or bugs.
  // The snapshot stays on the server: some early challenges stored the answer in it.
  const { snapshot_metadata: snapshot, ...challenge } = data;
  if (challengeXsolve(snapshot, perfume.xsolve_score) == null) {
    throw new Error(
      `Perfume ${perfume.name} (ID: ${perfumeId}) has no xsolve_score. ` +
        "Only perfumes with calculated difficulty scores can be used in challenges.",
    );
  }

  return {
    ...challenge,
    id,
    revealed: buildSessionClues(toClueAnswer(perfume), NEW_SESSION, []),
  };
}

/** What a new session needs from its challenge row; the base table allows a null mode. */
const startableChallengeSchema = publicChallengeSchema
  .pick({ challenge_date: true, grace_deadline_at_utc: true })
  .extend({ mode: z.string().nullable() })
  .nullable();

type StartableChallenge = NonNullable<z.infer<typeof startableChallengeSchema>>;

/**
 * Refuses to start a challenge that does not exist or whose UTC day has not begun;
 * returns the challenge row a new session needs.
 */
async function assertChallengeStartable(
  challengeId: string,
  now: Date,
): Promise<StartableChallenge> {
  // The base table, not daily_challenges_public: the view may be limited to a window
  // of recent days, which would hide tomorrow's challenge and report it as missing.
  const { data, error } = await createAdminClient()
    .from("daily_challenges")
    .select("challenge_date, grace_deadline_at_utc, mode")
    .eq("id", challengeId)
    .maybeSingle();

  if (error) {
    console.error("Error loading challenge before start:", error);
    throw new Error("Failed to load challenge");
  }
  const challenge = startableChallengeSchema.parse(data);
  if (!challenge) {
    throw new Error("Challenge not found");
  }
  if (!isChallengeAvailable(challenge.challenge_date, now)) {
    throw new Error("Challenge not available yet");
  }
  return challenge;
}

type ExistingSession = {
  attempts_count: number;
  guesses: StoredGuess[] | null;
  id: string;
  last_nonce: string | number;
  status: string;
};

/**
 * Reads the player's session for the challenge with the server client, filtered by owner.
 * Returns null when the player has not started this challenge yet.
 */
async function loadPlayerSession(
  playerId: string,
  challengeId: string,
): Promise<ExistingSession | null> {
  const { data, error } = (await createAdminClient()
    .from("game_sessions")
    .select("id, last_nonce, attempts_count, guesses, status")
    .eq("player_id", playerId)
    .eq("challenge_id", challengeId)
    // The unique (player_id, challenge_id) constraint guarantees at most one row.
    .maybeSingle()) as {
    data: ExistingSession | null;
    error: { code: string; message: string } | null;
  };
  if (error) {
    Sentry.captureException(new Error("Session lookup failed"), {
      extra: { dbCode: error.code, dbError: error.message },
    });
    return null;
  }
  return data;
}

/** Builds the start response for a session that already exists, finished or not. */
async function resumeGameSession(
  challengeId: string,
  session: ExistingSession,
): Promise<StartGameResponse> {
  const { data: graceQuery } = (await createAdminClient()
    .from("daily_challenges_public")
    .select("grace_deadline_at_utc")
    .eq("id", challengeId)
    .single()) as { data: { grace_deadline_at_utc: string } | null };

  const answer = await requireChallengeAnswer(challengeId);
  const imageUrl = await imageUrlForStep(answer.perfumeId, session);
  const rawGuesses = session.guesses ?? [];
  const enrichedGuesses = await enrichGuessHistory(rawGuesses, answer.clue);

  const { answerConcentration, answerDifficulty, answerName } =
    await (async () => {
      if (session.status !== "won" && session.status !== "lost") return {};
      const challenge = await fetchChallengeTiming(challengeId);
      if (!challenge) return {};
      return fetchAnswerLabel(
        challenge.perfume_id,
        challenge.snapshot_metadata,
      );
    })();

  return {
    answerConcentration,
    answerDifficulty,
    answerName,
    graceDeadline: graceQuery?.grace_deadline_at_utc ?? "",
    guesses: enrichedGuesses,
    imageUrl: imageUrl,
    nonce: String(session.last_nonce),
    revealed: buildSessionClues(answer.clue, session, enrichedGuesses),
    sessionId: session.id,
  };
}

/** A session just opened for a new game: its id, its first nonce and its challenge row. */
type OpenedSession = {
  challenge: StartableChallenge;
  nonce: string;
  session: { attempts_count: number; id: string; status: string };
};

/**
 * Opens a new session for the player, or resumes the one a concurrent request created first.
 * Rate limited, and only for a challenge whose day has begun.
 */
async function openGameSession(
  challengeId: string,
  userId: string,
): Promise<OpenedSession | { resumed: StartGameResponse }> {
  await checkRateLimit("startGame", userId);
  const now = new Date();
  const challenge = await assertChallengeStartable(challengeId, now);

  const nonce = generateNonce();
  const { data: session, error: insertError } = await insertGameSession(
    userId,
    {
      attempts_count: NEW_SESSION.attempts_count,
      challenge_id: challengeId,
      guesses: [],
      last_guess: null,
      last_nonce: nonce,
      start_time: now.toISOString(),
      status: "active",
    },
  );

  if (isUniqueViolation(insertError)) {
    const stored = await loadPlayerSession(userId, challengeId);
    if (stored) {
      return { resumed: await resumeGameSession(challengeId, stored) };
    }
  }

  if (insertError || !session) {
    console.error("Error starting game:", insertError);
    throw new Error("Failed to create session");
  }

  Sentry.setUser({ id: userId });
  identifyUser(userId);
  trackEvent(
    "game_started",
    {
      challenge_id: challengeId,
      mode: challenge.mode ?? "daily",
      session_id: session.id,
    },
    userId,
  );

  return { challenge, nonce, session };
}

/** Opens a new session and builds its start response: the first picture and the hidden clues. */
async function createNewGameSession(
  challengeId: string,
  userId: string,
): Promise<StartGameResponse> {
  const opened = await openGameSession(challengeId, userId);
  if ("resumed" in opened) return opened.resumed;
  const { challenge, nonce, session } = opened;

  const answer = await requireChallengeAnswer(challengeId);
  const imageUrl = await imageUrlForStep(answer.perfumeId, session);

  return {
    graceDeadline: challenge.grace_deadline_at_utc,
    guesses: [],
    imageUrl: imageUrl,
    nonce: nonce,
    revealed: buildSessionClues(answer.clue, session, []),
    sessionId: session.id,
  };
}

/**
 * Starts a new game session or resumes the existing one. A new session always starts at
 * zero attempts: the client does not set the attempt count.
 */
export async function startGame(
  challengeId: string,
): Promise<StartGameResponse> {
  z.uuid().parse(challengeId);
  const user = await requireUser("startGame: Unauthorized access", {
    challengeId,
  });

  const existing = await loadPlayerSession(user.id, challengeId);
  if (existing) {
    return resumeGameSession(challengeId, existing);
  }

  // Rate limiting: only applies to creating NEW sessions, not resuming existing ones
  return createNewGameSession(challengeId, user.id);
}

/** Fetches the daily challenge and starts its session; an exceeded rate limit rejects. */
async function startDailyGame(): Promise<InitializeGameResponse> {
  // A failed read rejects, so the client can tell it from a day without a puzzle (null).
  const challenge = await getDailyChallenge();
  if (!challenge) return { challenge: null, session: null };

  try {
    const session = await startGame(challenge.id);
    return { challenge, session };
  } catch (error) {
    if (isRateLimitError(error)) throw error;
    if (error instanceof Error && error.message === "Unauthorized") {
      console.warn("initializeGame: Unauthorized, returning challenge only.");
      return { challenge, session: null };
    }
    console.error("Error in initializeGame:", error);
    Sentry.captureException(error);
    // Not a day without a puzzle: the client shows a failed start with a retry.
    throw error;
  }
}

/**
 * Starts the game: fetches the daily challenge and starts or resumes its session.
 */
export async function initializeGame(): Promise<
  RateLimited<InitializeGameResponse>
> {
  return catchRateLimit(startDailyGame);
}

const uuidRegex =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuidSchema = z.string().regex(uuidRegex, "Invalid UUID");

/** Image shown when a perfume has no image for the step: the app's own placeholder, no other host. */
const MISSING_IMAGE_URL = "/placeholder.svg";

/**
 * URL of the bottle image for the step a game is at.
 * @param perfumeId - The answer perfume of the game's challenge.
 * @param progress - Attempts used and status of the game, as just read or written.
 * @param progress.attempts_count - Attempts used so far.
 * @param progress.status - Game status; a finished game shows the last picture.
 */
async function imageUrlForStep(
  perfumeId: string,
  progress: { attempts_count: number; status: string },
): Promise<string | null> {
  const { data: assets, error: assetsError } = await createAdminClient()
    .from("perfume_assets")
    .select(
      "image_key_step_1, image_key_step_2, image_key_step_3, image_key_step_4, image_key_step_5, image_key_step_6",
    )
    .eq("perfume_id", perfumeId)
    .single();

  if (!assets) {
    // No row is expected: a puzzle without a picture shows its accords instead.
    if (!isNoRowMatched(assetsError)) {
      Sentry.captureException(new Error("Reading the puzzle picture failed"), {
        extra: { dbError: assetsError.message, perfumeId },
      });
    }
    return MISSING_IMAGE_URL;
  }

  const isRevealed = progress.status === "won" || progress.status === "lost";
  const step = isRevealed
    ? 6
    : Math.min(progress.attempts_count + 1, MAX_GUESSES);
  const key = (assets as Record<string, string | undefined>)[
    `image_key_step_${step}`
  ];
  if (!key) {
    Sentry.captureException(new Error("Puzzle picture without a step"), {
      extra: { perfumeId, step },
    });
    return MISSING_IMAGE_URL;
  }

  return assetUrl(key, env.NEXT_PUBLIC_ASSETS_HOST);
}

/**
 * Plays a validated guess and updates the game state.
 * The function orchestrates multiple async operations (auth, DB reads/writes, analytics)
 * that form a single atomic business transaction; extraction would scatter this logic.
 */
async function playGuess(
  sessionId: string,
  perfumeId: string,
  clientNonce: string,
): Promise<SubmitGuessResult> {
  const { now, session, user } = await beginMove(
    "submitGuess",
    sessionId,
    clientNonce,
  );

  if (session.status !== "active") {
    const finishedAnswer = await requireChallengeAnswer(session.challenge_id);
    return {
      feedback: SKIP_FEEDBACK,
      gameStatus: gameStatusSchema.parse(session.status),
      hasGuessedNotes: false,
      newNonce: String(session.last_nonce),
      result: "incorrect",
      revealed: buildSessionClues(finishedAnswer.clue, session, []),
    };
  }

  const adminSupabase = createAdminClient();
  const challenge = challengeOrThrow(
    await fetchChallengeTiming(session.challenge_id),
  );

  const nextAttempts = session.attempts_count + 1;

  const [guessedPerfumeResult, answerPerfumeResult] = await Promise.all([
    adminSupabase
      .from("perfumes")
      .select(
        "name, brand_id, brands(name), release_year, top_notes, middle_notes, base_notes, perfumers, concentration_id, concentrations(name), gender",
      )
      .eq("id", perfumeId)
      .limit(1)
      .single(),
    adminSupabase
      .from("perfumes")
      .select(
        "name, brand_id, release_year, top_notes, middle_notes, base_notes, perfumers, concentrations(name), gender, is_linear, brands(name), main_accords, perfume_assets(perfume_id)",
      )
      .eq("id", challenge.perfume_id)
      .limit(1)
      .single(),
  ]);

  const guessedPerfume = guessedPerfumeResult.data;
  const answerPerfume = answerPerfumeResult.data;

  if (!guessedPerfume || !answerPerfume) {
    throw new Error("Perfume data missing");
  }

  // The same perfume in another concentration is a hit: concentration is not a clue.
  const isSameScentHit =
    perfumeId !== challenge.perfume_id &&
    isSameScent(guessedPerfume, answerPerfume);
  const isCorrect = perfumeId === challenge.perfume_id || isSameScentHit;
  const isGameOver = isCorrect || nextAttempts >= MAX_GUESSES;

  const feedback = calculateFeedback(guessedPerfume, answerPerfume);

  const newNonce = generateNonce();
  const guessEntry = {
    feedback,
    isCorrect,
    perfumeId,
    sameScentHit: isSameScentHit,
    timestamp: now.toISOString(),
  };

  const newStatus: SubmitGuessResult["gameStatus"] = (() => {
    if (!isGameOver) return "active";
    return isCorrect ? "won" : "lost";
  })();

  const nextGuesses: StoredGuess[] = [...(session.guesses ?? []), guessEntry];

  // Every read behind the clues happens before the write: once the nonce changes,
  // a failed read would leave the browser without the new nonce.
  const answerClue = toClueAnswer(answerPerfume);
  const previousHistory = await enrichGuessHistory(
    session.guesses ?? [],
    answerClue,
  );
  const revealed = buildSessionClues(
    answerClue,
    { attempts_count: nextAttempts, status: newStatus },
    [
      ...previousHistory,
      {
        brandName: guessedPerfume.brands.name,
        concentration: getArrayName(guessedPerfume.concentrations),
        feedback,
        gender: guessedPerfume.gender ?? undefined,
        isCorrect,
        perfumeId,
        perfumeName: guessedPerfume.name,
        perfumers: guessedPerfume.perfumers ?? [],
        timestamp: guessEntry.timestamp,
        year: guessedPerfume.release_year ?? undefined,
      },
    ],
  );

  // The score of a game that ends here is written in the same transaction as the move.
  const ending = isGameOver
    ? await scoreFinishedGame(challenge, isCorrect, nextAttempts)
    : undefined;

  const { data: updatedSession, error: updateError } = await writeMove(
    { expectedNonce: clientNonce, playerId: user.id, sessionId },
    session,
    {
      attempts: nextAttempts,
      ending: ending && {
        graceDeadline: challenge.grace_deadline_at_utc,
        score: ending.score,
        scoreRaw: ending.baseScore,
        status: isCorrect ? "won" : "lost",
      },
      guesses: nextGuesses,
      newNonce,
      now,
    },
  );

  throwIfMoveNotWritten(updateError, sessionId);
  if (!updatedSession) throw new Error(MOVE_CONFLICT_MESSAGE);
  if (user.is_anonymous === true) {
    await ensureGuestTicket(user.id);
  }

  trackEvent(
    "guess_submitted",
    {
      attempt_number: nextAttempts,
      challenge_id: session.challenge_id,
      is_correct: isCorrect,
      perfume_id: perfumeId,
      session_id: sessionId,
    },
    user.id,
  );

  if (ending) {
    trackEvent(
      "game_completed",
      {
        attempts: nextAttempts,
        challenge_id: session.challenge_id,
        score: ending.score,
        status: isCorrect ? "won" : "lost",
      },
      user.id,
    );
  }

  const nextImageUrl = await imageUrlForStep(
    challenge.perfume_id,
    updatedSession,
  );

  return {
    answerConcentration: isGameOver
      ? getArrayName(answerPerfume.concentrations)
      : undefined,
    answerDifficulty: ending?.difficulty,
    answerName: isGameOver ? answerPerfume.name : undefined,
    feedback,
    finalScore: ending?.score,
    gameStatus: gameStatusSchema.parse(updatedSession.status),
    guessedPerfumeDetails: mapPerfumeDetails(guessedPerfume),
    guessedPerfumers: guessedPerfume.perfumers ?? [],
    hasGuessedNotes: hasNotes(guessedPerfume),
    imageUrl: nextImageUrl,
    newNonce: newNonce,
    result: isCorrect ? "correct" : "incorrect",
    revealed,
    sameScentHit: isSameScentHit,
  };
}

/**
 * Plays the player's guess and updates the game state.
 */
export async function submitGuess(
  sessionId: string,
  perfumeId: string,
  clientNonce: string,
): Promise<MoveOutcome<SubmitGuessResult>> {
  if (!uuidSchema.safeParse(sessionId).success) {
    throw new Error("Invalid session ID");
  }
  if (!uuidSchema.safeParse(perfumeId).success) {
    throw new Error("Invalid perfume ID");
  }
  return catchMoveRefusal(async () =>
    playGuess(sessionId, perfumeId, clientNonce),
  );
}

/**
 * Plays a skip of a validated session: uses one attempt without naming a perfume, and
 * ends the game as lost when it was the last attempt.
 */
async function playSkip(
  sessionId: string,
  clientNonce: string,
): Promise<SkipAttemptResult> {
  const { now, session, user } = await beginMove(
    "skipAttempt",
    sessionId,
    clientNonce,
  );

  const answer = await requireChallengeAnswer(session.challenge_id);

  if (session.status !== "active") {
    return {
      gameStatus: gameStatusSchema.parse(session.status),
      newNonce: String(session.last_nonce),
      revealed: buildSessionClues(answer.clue, session, []),
    };
  }

  const nextAttempts = session.attempts_count + 1;
  const isGameOver = nextAttempts >= MAX_GUESSES;
  const newNonce = generateNonce();
  const newStatus: "active" | "lost" = isGameOver ? "lost" : "active";

  const skipEntry: StoredGuess = {
    isCorrect: false,
    isSkip: true,
    perfumeId: null,
    timestamp: now.toISOString(),
  };

  const nextGuesses = [...(session.guesses ?? []), skipEntry];

  // Read the history before the write so a failed read cannot strand the new nonce.
  const previousHistory = await enrichGuessHistory(
    session.guesses ?? [],
    answer.clue,
  );
  const revealed = buildSessionClues(
    answer.clue,
    { attempts_count: nextAttempts, status: newStatus },
    [...previousHistory, skipHistoryItem(skipEntry.timestamp)],
  );

  const lossChallenge = isGameOver
    ? challengeOrThrow(await fetchChallengeTiming(session.challenge_id))
    : undefined;

  const { error: updateError } = await writeMove(
    { expectedNonce: clientNonce, playerId: user.id, sessionId },
    session,
    {
      attempts: nextAttempts,
      ending: lossChallenge && {
        graceDeadline: lossChallenge.grace_deadline_at_utc,
        score: 0,
        scoreRaw: 0,
        status: "lost",
      },
      guesses: nextGuesses,
      newNonce,
      now,
    },
  );

  throwIfMoveNotWritten(updateError, sessionId);
  if (user.is_anonymous === true) {
    await ensureGuestTicket(user.id);
  }

  trackEvent(
    "attempt_skipped",
    {
      attempt_number: nextAttempts,
      challenge_id: session.challenge_id,
      session_id: sessionId,
    },
    user.id,
  );

  const { answerConcentration, answerDifficulty, answerName } = lossChallenge
    ? await fetchAnswerLabel(
        lossChallenge.perfume_id,
        lossChallenge.snapshot_metadata,
      )
    : {};

  const imageUrl = await imageUrlForStep(answer.perfumeId, {
    attempts_count: nextAttempts,
    status: newStatus,
  });

  return {
    answerConcentration,
    answerDifficulty,
    answerName,
    gameStatus: newStatus,
    imageUrl,
    newNonce,
    revealed,
  };
}

/**
 * Skips the current attempt: uses one attempt without naming a perfume.
 * When it was the last attempt, the game ends as lost.
 */
export async function skipAttempt(
  sessionId: string,
  clientNonce: string,
): Promise<MoveOutcome<SkipAttemptResult>> {
  // jscpd:ignore-start -- the Server Action lint rule wants a safeParse call inside each exported action, so the check cannot move into a helper
  if (!uuidSchema.safeParse(sessionId).success) {
    throw new Error("Invalid session ID");
  }
  // jscpd:ignore-end
  return catchMoveRefusal(async () => playSkip(sessionId, clientNonce));
}

/**
 * Resets the player's game for the challenge.
 */
export async function resetGame(
  sessionId: string,
): Promise<{ error?: string; success: boolean }> {
  // Guard: reset is a dev/debug feature, disabled in production unless explicitly enabled
  if (env.NEXT_PUBLIC_GAME_RESET_ENABLED !== "true") {
    return { error: "Reset disabled", success: false };
  }

  // Validate UUID format for sessionId
  if (!uuidSchema.safeParse(sessionId).success) {
    throw new Error("Invalid session ID");
  }

  const user = await requireUser("resetGame: Unauthorized access", {
    sessionId,
  });

  // Players cannot delete their game rows (anti-replay), so the debug reset reads
  // and deletes with the service role, scoped to the caller by the owner filter.
  const adminSupabase = createAdminClient();
  const { data: sessionData } = await adminSupabase
    .from("game_sessions")
    .select("challenge_id")
    .eq("id", sessionId)
    .eq("player_id", user.id)
    .single();

  const targetChallengeId = sessionData?.challenge_id;
  if (!targetChallengeId) return { success: true };

  await adminSupabase
    .from("game_results")
    .delete()
    .eq("player_id", user.id)
    .eq("challenge_id", targetChallengeId);
  await adminSupabase
    .from("game_sessions")
    .delete()
    .eq("player_id", user.id)
    .eq("challenge_id", targetChallengeId);

  revalidatePath("/");
  return { success: true };
}

/**
 * Full data of today's challenge, without the user's auth.
 * Used only for SSR in page.tsx (ISR-safe).
 * Returns null on error; GameProvider then falls back to initializeGame().
 * A found result is cached by Next.js for 24 h (revalidate: 86_400); null is not.
 */
export const getDailyChallengeSSR = cacheFound(
  async (targetDate: string): Promise<DailyChallenge | null> => {
    const adminSupabase = createAdminClient();

    const { data, error } = await queryPublicChallenge(targetDate);

    if (error) {
      if (error.code === "PGRST116") return null;
      throw new Error(`Failed to fetch the daily challenge: ${error.message}`);
    }

    const { id } = data;
    if (id == null) return null;

    const perfumeId = await fetchChallengePerfumeId(id);

    if (perfumeId === undefined) return null;

    const { data: perfume, error: perfumeError } = (await adminSupabase
      .from("perfumes")
      .select(
        `
        release_year, gender, is_linear, xsolve_score,
        top_notes, middle_notes, base_notes, perfumers,
        brands (name), main_accords, perfume_assets (perfume_id)
      `,
      )
      .eq("id", perfumeId)
      .single()) as {
      data: Omit<AnswerPerfumeRow, "name"> | null;
      error: { code?: string; message: string } | null;
    };

    throwIfReadFailed(perfumeError, "the puzzle's perfume");
    if (!perfume) return null;
    const { snapshot_metadata: snapshot, ...challenge } = data;
    if (challengeXsolve(snapshot, perfume.xsolve_score) == null) return null;

    return {
      ...challenge,
      id,
      revealed: buildSessionClues(toClueAnswer(perfume), NEW_SESSION, []),
    };
  },
  // v5: entries cached under v4 carry the difficulty score.
  ["daily-challenge-ssr-v5"],
  { revalidate: 86_400, tags: ["daily-challenge"] },
);

/**
 * URL of the step-1 image of today's challenge, without auth.
 * Used only for the SSR preload in page.tsx (ISR-safe).
 * Returns null on error; GameProvider then falls back to /placeholder.svg.
 * A found result is cached by Next.js for 24 h (revalidate: 86_400); null is not.
 */
export const getDailyStep1ImageUrl = cacheFound(
  async (targetDate: string): Promise<string | null> => {
    const adminSupabase = createAdminClient();

    const { data: challenge, error: challengeError } = await adminSupabase
      .from("daily_challenges")
      .select("perfume_id")
      .eq("challenge_date", targetDate)
      .limit(1)
      .single();

    throwIfReadFailed(challengeError, "the day's challenge");
    if (!challenge) return null;

    const { data: assets, error: assetsError } = await adminSupabase
      .from("perfume_assets")
      .select("image_key_step_1")
      .eq("perfume_id", challenge.perfume_id)
      .single();

    throwIfReadFailed(assetsError, "the puzzle's picture");
    if (!assets?.image_key_step_1) return null;

    return assetUrl(assets.image_key_step_1, env.NEXT_PUBLIC_ASSETS_HOST);
  },
  ["daily-step1-image"],
  { revalidate: 86_400, tags: ["daily-challenge"] },
);

/**
 * Fetches the player's existing game session for today's challenge at SSR time.
 *
 * Security model:
 * - Takes the player id from getRequestUser() (auth cookies of the incoming request); the
 *   session is read with the service-role client filtered by that player id.
 * - Does NOT expose answer data (name/concentration) unless game is already over.
 * - Returns null for unauthenticated users – GameProvider falls back to
 *   client-side anonymous auth + startGame as before.
 * - On any error returns null – graceful degradation, never crashes SSR.
 *
 * Performance:
 * - Delegates to startGame() which short-circuits on existingSession (no rate-limit,
 *   no new DB insert). For a returning player this is a single SELECT query.
 * - Not cached – per-user per-request by design.
 */
export async function getPlayerDailySession(
  challengeId: string,
): Promise<StartGameResponse | null> {
  z.uuid().parse(challengeId);
  try {
    const { user } = await getRequestUser();

    // Not authenticated – client-side anonymous auth flow will handle this
    if (!user) return null;

    await checkRateLimit("getPlayerDailySession", user.id);

    // Fetch or create session (startGame handles both paths)
    // For existing sessions it returns immediately without creating a new one
    return await startGame(challengeId);
  } catch (error) {
    // Graceful degradation: if anything fails (an exceeded limit included), GameProvider
    // falls back to client-side init, whose own limits still apply
    console.warn("[getPlayerDailySession] Falling back to client init:", error);
    Sentry.captureException(error);
    return null;
  }
}

/** The session a first move is played in, with the moves it already had. */
type FirstMoveSession = Pick<
  StartGameResponse,
  "guesses" | "imageUrl" | "nonce" | "sessionId"
>;

/**
 * The session for a first move: the player's existing one, or a new one opened without the
 * start response (picture, clues), which the move's own response replaces.
 */
async function sessionForFirstMove(
  challengeId: string,
): Promise<FirstMoveSession> {
  const user = await requireUser("startGame: Unauthorized access", {
    challengeId,
  });
  const existing = await loadPlayerSession(user.id, challengeId);
  if (existing) return resumeGameSession(challengeId, existing);

  const opened = await openGameSession(challengeId, user.id);
  if ("resumed" in opened) return opened.resumed;
  return {
    guesses: [],
    imageUrl: null,
    nonce: opened.nonce,
    sessionId: opened.session.id,
  };
}

/** What a first move tells about the session it started, after the move's own image and nonce. */
function startedSession(
  session: FirstMoveSession,
  move: Pick<SubmitGuessResult, "imageUrl" | "newNonce">,
) {
  return {
    // A game already finished elsewhere returns no move picture: the resumed one is its last.
    imageUrl: move.imageUrl ?? session.imageUrl ?? null,
    nonce: move.newNonce,
    // An existing session's moves, which a page rendered without it does not show.
    priorGuesses: session.guesses,
    sessionId: session.sessionId,
  };
}

/**
 * Gate 6 – Lazy init: atomically creates a game session and submits the first guess.
 * Called when the user makes their first guess before a session exists (deferred startGame).
 * Combines startGame + submitGuess into a single server roundtrip.
 */
export async function initializeAndGuess(
  challengeId: string,
  perfumeId: string,
): Promise<
  MoveOutcome<{
    guessResult: SubmitGuessResult;
    imageUrl: string | null;
    nonce: string;
    priorGuesses: StartGameResponse["guesses"];
    sessionId: string;
  }>
> {
  const validatedChallengeId = uuidSchema.parse(challengeId);
  const validatedPerfumeId = uuidSchema.parse(perfumeId);
  return catchMoveRefusal(async () => {
    const session = await sessionForFirstMove(validatedChallengeId);
    const guessResult = await playGuess(
      session.sessionId,
      validatedPerfumeId,
      session.nonce,
    );
    return { guessResult, ...startedSession(session, guessResult) };
  });
}

/**
 * Gate 6 – Lazy init: atomically creates a game session and skips the first attempt.
 * Called when the user skips before a session exists (deferred startGame).
 * Combines startGame + skipAttempt into a single server roundtrip.
 */
export async function initializeAndSkip(challengeId: string): Promise<
  MoveOutcome<{
    imageUrl: string | null;
    nonce: string;
    priorGuesses: StartGameResponse["guesses"];
    sessionId: string;
    skipResult: SkipAttemptResult;
  }>
> {
  // jscpd:ignore-start -- like initializeAndGuess: the Server Action lint rule wants the parse inside each exported action, and the first moves differ in their move and result key
  const validatedChallengeId = uuidSchema.parse(challengeId);
  return catchMoveRefusal(async () => {
    const session = await sessionForFirstMove(validatedChallengeId);
    const skipResult = await playSkip(session.sessionId, session.nonce);
    return { ...startedSession(session, skipResult), skipResult };
  });
  // jscpd:ignore-end
}
