import { catchRateLimit, type RateLimited } from "@/lib/rate-limit-error";

/** Message of the error a move throws when another move changed its session first. */
export const MOVE_CONFLICT_MESSAGE =
  "CONFLICT: the session changed in another move";

/** A move's result, or its refusal: an exceeded rate limit, or a session another move changed first. */
export type MoveOutcome<T> = RateLimited<T> | { error: "conflict"; ok: false };

/**
 * Runs a move and returns its expected refusals as values. A production build replaces the
 * message of an error thrown by a server action, so the client could not tell a conflict
 * from a network failure and would keep the stale nonce.
 */
export async function catchMoveRefusal<T>(
  run: () => Promise<T>,
): Promise<MoveOutcome<T>> {
  return catchRateLimit(run).catch((error: unknown) => {
    if (error instanceof Error && error.message === MOVE_CONFLICT_MESSAGE)
      return { error: "conflict", ok: false } as const;
    throw error;
  });
}
