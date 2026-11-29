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
import type { RevealedClues } from "@/lib/game/clue-reveal";
import {
  calculateFeedback,
  type AttemptFeedback,
} from "@/lib/game/guess-feedback";
import {
  buildSessionClues,
  skipHistoryItem,
  toClueAnswer,
  type GuessHistoryItem,
  type StoredGuess,
  UNKNOWN_VALUE,
  getArrayName,
  mapPerfumeDetails,
} from "@/lib/game/guess-history";
import { gameResultValues } from "@/lib/game/game-result";
import { challengeXsolve } from "@/lib/game/challenge-snapshot";
import { calculateBaseScore, calculateFinalScore } from "@/lib/game/scoring";
import {
  insertGameSession,
  isNoRowMatched,
  isUniqueViolation,
  recordGameResult,
  type SessionWriteResult,
  updateGameSession,
} from "@/lib/game/session-writes";
import { isRateLimitError } from "@/lib/rate-limit-error";
import { checkRateLimit } from "@/lib/redis";
import { createAdminClient, type createClient } from "@/lib/supabase/server";
import { getRequestUser } from "@/lib/supabase/request-user";

import type { TablesUpdate } from "@/types/supabase";

// --- Types ---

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

type InitializeGameResponse = {
  challenge: DailyChallenge | null;
  session: StartGameResponse | null;
};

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

export type SkipAttemptResult = {
  answerConcentration?: string | undefined;
  answerName?: string | undefined;
  gameStatus: "active" | "won" | "lost";
  imageUrl?: string | null;
  newNonce: string;
  revealed: RevealedClues;
};

// --- Helpers ---

/**
 * Turns the error of a move write into the error the action throws. No row matched
 * means another move changed the session first: a `CONFLICT:` error carrying the
 * current nonce. Any other database error is reported to Sentry and thrown without
 * that prefix, so error filters do not drop it.
 * @param error - Database error from the session update, or null when it succeeded.
 * @param sessionId - Session the move was written to.
 * @param currentNonce - Nonce of the session as the action read it.
 */
