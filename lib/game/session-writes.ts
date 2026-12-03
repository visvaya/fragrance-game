import "server-only";

import { z } from "zod";

import { createAdminClient } from "@/lib/supabase/server";

import type { Database, Json } from "@/types/supabase";

type Tables = Database["public"]["Tables"];

/** Session columns the game reads back after creating or updating a session. */
const SESSION_COLUMNS = "attempts_count, id, last_nonce, status";

/** A game session as the game uses it right after a write. */
type GameSessionRow = {
  attempts_count: number;
  id: string;
  last_nonce: string;
  status: string;
};

/** The session row `finish_game_session` returns. */
const finishedSessionSchema = z.object({
  attempts_count: z.number(),
  id: z.string(),
  last_nonce: z.string(),
  status: z.string(),
}) satisfies z.ZodType<GameSessionRow>;

/**
 * PostgREST code for a `.single()` query that matched no row. After an update filtered
 * by the expected nonce it means another move changed the session first.
 */
const NO_ROW_MATCHED_CODE = "PGRST116";

/**
 * Outcome of a session write: the stored row, or the database error. `code` is the
 * PostgREST or Postgres error code when the database returned one.
 */
export type SessionWriteResult = {
  data: GameSessionRow | null;
  error: { code?: string; message: string } | null;
};

/**
 * Tells a concurrent move (no row matched the nonce filter) apart from a real failure.
 * @param error - Error from a session write, or null when the write succeeded.
 * @returns True only when the error is the no-row-matched code.
 */
export function isNoRowMatched(error: { code?: string } | null): boolean {
  return error?.code === NO_ROW_MATCHED_CODE;
}

/**
 * Postgres code for a unique-constraint violation. On a session insert it means another
 * request already created the player's session for the same puzzle.
 */
const UNIQUE_VIOLATION_CODE = "23505";

/**
 * Tells a session that already exists (a parallel start won the insert) apart from a
 * real failure.
 * @param error - Error from a session write, or null when the write succeeded.
 * @returns True only when the error is the unique-violation code.
 */
export function isUniqueViolation(error: { code?: string } | null): boolean {
  return error?.code === UNIQUE_VIOLATION_CODE;
}

/** The session a move writes to, as the caller read it. */
export type MoveTarget = {
  /** Nonce the caller read together with the session. */
  expectedNonce: string;
  /** Id of the signed-in user from `auth.getUser()`, never client input. */
  playerId: string;
  /** Id of the session. */
  sessionId: string;
};

/** Values of a new session; the owner always comes from the caller's verified identity. */
export type NewSessionValues = Omit<
  Tables["game_sessions"]["Insert"],
  "id" | "player_id"
>;

/** Columns a move may change; never the owner, the puzzle or the start time. */
export type SessionMoveValues = Pick<
  Tables["game_sessions"]["Update"],
  "attempts_count" | "guesses" | "last_guess" | "last_nonce" | "status"
>;

/** Values of a finished game's result; the owner always comes from the caller's verified identity. */
export type GameResultValues = Omit<
  Tables["game_results"]["Insert"],
  "id" | "player_id"
>;

/**
 * Creates a game session with the service role. Players have no INSERT right on
 * game_sessions, so this is the only way a session comes into existence.
 * @param playerId - Id of the signed-in user from `auth.getUser()`, never client input.
 * @param values - Session columns other than the owner.
 * @returns The stored row, or the database error.
 */
export async function insertGameSession(
  playerId: string,
  values: NewSessionValues,
): Promise<SessionWriteResult> {
  return await createAdminClient()
    .from("game_sessions")
    .insert({ ...values, player_id: playerId })
    .select(SESSION_COLUMNS)
    .limit(1)
    .single();
}

/**
 * Applies a move to a session with the service role. The filter on the owner keeps
 * the service role from touching another player's row; the filter on the nonce turns
 * a concurrent move into an error (no row matched) instead of a lost update.
 * @param target - Session id, its verified owner and the nonce the caller read.
 * @param values - Columns the move changes.
 * @returns The stored row, or the error when no row matched or the write failed.
 */
export async function updateGameSession(
  target: MoveTarget,
  values: SessionMoveValues,
): Promise<SessionWriteResult> {
  return await createAdminClient()
    .from("game_sessions")
    .update(values)
    .eq("id", target.sessionId)
    .eq("player_id", target.playerId)
    .eq("last_nonce", target.expectedNonce)
    .select(SESSION_COLUMNS)
    .limit(1)
    .single();
}

/**
 * Writes the move that ends a game and the game's result in one transaction with the service
 * role (`finish_game_session`). The function takes the owner's players row lock first, so a
 * transfer of the player's games cannot split the session from its result. Like an update,
 * it matches only the player's active session with the expected nonce; no row means another
 * move came first. Owner, puzzle and session of the result come from the session row.
 * @param target - Session id, its verified owner and the nonce the caller read.
 * @param move - The final move: the guesses with it, its time and the new nonce.
 * @param move.guesses - Every guess of the session, the final one included.
 * @param move.lastGuess - Time of the final move as an ISO string.
 * @param move.newNonce - Nonce the session gets with the final move.
 * @param result - Result columns; attempts and status also go to the session.
 * @returns The stored session, or the error when no row matched or the write failed.
 */
export async function finishGameSession(
  target: MoveTarget,
  move: { guesses: Json; lastGuess: string; newNonce: string },
  result: GameResultValues,
): Promise<SessionWriteResult> {
  const { data, error } = await createAdminClient()
    .rpc("finish_game_session", {
      p_expected_nonce: target.expectedNonce,
      p_guesses: move.guesses,
      p_last_guess: move.lastGuess,
      p_new_nonce: move.newNonce,
      p_player_id: target.playerId,
      p_result: result,
      p_session_id: z.uuid().parse(target.sessionId),
    })
    .single();
  return { data: error ? null : finishedSessionSchema.parse(data), error };
}
