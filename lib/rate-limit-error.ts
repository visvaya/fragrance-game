/** Start of the message `checkRateLimit` throws; shared by the server, the client and Sentry filtering. */
export const RATE_LIMIT_MESSAGE_PREFIX = "Rate limit exceeded";

/** True for the error `checkRateLimit` throws when an action exceeds its limit. */
export function isRateLimitError(error: unknown): boolean {
  return (
    error instanceof Error &&
    error.message.startsWith(RATE_LIMIT_MESSAGE_PREFIX)
  );
}

/** A server action's result, or its refusal because the caller exceeded a rate limit. */
export type RateLimited<T> =
  | { ok: true; value: T }
  | { error: "rate_limited"; ok: false };

/**
 * Runs a server action and returns an exceeded rate limit as a value. A production build
 * replaces the message of an error thrown by a server action, so the client could not
 * tell the limit from another failure.
 */
export async function catchRateLimit<T>(
  run: () => Promise<T>,
): Promise<RateLimited<T>> {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    if (isRateLimitError(error)) return { error: "rate_limited", ok: false };
    throw error;
  }
}