function throwIfMoveNotWritten(
  error: SessionWriteResult["error"],
  sessionId: string,
  currentNonce: number | string,
): void {
  if (!error) return;
  if (isNoRowMatched(error)) throw new Error(`CONFLICT:${currentNonce}`);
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

/** Loads the challenge answer or fails; every game response needs it for the clues. */
async function requireChallengeAnswer(challengeId: string) {
  const answer = await fetchChallengeAnswer(challengeId);
  if (!answer) throw new Error("Challenge data missing");
  return answer;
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
  const { error: userError, supabase, user } = await getRequestUser();

  if (!user) {
    console.error(unauthorizedLog, { ...logContext, userError });
    throw new Error("Unauthorized");
  }
  return { supabase, user };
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

/** Loads the session a move is made in under the caller's RLS; throws when it is not found. */
async function loadMoveSession(
  supabase: Awaited<ReturnType<typeof createClient>>,
  sessionId: string,
): Promise<MoveSession> {
  const { data: session, error: sessionError } = (await supabase
    .from("game_sessions")
    .select(
      "id, last_nonce, status, attempts_count, challenge_id, player_id, guesses, start_time, metadata",
    )
    .eq("id", sessionId)
    .limit(1)
    .single()) as { data: MoveSession | null; error: Error | null };

  if (sessionError || !session) throw new Error("Session not found");
  return session;
}

/**
 * Common start of a move: authenticates the caller, rate limits the action, loads the
 * session and rejects a stale nonce with `CONFLICT:<current nonce>`.
 */
async function beginMove(
  action: "skipAttempt" | "submitGuess",
  sessionId: string,
  clientNonce: string,
) {
  const { supabase, user } = await requireUser(
    `${action}: Unauthorized access`,
    { sessionId },
  );
  await checkRateLimit(action, user.id);

  const session = await loadMoveSession(supabase, sessionId);
  if (String(session.last_nonce) !== clientNonce) {
    throw new Error(`CONFLICT:${session.last_nonce}`);
  }
  return { session, user };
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

/** Perfume id of a challenge, read with the service-role client; undefined when missing. */
async function fetchChallengePerfumeId(challengeId: string) {
  const { data } = await createAdminClient()
    .from("daily_challenges")
    .select("perfume_id")
    .eq("id", challengeId)
    .single();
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

/** Records the result of a session that has just ended; `now` is read here. */
async function recordSessionEnd(
  playerId: string,
  session: { challenge_id: string; metadata: unknown; start_time: string },
  outcome: {
    attempts: number;
    graceDeadline: string;
    score: number;
    scoreRaw: number;
    sessionId: string;
    status: "won" | "lost";
  },
) {
  return recordGameResult(
    playerId,
    gameResultValues({
      ...outcome,
      challengeId: session.challenge_id,
      metadata: session.metadata,
      now: new Date(),
      startTime: session.start_time,
    }),
  );
}

// --- Actions ---

/**
 * Pobiera dane codziennego wyzwania (widok publiczny + detale od admina).
 */
export async function getDailyChallenge(): Promise<DailyChallenge | null> {
  // daily_challenges_public is a security_invoker view and anon/authenticated have no
  // SELECT on daily_challenges (migration 20260331000003), so server actions read the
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
            brands (name)
        `,
    )
    .eq("id", perfumeId)
    .single()) as { data: AnswerPerfumeRow | null };

  if (!perfume) {
    throw new Error("Perfume not found for challenge");
  }

  // CRITICAL: xsolve must be present for difficulty calculation
  // The daily cron draws only perfumes with a score (pick_daily_perfume) and stores it with the
  // challenge, but we validate defensively to catch any manual insertions or bugs.
  // The snapshot stays on the server: some early challenges stored the answer in it.
  const { snapshot_metadata: snapshot, ...challenge } = data;
  const xsolve = challengeXsolve(snapshot, perfume.xsolve_score);
  if (xsolve == null) {
    throw new Error(
      `Perfume ${perfume.name} (ID: ${perfumeId}) has no xsolve_score. ` +
        "Only perfumes with calculated difficulty scores can be used in challenges.",
    );
  }

  return {
    ...challenge,
    id,
    revealed: buildSessionClues(toClueAnswer(perfume), NEW_SESSION, []),
    xsolve,
  };
}

/**
 * Refuses to start a challenge that does not exist or whose UTC day has not begun.
 * @param challengeId - The challenge the player wants to start.
 */
async function assertChallengeStartable(challengeId: string): Promise<void> {
  // The base table, not daily_challenges_public: the view may be limited to a window
  // of recent days, which would hide tomorrow's challenge and report it as missing.
  const { data: challenge, error } = (await createAdminClient()
    .from("daily_challenges")
    .select("challenge_date")
    .eq("id", challengeId)
    .maybeSingle()) as {
    data: { challenge_date: string } | null;
    error: unknown;
  };

  if (error) {
    console.error("Error loading challenge before start:", error);
    throw new Error("Failed to load challenge");
  }
  if (!challenge) {
    throw new Error("Challenge not found");
  }
  if (!isChallengeAvailable(challenge.challenge_date, new Date())) {
    throw new Error("Challenge not available yet");
  }
}

type ExistingSession = {
  attempts_count: number;
  guesses: StoredGuess[] | null;
  id: string;
  last_nonce: string | number;
  status: string;
};

type UserClient = Awaited<ReturnType<typeof createClient>>;

/**
 * Reads the player's session for the challenge with the player's own client.
 * Returns null when the player has not started this challenge yet.
 */
async function loadPlayerSession(
  supabase: UserClient,
  playerId: string,
  challengeId: string,
): Promise<ExistingSession | null> {
  const { data, error } = (await supabase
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

  const imageUrl = await getImageUrlForStep(session.id);
  const rawGuesses = session.guesses ?? [];
  const answer = await requireChallengeAnswer(challengeId);
  const enrichedGuesses = await enrichGuessHistory(rawGuesses, answer.clue);

  const { answerConcentration, answerName } = await (async () => {
    if (session.status !== "won" && session.status !== "lost")
      return { answerConcentration: undefined, answerName: undefined };
    const challenge = await fetchChallengeTiming(challengeId);
    if (!challenge)
      return { answerConcentration: undefined, answerName: undefined };
    return fetchAnswerLabel(challenge.perfume_id);
  })();

  return {
    answerConcentration,
    answerName,
    graceDeadline: graceQuery?.grace_deadline_at_utc ?? "",
    guesses: enrichedGuesses,
    imageUrl: imageUrl,
    nonce: String(session.last_nonce),
    revealed: buildSessionClues(answer.clue, session, enrichedGuesses),
    sessionId: session.id,
  };
}

async function createNewGameSession(
  supabase: UserClient,
  challengeId: string,
  userId: string,
): Promise<StartGameResponse> {
  await checkRateLimit("startGame", userId);
  await assertChallengeStartable(challengeId);

  const nonce = generateNonce();
  const { data: session, error: insertError } = await insertGameSession(
    userId,
    {
      attempts_count: NEW_SESSION.attempts_count,
      challenge_id: challengeId,
      guesses: [],
      last_guess: null,
      last_nonce: nonce,
      start_time: new Date().toISOString(),
      status: "active",
    },
  );

  if (isUniqueViolation(insertError)) {
    const stored = await loadPlayerSession(supabase, userId, challengeId);
    if (stored) {
      return resumeGameSession(challengeId, stored);
    }
  }

  if (insertError || !session) {
    console.error("Error starting game:", insertError);
    throw new Error("Failed to create session");
  }

  const imageUrl = await getImageUrlForStep(session.id);
  const answer = await requireChallengeAnswer(challengeId);
  const { data: challengeData } = (await createAdminClient()
    .from("daily_challenges_public")
    .select("mode, grace_deadline_at_utc")
    .eq("id", challengeId)
    .single()) as {
    data: { grace_deadline_at_utc: string; mode: string } | null;
  };

  Sentry.setUser({ id: userId });
  await identifyUser(userId);
  await trackEvent(
    "game_started",
    {
      challenge_id: challengeId,
      mode: challengeData?.mode ?? "daily",
      session_id: session.id,
    },
    userId,
  );

  return {
    graceDeadline: challengeData?.grace_deadline_at_utc ?? "",
    guesses: [],
    imageUrl: imageUrl,
    nonce: nonce,
    revealed: buildSessionClues(answer.clue, session, []),
    sessionId: session.id,
  };
}

/**
 * Rozpoczyna nową sesję gry lub wznawia istniejącą. Nowa sesja zawsze startuje od
 * zera prób: liczby prób nie ustala klient.
 */
export async function startGame(
  challengeId: string,
): Promise<StartGameResponse> {
  z.uuid().parse(challengeId);
  const { supabase, user } = await requireUser(
    "startGame: Unauthorized access",
    {
      challengeId,
    },
  );

  const existing = await loadPlayerSession(supabase, user.id, challengeId);
  if (existing) {
    return resumeGameSession(challengeId, existing);
  }

  // Rate limiting: only applies to creating NEW sessions, not resuming existing ones
  return createNewGameSession(supabase, challengeId, user.id);
}

/**
 * Inicjalizuje grę, pobierając wyzwanie i rozpoczynając sesję.
 */
export async function initializeGame(): Promise<InitializeGameResponse> {
  // A failed read rejects, so the client can tell it from a day without a puzzle (null).
  const challenge = await getDailyChallenge();
  if (!challenge) return { challenge: null, session: null };

  try {
    const session = await startGame(challenge.id);
    return { challenge, session };
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") {
      console.warn("initializeGame: Unauthorized, returning challenge only.");
      return { challenge, session: null };
    }
    console.error("Error in initializeGame:", error);
    return { challenge: null, session: null };
  }
}

const uuidRegex =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuidSchema = z.string().regex(uuidRegex, "Invalid UUID");

/** Image shown when a perfume has no image for the step: the app's own placeholder, no other host. */
const MISSING_IMAGE_URL = "/placeholder.svg";

/**
 * Pobiera URL obrazka dla danego etapu gry.
 */
async function getImageUrlForStep(sessionId: string): Promise<string | null> {
  if (!uuidSchema.safeParse(sessionId).success) {
    throw new Error("Invalid session ID");
  }

  const { supabase, user } = await requireUser(
    "getImageUrlForStep: Unauthorized access",
    { sessionId },
  );

  const { data: session, error: sessionError } = (await supabase
    .from("game_sessions")
    .select("challenge_id, attempts_count, player_id, status")
    .eq("id", sessionId)
    .single()) as {
    data: {
      attempts_count: number;
      challenge_id: string;
      player_id: string;
      status: string;
    } | null;
    error: Error | null;
  };

  if (sessionError || !session) throw new Error("Session not found");
  if (session.player_id !== user.id) throw new Error("Unauthorized");

  const perfumeId = await fetchChallengePerfumeId(session.challenge_id);

  if (perfumeId === undefined) throw new Error("Challenge not found");

  const { data: assets } = await createAdminClient()
    .from("perfume_assets")
    .select(
      "image_key_step_1, image_key_step_2, image_key_step_3, image_key_step_4, image_key_step_5, image_key_step_6",
    )
    .eq("perfume_id", perfumeId)
    .single();

  if (!assets) {
    console.warn(`No assets found for perfume ${perfumeId}`);
    return MISSING_IMAGE_URL;
  }

  const isRevealed = session.status === "won" || session.status === "lost";
  const step = isRevealed
    ? 6
    : Math.min(session.attempts_count + 1, MAX_GUESSES);
  const key = (assets as Record<string, string | undefined>)[
    `image_key_step_${step}`
  ];
  if (!key) {
    console.warn(`No image key for step ${step} of perfume ${perfumeId}`);
    return MISSING_IMAGE_URL;
  }

  return assetUrl(key, env.NEXT_PUBLIC_ASSETS_HOST);
}

/**
 * Wysyła zgadnięcie użytkownika i aktualizuje stan gry.
 * The function orchestrates multiple async operations (auth, DB reads/writes, analytics)
 * that form a single atomic business transaction; extraction would scatter this logic.
 */
export async function submitGuess(
  sessionId: string,
  perfumeId: string,
  clientNonce: string,
): Promise<SubmitGuessResult> {
  if (!uuidSchema.safeParse(sessionId).success) {
    throw new Error("Invalid session ID");
  }
  if (!uuidSchema.safeParse(perfumeId).success) {
    throw new Error("Invalid perfume ID");
  }

  const { session, user } = await beginMove(
    "submitGuess",
    sessionId,
    clientNonce,
  );

  if (session.status !== "active") {
    const finishedAnswer = await requireChallengeAnswer(session.challenge_id);
    return {
      feedback: {
        brandMatch: false,
        genderMatch: false,
        notesMatch: 0,
        perfumerMatch: "none",
        yearDirection: "equal",
        yearMatch: "wrong",
      },
      gameStatus: session.status as SubmitGuessResult["gameStatus"],
      hasGuessedNotes: false,
      newNonce: String(session.last_nonce),
      result: "incorrect",
      revealed: buildSessionClues(finishedAnswer.clue, session, []),
    };
  }

  const adminSupabase = createAdminClient();
  const challenge = await fetchChallengeTiming(session.challenge_id);

  if (!challenge) {
    throw new Error("Challenge data missing");
  }

  const isCorrect = perfumeId === challenge.perfume_id;
  const nextAttempts = session.attempts_count + 1;
  const isGameOver = isCorrect || nextAttempts >= MAX_GUESSES;

  type PerfumeData = {
    base_notes: string[] | null;
    brand_id: string;
    brands?: { name: string } | null;
    concentration_id?: string;
    concentrations: { name: string } | { name: string }[] | null;
    gender?: string | null;
    is_linear?: boolean | null;
    middle_notes: string[] | null;
    name?: string;
    perfumers: string[] | null; // FIX: Array of strings, not objects
    release_year: number | null;
    top_notes: string[] | null;
  };

  const [guessedPerfumeResult, answerPerfumeResult] = (await Promise.all([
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
        "name, brand_id, release_year, top_notes, middle_notes, base_notes, perfumers, concentrations(name), gender, is_linear, brands(name)",
      )
      .eq("id", challenge.perfume_id)
      .limit(1)
      .single(),
  ])) as [
    { data: PerfumeData | null; error: Error | null },
    { data: PerfumeData | null; error: Error | null },
  ];

  const guessedPerfume = guessedPerfumeResult.data;
  const answerPerfume = answerPerfumeResult.data;

  if (!guessedPerfume || !answerPerfume) {
    throw new Error("Perfume data missing");
  }

  const feedback = calculateFeedback(guessedPerfume, answerPerfume);

  const newNonce = generateNonce();
  const guessEntry = {
    feedback,
    isCorrect,
    perfumeId,
    timestamp: new Date().toISOString(),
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
        brandName: guessedPerfume.brands?.name ?? UNKNOWN_VALUE,
        concentration: getArrayName(guessedPerfume.concentrations),
        feedback,
        gender: guessedPerfume.gender ?? undefined,
        isCorrect,
        perfumeId,
        perfumeName: guessedPerfume.name ?? "",
        perfumers: guessedPerfume.perfumers ?? [],
        timestamp: guessEntry.timestamp,
        year: guessedPerfume.release_year ?? undefined,
      },
    ],
  );

  const updatePayload = {
    attempts_count: nextAttempts,
    guesses: nextGuesses,
    last_guess: new Date().toISOString(),
    last_nonce: newNonce,
    status: newStatus,
  } satisfies TablesUpdate<"game_sessions">;

  const { data: updatedSession, error: updateError } = await updateGameSession(
    { expectedNonce: clientNonce, playerId: user.id, sessionId },
    updatePayload,
  );

  throwIfMoveNotWritten(updateError, sessionId, session.last_nonce);
  if (!updatedSession) throw new Error(`CONFLICT:${session.last_nonce}`);
  if (user.is_anonymous === true) {
    await ensureGuestTicket(user.id);
  }

  await trackEvent(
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

  const finalScore = await (async () => {
    if (!isGameOver) return 0;
    const { data: targetPerfume } = (await adminSupabase
      .from("perfumes")
      .select("xsolve_score")
      .eq("id", challenge.perfume_id)
      .single()) as { data: { xsolve_score: number } | null };

    const xScore =
      challengeXsolve(
        challenge.snapshot_metadata,
        targetPerfume?.xsolve_score ?? null,
      ) ?? 0;
    const baseScore = isCorrect ? calculateBaseScore(nextAttempts) : 0;
    const score = isCorrect ? calculateFinalScore(baseScore, xScore) : 0;

    await recordSessionEnd(user.id, session, {
      attempts: nextAttempts,
      graceDeadline: challenge.grace_deadline_at_utc,
      score,
      scoreRaw: baseScore,
      sessionId,
      status: isCorrect ? "won" : "lost",
    });
    await trackEvent(
      "game_completed",
      {
        attempts: nextAttempts,
        challenge_id: session.challenge_id,
        score,
        status: isCorrect ? "won" : "lost",
      },
      user.id,
    );
    return score;
  })();

  const nextImageUrl = await getImageUrlForStep(sessionId);

  return {
    answerConcentration: isGameOver
      ? getArrayName(answerPerfume.concentrations)
      : undefined,
    answerName: isGameOver ? answerPerfume.name : undefined,
    feedback,
    finalScore: isGameOver ? finalScore : undefined,
    gameStatus: updatedSession.status as "active" | "won" | "lost",
    guessedPerfumeDetails: mapPerfumeDetails(guessedPerfume),
    guessedPerfumers: guessedPerfume.perfumers ?? [],
    hasGuessedNotes:
      (guessedPerfume.top_notes?.length ?? 0) > 0 ||
      (guessedPerfume.middle_notes?.length ?? 0) > 0 ||
      (guessedPerfume.base_notes?.length ?? 0) > 0,
    imageUrl: nextImageUrl,
    newNonce: newNonce,
    result: isCorrect ? "correct" : "incorrect",
    revealed,
  };
}

/**
 * Perfume concentration data (e.g., Eau de Parfum).
 */
/**
 * Records a loss in game_results and fetches the answer perfume name for reveal.
 */
async function recordSkipLoss(
  session: { challenge_id: string; metadata: unknown; start_time: string },
  sessionId: string,
  playerId: string,
  attemptCount: number,
): Promise<{
  answerConcentration?: string | undefined;
  answerName?: string | undefined;
}> {
  const challenge = await fetchChallengeTiming(session.challenge_id);

  if (!challenge)
    return { answerConcentration: undefined, answerName: undefined };

  await recordSessionEnd(playerId, session, {
    attempts: attemptCount,
    graceDeadline: challenge.grace_deadline_at_utc,
    score: 0,
    scoreRaw: 0,
    sessionId,
    status: "lost",
  });

  return fetchAnswerLabel(challenge.perfume_id);
}

/**
 * Pomija aktualną próbę. Zużywa jedną próbę bez podawania perfum.
 * Jeśli to ostatnia próba, kończy grę przegraną.
 */
export async function skipAttempt(
  sessionId: string,
  clientNonce: string,
): Promise<SkipAttemptResult> {
  // jscpd:ignore-start -- the Server Action lint rule wants a safeParse call inside each exported action, so the check cannot move into a helper
  if (!uuidSchema.safeParse(sessionId).success) {
    throw new Error("Invalid session ID");
  }
  // jscpd:ignore-end

  const { session, user } = await beginMove(
    "skipAttempt",
    sessionId,
    clientNonce,
  );

  const answer = await requireChallengeAnswer(session.challenge_id);

  if (session.status !== "active") {
    return {
      gameStatus: session.status as "active" | "won" | "lost",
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
    timestamp: new Date().toISOString(),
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

  const { error: updateError } = await updateGameSession(
    { expectedNonce: clientNonce, playerId: user.id, sessionId },
    {
      attempts_count: nextAttempts,
      guesses: nextGuesses,
      last_guess: new Date().toISOString(),
      last_nonce: newNonce,
      status: newStatus,
    },
  );

  throwIfMoveNotWritten(updateError, sessionId, session.last_nonce);
  if (user.is_anonymous === true) {
    await ensureGuestTicket(user.id);
  }

  await trackEvent(
    "attempt_skipped",
    {
      attempt_number: nextAttempts,
      challenge_id: session.challenge_id,
      session_id: sessionId,
    },
    user.id,
  );

  const { answerConcentration, answerName } = isGameOver
    ? await recordSkipLoss(session, sessionId, user.id, nextAttempts)
    : { answerConcentration: undefined, answerName: undefined };

  const imageUrl = await getImageUrlForStep(sessionId);

  return {
    answerConcentration,
    answerName,
    gameStatus: newStatus,
    imageUrl,
    newNonce,
    revealed,
  };
}

/**
 * Resetuje grę dla użytkownika i wyzwania.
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

  const { supabase, user } = await requireUser(
    "resetGame: Unauthorized access",
    { sessionId },
  );

  const { data: sessionData } = await supabase
    .from("game_sessions")
    .select("challenge_id")
    .eq("id", sessionId)
    .single();

  const targetChallengeId = sessionData?.challenge_id;
  if (!targetChallengeId) return { success: true };

  // Players have no DELETE rights on their game rows (anti-replay), so the
  // debug reset deletes with the service role, still scoped to the caller.
  const adminSupabase = createAdminClient();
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
 * Pobiera pełne dane dzisiejszego wyzwania bez wymagania auth użytkownika.
 * Używane wyłącznie do SSR w page.tsx (ISR-safe).
 * W razie błędu zwraca null – GameProvider fallback'uje do initializeGame().
 * Znaleziony wynik jest cachowany przez Next.js na 24h (revalidate: 86_400); null nie.
 */
export const getDailyChallengeSSR = cacheFound(
  async (targetDate: string): Promise<DailyChallenge | null> => {
    const adminSupabase = createAdminClient();

    const { data, error } = await queryPublicChallenge(targetDate);

    if (error) {
      if (error.code === "PGRST116") return null;
      console.error(
        "[getDailyChallengeSSR] Error fetching public challenge:",
        error,
      );
      return null;
    }

    const { id } = data;
    if (id == null) return null;

    const perfumeId = await fetchChallengePerfumeId(id);

    if (perfumeId === undefined) return null;

    const { data: perfume } = (await adminSupabase
      .from("perfumes")
      .select(
        `
        release_year, gender, is_linear, xsolve_score,
        top_notes, middle_notes, base_notes, perfumers,
        brands (name)
      `,
      )
      .eq("id", perfumeId)
      .single()) as { data: Omit<AnswerPerfumeRow, "name"> | null };

    if (!perfume) return null;
    const { snapshot_metadata: snapshot, ...challenge } = data;
    const xsolve = challengeXsolve(snapshot, perfume.xsolve_score);
    if (xsolve == null) return null;

    return {
      ...challenge,
      id,
      revealed: buildSessionClues(toClueAnswer(perfume), NEW_SESSION, []),
      xsolve,
    };
  },
  // v3: entries cached under v2 still carry the snapshot.
  ["daily-challenge-ssr-v3"],
  { revalidate: 86_400, tags: ["daily-challenge"] },
);

/**
 * Pobiera URL obrazka step-1 dzisiejszego wyzwania bez wymagania auth.
 * Używane wyłącznie do SSR preload w page.tsx (ISR-safe).
 * W razie błędu zwraca null – GameProvider fallback'uje do /placeholder.svg.
 * Znaleziony wynik jest cachowany przez Next.js na 24h (revalidate: 86_400); null nie.
 */
export const getDailyStep1ImageUrl = cacheFound(
  async (targetDate: string): Promise<string | null> => {
    const adminSupabase = createAdminClient();

    const { data: challenge } = await adminSupabase
      .from("daily_challenges")
      .select("perfume_id")
      .eq("challenge_date", targetDate)
      .limit(1)
      .single();

    if (!challenge) return null;

    const { data: assets } = await adminSupabase
      .from("perfume_assets")
      .select("image_key_step_1")
      .eq("perfume_id", challenge.perfume_id)
      .single();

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
 * - Uses getRequestUser(), whose client reads auth cookies from the incoming request –
 *   only the authenticated user's own sessions are accessible (Supabase RLS).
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
    return null;
  }
}

/**
 * Gate 6 – Lazy init: atomically creates a game session and submits the first guess.
 * Called when the user makes their first guess before a session exists (deferred startGame).
 * Combines startGame + submitGuess into a single server roundtrip.
 */
export async function initializeAndGuess(
  challengeId: string,
  perfumeId: string,
): Promise<{
  guessResult: SubmitGuessResult;
  imageUrl: string | null;
  nonce: string;
  priorGuesses: StartGameResponse["guesses"];
  sessionId: string;
}> {
  const validatedChallengeId = uuidSchema.parse(challengeId);
  const validatedPerfumeId = uuidSchema.parse(perfumeId);
  const session = await startGame(validatedChallengeId);
  const guessResult = await submitGuess(
    session.sessionId,
    validatedPerfumeId,
    session.nonce,
  );
  return {
    guessResult,
    imageUrl: guessResult.imageUrl ?? session.imageUrl ?? null,
    nonce: guessResult.newNonce,
    // An existing session's moves, which a page rendered without it does not show.
    priorGuesses: session.guesses,
    sessionId: session.sessionId,
  };
}

/**
 * Gate 6 – Lazy init: atomically creates a game session and skips the first attempt.
 * Called when the user skips before a session exists (deferred startGame).
 * Combines startGame + skipAttempt into a single server roundtrip.
 */
export async function initializeAndSkip(challengeId: string): Promise<{
  imageUrl: string | null;
  nonce: string;
  priorGuesses: StartGameResponse["guesses"];
  sessionId: string;
  skipResult: SkipAttemptResult;
}> {
  const validatedChallengeId = uuidSchema.parse(challengeId);
  const session = await startGame(validatedChallengeId);
  const skipResult = await skipAttempt(session.sessionId, session.nonce);
  return {
    imageUrl: skipResult.imageUrl ?? session.imageUrl ?? null,
    nonce: skipResult.newNonce,
    priorGuesses: session.guesses,
    sessionId: session.sessionId,
    skipResult,
  };
}
